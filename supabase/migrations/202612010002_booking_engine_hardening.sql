-- Migration: 202612010002_booking_engine_hardening.sql
-- Hardening del motor de reservas (clases regulares, consultas 1:1 y talleres):
--   1) Triggers BEFORE INSERT con bloqueo FOR UPDATE en public.clases para impedir
--      matemáticamente sobreventa (overbooking) y reservas duplicadas confirmadas
--   2) Índices únicos parciales en (clase_id, user_id) WHERE estado = 'confirmada'
--      (instalados de forma segura sin fallar si hubiera datos históricos)
--   3) Bloqueo advisory + solapamiento horario en reservar_consulta_virtual (evita 2 clases 1:1 simultáneas)
--   4) RPC atómica stripe_book_paid_taller_class (FOR UPDATE + cálculo mes en Europe/Madrid)
--   5) Helper unificado de política de cancelación check_cancellation_policy (instantes físicos / DST safe)
--   6) Redefinición segura de cancelar_consulta_atomica con bloqueo FOR UPDATE en clases

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Política unificada de cancelación (inmune a cambios DST Europe/Madrid)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_cancellation_policy(
  p_starts_at timestamptz,
  p_tipo_servicio text DEFAULT 'yoga'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_limit_hours integer := 24;
  v_deadline timestamptz;
  v_hours_remaining numeric;
  v_allowed boolean := false;
BEGIN
  BEGIN
    SELECT CASE
      WHEN trim(coalesce(valor, '')) ~ '^[0-9]{1,3}$'
        THEN least(168, greatest(0, trim(valor)::integer))
      ELSE 24
    END
      INTO v_limit_hours
      FROM public.configuracion
     WHERE clave = 'horas_limite_cancelacion'
     LIMIT 1;
  EXCEPTION
    WHEN OTHERS THEN
      v_limit_hours := 24;
  END;
  v_limit_hours := coalesce(v_limit_hours, 24);

  IF p_starts_at IS NULL THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'refund_credit', false,
      'limit_hours', v_limit_hours,
      'hours_remaining', null,
      'tipo_servicio', coalesce(p_tipo_servicio, 'yoga')
    );
  END IF;

  -- Diferencia física exacta (make_interval sobre timestamptz respeta saltos DST CET/CEST)
  v_deadline := p_starts_at - make_interval(hours => v_limit_hours);
  v_hours_remaining := extract(epoch FROM (p_starts_at - now())) / 3600.0;
  v_allowed := p_starts_at > (now() + make_interval(hours => v_limit_hours));

  RETURN jsonb_build_object(
    'allowed', v_allowed,
    'refund_credit', v_allowed,
    'limit_hours', v_limit_hours,
    'hours_remaining', round(v_hours_remaining, 2),
    'deadline_utc', v_deadline,
    'deadline_madrid', to_char(v_deadline AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD"T"HH24:MI:SS'),
    'tipo_servicio', coalesce(p_tipo_servicio, 'yoga')
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.check_cancellation_policy(timestamptz, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Guard atómico anti-overbooking y anti-duplicados en reservas_yoga
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_guard_reservas_yoga_atomic_bi()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_capacity integer;
  v_active boolean;
  v_occupied integer;
  v_new_units integer;
BEGIN
  IF NEW.estado <> 'confirmada' THEN
    RETURN NEW;
  END IF;

  -- Serializar todas las inserciones sobre la misma clase/sesión
  SELECT coalesce(capacidad_max, 10), coalesce(activa, true)
    INTO v_capacity, v_active
    FROM public.clases
   WHERE id = NEW.clase_id
   FOR UPDATE;

  IF NOT FOUND OR NOT v_active THEN
    RAISE EXCEPTION 'La clase o evento especificado no está disponible.' USING errcode = 'P0002';
  END IF;

  -- Duplicado estricto de reserva confirmada (salvo invitados vinculados con parent_reserva_id)
  IF NEW.parent_reserva_id IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.reservas_yoga
       WHERE clase_id = NEW.clase_id
         AND user_id = NEW.user_id
         AND estado = 'confirmada'
         AND parent_reserva_id IS NULL
    ) THEN
      RAISE EXCEPTION 'Ya tienes una reserva confirmada para este horario.' USING errcode = '23505';
    END IF;
  END IF;

  -- Control de aforo salvo inscripción explícita manual de administrador
  IF coalesce(NEW.tipo_reserva, '') <> 'manual_admin' THEN
    v_new_units := greatest(coalesce(NEW.num_plazas_reservadas, 1), coalesce(NEW.num_plazas, 1), 1);
    SELECT (
      coalesce((SELECT sum(greatest(coalesce(num_plazas_reservadas, 1), coalesce(num_plazas, 1), 1))
                  FROM public.reservas_yoga
                 WHERE clase_id = NEW.clase_id AND estado = 'confirmada'), 0)
      +
      coalesce((SELECT count(*)
                  FROM public.reservas_psicologia
                 WHERE clase_id = NEW.clase_id AND estado = 'confirmada'), 0)
      +
      coalesce((SELECT count(*)
                  FROM public.reservas_nutricion
                 WHERE clase_id = NEW.clase_id AND estado = 'confirmada'), 0)
    )::integer INTO v_occupied;

    IF (v_occupied + v_new_units) > v_capacity THEN
      RAISE EXCEPTION 'No quedan plazas disponibles para esta actividad.' USING errcode = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_reservas_yoga_atomic_bi ON public.reservas_yoga;
CREATE TRIGGER trg_guard_reservas_yoga_atomic_bi
  BEFORE INSERT ON public.reservas_yoga
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_guard_reservas_yoga_atomic_bi();

-- ---------------------------------------------------------------------------
-- 3. Guard atómico anti-overbooking y anti-duplicados en consultas 1:1 (psico/nutri)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_guard_reservas_consulta_atomic_bi()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_capacity integer;
  v_active boolean;
  v_occupied integer;
BEGIN
  IF NEW.estado <> 'confirmada' THEN
    RETURN NEW;
  END IF;

  SELECT coalesce(capacidad_max, 1), coalesce(activa, true)
    INTO v_capacity, v_active
    FROM public.clases
   WHERE id = NEW.clase_id
   FOR UPDATE;

  IF NOT FOUND OR NOT v_active THEN
    RAISE EXCEPTION 'consultation slot not found or invalid' USING errcode = 'P0002';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.reservas_psicologia
     WHERE clase_id = NEW.clase_id AND user_id = NEW.user_id AND estado = 'confirmada'
  ) OR EXISTS (
    SELECT 1 FROM public.reservas_nutricion
     WHERE clase_id = NEW.clase_id AND user_id = NEW.user_id AND estado = 'confirmada'
  ) OR EXISTS (
    SELECT 1 FROM public.reservas_yoga
     WHERE clase_id = NEW.clase_id AND user_id = NEW.user_id AND estado = 'confirmada'
  ) THEN
    RAISE EXCEPTION 'consultation already booked' USING errcode = '23505';
  END IF;

  SELECT (
    coalesce((SELECT count(*) FROM public.reservas_psicologia WHERE clase_id = NEW.clase_id AND estado = 'confirmada'), 0)
    +
    coalesce((SELECT count(*) FROM public.reservas_nutricion WHERE clase_id = NEW.clase_id AND estado = 'confirmada'), 0)
    +
    coalesce((SELECT sum(greatest(coalesce(num_plazas_reservadas, 1), coalesce(num_plazas, 1), 1))
                FROM public.reservas_yoga WHERE clase_id = NEW.clase_id AND estado = 'confirmada'), 0)
  )::integer INTO v_occupied;

  IF (v_occupied + 1) > v_capacity THEN
    RAISE EXCEPTION 'consultation is full' USING errcode = 'P0001';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_reservas_psico_atomic_bi ON public.reservas_psicologia;
CREATE TRIGGER trg_guard_reservas_psico_atomic_bi
  BEFORE INSERT ON public.reservas_psicologia
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_guard_reservas_consulta_atomic_bi();

DROP TRIGGER IF EXISTS trg_guard_reservas_nutri_atomic_bi ON public.reservas_nutricion;
CREATE TRIGGER trg_guard_reservas_nutri_atomic_bi
  BEFORE INSERT ON public.reservas_nutricion
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_guard_reservas_consulta_atomic_bi();

-- ---------------------------------------------------------------------------
-- 4. Índices únicos parciales de respaldo (no fallan si existiera algún legado)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_uq_reservas_yoga_clase_user_confirmada') THEN
    BEGIN
      CREATE UNIQUE INDEX idx_uq_reservas_yoga_clase_user_confirmada
        ON public.reservas_yoga (clase_id, user_id)
        WHERE estado = 'confirmada' AND parent_reserva_id IS NULL;
    EXCEPTION WHEN unique_violation THEN
      RAISE NOTICE 'Omitiendo índice único parcial en reservas_yoga por duplicados históricos';
    END;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_uq_reservas_psico_clase_user_confirmada') THEN
    BEGIN
      CREATE UNIQUE INDEX idx_uq_reservas_psico_clase_user_confirmada
        ON public.reservas_psicologia (clase_id, user_id)
        WHERE estado = 'confirmada';
    EXCEPTION WHEN unique_violation THEN
      RAISE NOTICE 'Omitiendo índice único parcial en reservas_psicologia por duplicados históricos';
    END;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_uq_reservas_nutri_clase_user_confirmada') THEN
    BEGIN
      CREATE UNIQUE INDEX idx_uq_reservas_nutri_clase_user_confirmada
        ON public.reservas_nutricion (clase_id, user_id)
        WHERE estado = 'confirmada';
    EXCEPTION WHEN unique_violation THEN
      RAISE NOTICE 'Omitiendo índice único parcial en reservas_nutricion por duplicados históricos';
    END;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 5. Hardening transaccional de reservar_consulta_virtual (evita 2 citas 1:1 paralelas)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reservar_consulta_virtual(
  p_tipo text,
  p_profesor_id bigint,
  p_fecha_inicio timestamptz,
  p_user_id uuid DEFAULT NULL::uuid,
  p_cobrar_saldo boolean DEFAULT true,
  p_producto_contratado text DEFAULT NULL::text,
  p_stripe_lookup_key text DEFAULT NULL::text,
  p_origen_pago text DEFAULT 'local'::text,
  p_notas text DEFAULT NULL::text
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_clase_id bigint;
  v_duracion integer := 60;
  v_nombre_clase text;
  v_fecha_fin timestamptz;
  v_effective_producto text := trim(coalesce(p_producto_contratado, ''));
  v_effective_lookup text := trim(coalesce(p_stripe_lookup_key, ''));
  v_effective_origen text := trim(coalesce(p_origen_pago, 'local'));
  v_effective_notas text := trim(coalesce(p_notas, ''));
  v_lock_key text;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING errcode = '42501';
  END IF;
  IF p_profesor_id IS NULL OR p_fecha_inicio IS NULL THEN
    RAISE EXCEPTION 'invalid consultation request' USING errcode = '22023';
  END IF;

  -- Serializar la creación/localización del hueco del profesional para esa hora exacta
  v_lock_key := 'consulta_virtual:' || lower(trim(coalesce(p_tipo, ''))) || ':' || p_profesor_id::text
    || ':' || to_char(p_fecha_inicio AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI');
  PERFORM pg_advisory_xact_lock(hashtext(v_lock_key));

  SELECT id INTO v_clase_id
    FROM public.clases
   WHERE tipo_clase = p_tipo
     AND profesor_id = p_profesor_id
     AND fecha_inicio = p_fecha_inicio
     AND activa = true
   ORDER BY id ASC
   LIMIT 1
   FOR UPDATE;

  IF v_clase_id IS NULL THEN
    -- Comprobar también si el profesional ya tiene otra cita confirmada solapada en esa franja de 60m
    IF EXISTS (
      SELECT 1
        FROM public.clases c
       WHERE c.profesor_id = p_profesor_id
         AND c.tipo_clase IN ('psicologia', 'nutricion')
         AND c.activa = true
         AND c.fecha_inicio < (p_fecha_inicio + interval '60 minutes')
         AND coalesce(c.fecha_fin, c.fecha_inicio + interval '60 minutes') > p_fecha_inicio
         AND (
           EXISTS (SELECT 1 FROM public.reservas_psicologia rp WHERE rp.clase_id = c.id AND rp.estado = 'confirmada')
           OR EXISTS (SELECT 1 FROM public.reservas_nutricion rn WHERE rn.clase_id = c.id AND rn.estado = 'confirmada')
         )
    ) THEN
      RAISE EXCEPTION 'consultation is full' USING errcode = 'P0001';
    END IF;

    v_nombre_clase := CASE WHEN p_tipo = 'psicologia' THEN 'Consulta Psicología' ELSE 'Consulta Nutrición' END;
    v_fecha_fin := p_fecha_inicio + interval '60 minutes';

    INSERT INTO public.clases (
      nombre,
      fecha_inicio,
      fecha_fin,
      capacidad_max,
      profesor_id,
      tipo_clase,
      duracion_minutos,
      activa,
      metodo_pago,
      stripe_lookup_key
    ) VALUES (
      v_nombre_clase,
      p_fecha_inicio,
      v_fecha_fin,
      1,
      p_profesor_id,
      p_tipo,
      v_duracion,
      true,
      NULLIF(v_effective_producto, ''),
      NULLIF(v_effective_lookup, '')
    ) RETURNING id INTO v_clase_id;
  END IF;

  PERFORM public.reservar_consulta_atomica(
    p_tipo,
    v_clase_id,
    p_user_id,
    p_cobrar_saldo,
    v_effective_producto,
    v_effective_lookup,
    v_effective_origen,
    v_effective_notas
  );

  RETURN v_clase_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.reservar_consulta_virtual(text, bigint, timestamptz, uuid, boolean, text, text, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.reservar_consulta_virtual(text, bigint, timestamptz, uuid, boolean, text, text, text, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Reserva atómica en servidor para talleres y clases especiales pagadas en Stripe
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.stripe_book_paid_taller_class(
  p_clase_id bigint,
  p_user_id uuid,
  p_purchase_type text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_tipo text;
  v_is_special boolean := false;
  v_active boolean := false;
  v_starts_at timestamptz;
  v_capacity integer := 10;
  v_occupied integer := 0;
  v_req_taller boolean := false;
  v_req_especial boolean := false;
  v_class_month date;
  v_special_id bigint;
BEGIN
  IF p_clase_id IS NULL OR p_clase_id <= 0 OR p_user_id IS NULL THEN
    RETURN 'skipped';
  END IF;

  v_req_taller := lower(coalesce(p_purchase_type, '')) LIKE '%taller%'
    OR lower(coalesce(p_purchase_type, '')) IN ('prod_vcurmnswezmxrl', 'taller_formacion');
  v_req_especial := lower(coalesce(p_purchase_type, '')) = 'clase_especial'
    OR lower(coalesce(p_purchase_type, '')) LIKE '%especial%';

  IF NOT v_req_taller AND NOT v_req_especial THEN
    RETURN 'skipped';
  END IF;

  SELECT lower(trim(coalesce(tipo_clase, ''))),
         coalesce(es_especial, false),
         coalesce(activa, true),
         fecha_inicio,
         coalesce(capacidad_max, 10)
    INTO v_tipo, v_is_special, v_active, v_starts_at, v_capacity
    FROM public.clases
   WHERE id = p_clase_id
   FOR UPDATE;

  IF NOT FOUND OR NOT v_active OR v_starts_at IS NULL OR v_starts_at <= now() THEN
    RETURN 'skipped';
  END IF;

  v_is_special := v_is_special OR v_tipo IN ('clase_especial', 'especial');
  IF v_req_taller AND v_tipo <> 'taller' AND v_tipo NOT LIKE '%taller%' AND NOT v_is_special THEN
    RETURN 'skipped';
  END IF;
  IF v_req_especial AND NOT v_is_special THEN
    RETURN 'skipped';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.reservas_yoga
     WHERE clase_id = p_clase_id AND user_id = p_user_id AND estado = 'confirmada'
  ) THEN
    RETURN 'skipped';
  END IF;

  SELECT coalesce(sum(greatest(coalesce(num_plazas_reservadas, 1), coalesce(num_plazas, 1), 1)), 0)::integer
    INTO v_occupied
    FROM public.reservas_yoga
   WHERE clase_id = p_clase_id AND estado = 'confirmada';

  IF v_occupied >= v_capacity THEN
    RETURN 'skipped';
  END IF;

  IF v_req_especial THEN
    v_class_month := date_trunc('month', v_starts_at AT TIME ZONE 'Europe/Madrid')::date;
    SELECT id INTO v_special_id
      FROM public.bonos_clases_especiales
     WHERE user_id = p_user_id AND mes = v_class_month AND saldo > 0
     ORDER BY id ASC
     LIMIT 1 FOR UPDATE;

    IF v_special_id IS NOT NULL THEN
      UPDATE public.bonos_clases_especiales
         SET saldo = greatest(0, saldo - 1), updated_at = now()
       WHERE id = v_special_id AND saldo > 0;
    END IF;

    INSERT INTO public.reservas_yoga (clase_id, user_id, estado, bono_descontado, tipo_reserva)
    VALUES (p_clase_id, p_user_id, 'confirmada', true, 'clase_especial');
  ELSE
    INSERT INTO public.reservas_yoga (clase_id, user_id, estado)
    VALUES (p_clase_id, p_user_id, 'confirmada');
  END IF;

  RETURN 'booked';
EXCEPTION WHEN OTHERS THEN
  RETURN 'failed';
END;
$function$;

REVOKE ALL ON FUNCTION public.stripe_book_paid_taller_class(bigint, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_book_paid_taller_class(bigint, uuid, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 7. Refuerzo de bloqueo FOR UPDATE en cancelar_consulta_atomica
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancelar_consulta_atomica(
  p_tipo text,
  p_reserva_id bigint
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_actor_is_staff boolean;
  v_target_id uuid;
  v_class_id bigint;
  v_starts_at timestamptz;
  v_capacity integer;
  v_name text;
  v_class_type text;
  v_is_group boolean := false;
  v_cancel_limit_hours integer := 24;
  v_refund_paid boolean;
  v_refund_free boolean;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING errcode = '42501';
  END IF;
  IF p_tipo IS NULL OR p_tipo NOT IN ('psicologia', 'nutricion')
    OR p_reserva_id IS NULL OR p_reserva_id <= 0 THEN
    RAISE EXCEPTION 'invalid cancellation request' USING errcode = '22023';
  END IF;

  SELECT lower(trim(coalesce(rol, ''))) INTO v_actor_role
    FROM public.profiles WHERE id = v_actor_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'actor profile not found' USING errcode = 'P0002';
  END IF;
  v_actor_is_staff := v_actor_role IN ('admin', 'profesor', 'trabajador', 'profesional');

  IF p_tipo = 'psicologia' THEN
    SELECT user_id, clase_id, coalesce(saldo_descontado, false),
           coalesce(saldo_gratis_descontado, false)
      INTO v_target_id, v_class_id, v_refund_paid, v_refund_free
      FROM public.reservas_psicologia
     WHERE id = p_reserva_id AND estado = 'confirmada'
     FOR UPDATE;
  ELSE
    SELECT user_id, clase_id, coalesce(saldo_descontado, false),
           coalesce(saldo_gratis_descontado, false)
      INTO v_target_id, v_class_id, v_refund_paid, v_refund_free
      FROM public.reservas_nutricion
     WHERE id = p_reserva_id AND estado = 'confirmada'
     FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'consultation booking not found' USING errcode = 'P0002';
  END IF;
  IF v_target_id <> v_actor_id AND NOT v_actor_is_staff THEN
    RAISE EXCEPTION 'not allowed to cancel this booking' USING errcode = '42501';
  END IF;

  -- Bloquear también la fila de clases y el perfil destino para mantener orden consistente
  SELECT fecha_inicio, coalesce(capacidad_max, 1), lower(trim(coalesce(nombre, ''))), lower(trim(coalesce(tipo_clase, '')))
    INTO v_starts_at, v_capacity, v_name, v_class_type
    FROM public.clases WHERE id = v_class_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'consultation slot not found' USING errcode = 'P0002';
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = v_target_id FOR UPDATE;

  v_is_group := (v_capacity > 1 OR v_name LIKE '%autoayuda%' OR v_name LIKE '%terap%' OR v_name LIKE '%grupo%' OR v_class_type = 'consulta_grupal');

  IF NOT v_actor_is_staff THEN
    BEGIN
      SELECT CASE
        WHEN trim(coalesce(valor, '')) ~ '^[0-9]{1,3}$'
          THEN least(168, greatest(0, trim(valor)::integer))
        ELSE 24
      END
        INTO v_cancel_limit_hours
        FROM public.configuracion
       WHERE clave = 'horas_limite_cancelacion'
       LIMIT 1;
    EXCEPTION
      WHEN OTHERS THEN
        v_cancel_limit_hours := 24;
    END;
    v_cancel_limit_hours := coalesce(v_cancel_limit_hours, 24);

    IF v_starts_at IS NULL
      OR v_starts_at <= now() + make_interval(hours => v_cancel_limit_hours) THEN
      RAISE EXCEPTION 'Ya no puedes cancelar la consulta: faltan menos de % horas.',
        v_cancel_limit_hours USING errcode = 'P0001';
    END IF;
  END IF;

  IF p_tipo = 'psicologia' THEN
    DELETE FROM public.reservas_psicologia WHERE id = p_reserva_id;
  ELSE
    DELETE FROM public.reservas_nutricion WHERE id = p_reserva_id;
  END IF;

  IF v_refund_free THEN
    UPDATE public.profiles
       SET saldo_consultas_gratis = coalesce(saldo_consultas_gratis, 0) + 1
     WHERE id = v_target_id;
  ELSIF v_refund_paid THEN
    IF v_is_group THEN
      UPDATE public.profiles
         SET saldo_grupal = coalesce(saldo_grupal, 0) + 1
       WHERE id = v_target_id;
    ELSIF p_tipo = 'psicologia' THEN
      UPDATE public.profiles
         SET saldo_psicologia = coalesce(saldo_psicologia, 0) + 1
       WHERE id = v_target_id;
    ELSE
      UPDATE public.profiles
         SET saldo_nutricion = coalesce(saldo_nutricion, 0) + 1
       WHERE id = v_target_id;
    END IF;
  END IF;

  RETURN true;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.cancelar_consulta_atomica(text, bigint) TO authenticated, service_role;

COMMIT;
