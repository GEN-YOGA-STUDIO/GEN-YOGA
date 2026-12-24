-- ============================================================================
-- GEN YOGA v19.1.2 / Auditoría Defensiva Ronda 3:
-- Aislamiento estricto por profesional/terapeuta y guardias de cuenta activa
-- en RPCs críticas de modificación y cancelación.
-- Fecha: 2026-12-24
-- ============================================================================

BEGIN;

-- 1. admin_actualizar_fecha_nacimiento_usuario: exigir staff activo y proteger admin/staff
CREATE OR REPLACE FUNCTION public.admin_actualizar_fecha_nacimiento_usuario(
  p_user_id uuid,
  p_fecha_nacimiento date
)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_target_role text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not public.es_staff_actual() then
    raise exception 'Solo el personal administrativo activo puede actualizar la fecha de nacimiento de otros usuarios.' using errcode = '42501';
  end if;

  select lower(trim(coalesce(rol, '')))
    into v_target_role
    from public.profiles
   where id = p_user_id;

  if not found then
    raise exception 'Usuario no encontrado' using errcode = 'P0002';
  end if;

  if not public.es_admin_actual()
     and v_target_role in ('admin', 'profesor', 'trabajador', 'profesional') then
    raise exception 'No autorizado sobre cuentas de personal o administración.' using errcode = '42501';
  end if;

  update public.profiles
     set fecha_nacimiento = p_fecha_nacimiento
   where id = p_user_id;
end;
$function$;

-- 2. admin_asignar_consulta_paciente: exigir staff activo y que el profesional solo asigne a sus propias consultas
CREATE OR REPLACE FUNCTION public.admin_asignar_consulta_paciente(
  p_tipo text,
  p_clase_id bigint,
  p_user_id uuid,
  p_cobrar_saldo boolean DEFAULT false,
  p_notas text DEFAULT NULL::text,
  p_producto_contratado text DEFAULT NULL::text,
  p_stripe_lookup_key text DEFAULT NULL::text,
  p_origen_pago text DEFAULT 'local'::text
)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_actor_email text;
  v_prof_id bigint;
  v_prof2_id bigint;
  v_reservation_id bigint;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING errcode = '42501';
  END IF;

  IF NOT public.es_staff_actual() THEN
    RAISE EXCEPTION 'unauthorized: active staff or admin role required' USING errcode = '42501';
  END IF;

  IF NOT public.es_admin_actual() THEN
    SELECT lower(nullif(trim(email), ''))
      INTO v_actor_email
      FROM public.profiles
     WHERE id = v_actor_id;

    SELECT profesor_id, profesor2_id
      INTO v_prof_id, v_prof2_id
      FROM public.clases
     WHERE id = p_clase_id;

    IF NOT FOUND OR v_actor_email IS NULL OR NOT EXISTS (
      SELECT 1
        FROM public.profesionales pr
       WHERE pr.id IN (v_prof_id, v_prof2_id)
         AND lower(nullif(trim(pr.email), '')) = v_actor_email
    ) THEN
      RAISE EXCEPTION 'Solo puedes asignar pacientes en tus propias consultas.' USING errcode = '42501';
    END IF;
  END IF;

  v_reservation_id := public.reservar_consulta_atomica(
    p_tipo,
    p_clase_id,
    p_user_id,
    p_cobrar_saldo,
    p_producto_contratado,
    p_stripe_lookup_key,
    COALESCE(p_origen_pago, 'local'),
    p_notas
  );

  RETURN v_reservation_id;
END;
$function$;

-- 3. admin_eliminar_clase: exigir staff activo y que no-admin solo borre sus propias clases/consultas
CREATE OR REPLACE FUNCTION public.admin_eliminar_clase(p_clase_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_actor_email text;
  v_prof_id bigint;
  v_prof2_id bigint;
  v_booking record;
  v_refunded_count integer := 0;
  v_class_name text;
  v_class_type text;
  v_starts_at timestamptz;
  v_class_month date;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión.' USING errcode = '42501';
  END IF;

  IF NOT public.es_staff_actual() THEN
    RAISE EXCEPTION 'Solo los administradores o profesores activos pueden eliminar clases.' USING errcode = '42501';
  END IF;

  SELECT nombre, lower(trim(coalesce(tipo_clase, ''))), fecha_inicio, profesor_id, profesor2_id
    INTO v_class_name, v_class_type, v_starts_at, v_prof_id, v_prof2_id
    FROM public.clases
   WHERE id = p_clase_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La clase no existe o ya fue eliminada.' USING errcode = 'P0002';
  END IF;

  IF NOT public.es_admin_actual() THEN
    SELECT lower(nullif(trim(email), ''))
      INTO v_actor_email
      FROM public.profiles
     WHERE id = v_actor_id;

    IF v_actor_email IS NULL OR NOT EXISTS (
      SELECT 1
        FROM public.profesionales pr
       WHERE pr.id IN (v_prof_id, v_prof2_id)
         AND lower(nullif(trim(pr.email), '')) = v_actor_email
    ) THEN
      RAISE EXCEPTION 'Solo puedes eliminar clases o consultas asignadas a tu perfil.' USING errcode = '42501';
    END IF;
  END IF;

  v_class_month := date_trunc('month', v_starts_at AT TIME ZONE 'Europe/Madrid')::date;

  -- 1. Procesar todas las reservas confirmadas de Yoga/Eventos y devolver el bono o crédito
  FOR v_booking IN (
    SELECT id, user_id, class_pack_id, coalesce(bono_descontado, false) as bono_descontado,
           coalesce(saldo_gratis_descontado, false) as saldo_gratis_descontado,
           coalesce(tipo_reserva, '') as tipo_reserva
      FROM public.reservas_yoga
     WHERE clase_id = p_clase_id
       AND estado = 'confirmada'
  ) LOOP
    IF v_class_type = 'taller' OR v_booking.tipo_reserva = 'reprogramacion_taller' THEN
      INSERT INTO public.creditos_reprogramacion
        (user_id, tipo, subtipo, mes, clase_id_origen, reserva_id_origen, estado)
      VALUES
        (v_booking.user_id, 'taller', 'taller_120', v_class_month, p_clase_id, v_booking.id, 'disponible');
    ELSIF v_class_type = 'clase_especial' OR v_booking.tipo_reserva = 'clase_especial' THEN
      INSERT INTO public.bonos_clases_especiales (user_id, mes, saldo, origen)
      VALUES (v_booking.user_id, v_class_month, 1, 'reintegro_admin_cancelacion')
      ON CONFLICT (user_id, mes)
      DO UPDATE SET
        saldo = public.bonos_clases_especiales.saldo + 1,
        updated_at = timezone('utc', now());
    ELSIF v_booking.saldo_gratis_descontado OR v_booking.tipo_reserva = 'bienvenida' THEN
      UPDATE public.profiles
         SET saldo_clases_gratis = coalesce(saldo_clases_gratis, 0) + 1
       WHERE id = v_booking.user_id;
    ELSIF v_booking.class_pack_id IS NOT NULL THEN
      UPDATE public.class_credit_packs
         SET credits_remaining = credits_remaining + 1,
             updated_at = timezone('utc', now())
       WHERE id = v_booking.class_pack_id;
    ELSIF v_booking.bono_descontado THEN
      UPDATE public.profiles
         SET bonos = coalesce(bonos, 0) + 1
       WHERE id = v_booking.user_id;
    END IF;

    v_refunded_count := v_refunded_count + 1;
  END LOOP;

  -- 2. Procesar reservas de psicología / nutrición si la clase fuera una consulta
  FOR v_booking IN (
    SELECT id, user_id FROM public.reservas_psicologia WHERE clase_id = p_clase_id AND estado = 'confirmada'
  ) LOOP
    UPDATE public.profiles SET saldo_psicologia = coalesce(saldo_psicologia, 0) + 1 WHERE id = v_booking.user_id;
    v_refunded_count := v_refunded_count + 1;
  END LOOP;

  FOR v_booking IN (
    SELECT id, user_id FROM public.reservas_nutricion WHERE clase_id = p_clase_id AND estado = 'confirmada'
  ) LOOP
    UPDATE public.profiles SET saldo_nutricion = coalesce(saldo_nutricion, 0) + 1 WHERE id = v_booking.user_id;
    v_refunded_count := v_refunded_count + 1;
  END LOOP;

  -- 3. Eliminar todas las reservas asociadas a esta clase
  DELETE FROM public.reservas_yoga WHERE clase_id = p_clase_id;
  DELETE FROM public.reservas_psicologia WHERE clase_id = p_clase_id;
  DELETE FROM public.reservas_nutricion WHERE clase_id = p_clase_id;

  -- 4. Eliminar la clase definitivamente
  DELETE FROM public.clases WHERE id = p_clase_id;

  RETURN jsonb_build_object(
    'success', true,
    'clase_id', p_clase_id,
    'clase_nombre', v_class_name,
    'reservas_reembolsadas', v_refunded_count
  );
END;
$function$;

-- 4. cancelar_consulta_atomica: exigir staff activo y aislamiento RGPD por terapeuta
CREATE OR REPLACE FUNCTION public.cancelar_consulta_atomica(p_tipo text, p_reserva_id bigint)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_actor_email text;
  v_actor_is_admin boolean := false;
  v_actor_is_staff boolean := false;
  v_target_id uuid;
  v_class_id bigint;
  v_prof_id bigint;
  v_prof2_id bigint;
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

  SELECT lower(nullif(trim(email), ''))
    INTO v_actor_email
    FROM public.profiles
   WHERE id = v_actor_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'actor profile not found' USING errcode = 'P0002';
  END IF;
  v_actor_is_admin := public.es_admin_actual();
  v_actor_is_staff := public.es_staff_actual();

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

  -- Bloquear también la fila de clases y verificar propiedad del profesional si no es admin
  SELECT fecha_inicio, coalesce(capacidad_max, 1), lower(trim(coalesce(nombre, ''))),
         lower(trim(coalesce(tipo_clase, ''))), profesor_id, profesor2_id
    INTO v_starts_at, v_capacity, v_name, v_class_type, v_prof_id, v_prof2_id
    FROM public.clases WHERE id = v_class_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'consultation slot not found' USING errcode = 'P0002';
  END IF;

  IF v_target_id <> v_actor_id AND NOT v_actor_is_admin THEN
    IF v_actor_email IS NULL OR NOT EXISTS (
      SELECT 1
        FROM public.profesionales pr
       WHERE pr.id IN (v_prof_id, v_prof2_id)
         AND lower(nullif(trim(pr.email), '')) = v_actor_email
    ) THEN
      RAISE EXCEPTION 'staff may only cancel consultation bookings linked to their professional profile' USING errcode = '42501';
    END IF;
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

-- 5. cancelar_con_bono: exigir cuenta activa en v_actor_is_staff / v_actor_is_admin
CREATE OR REPLACE FUNCTION public.cancelar_con_bono(p_reserva_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_actor_is_admin boolean := false;
  v_actor_is_staff boolean := false;
  v_allow_admin_override boolean := false;
  v_parent_id bigint;
  v_titular_reserva_id bigint;
  v_target_id uuid;
  v_class_id bigint;
  v_starts_at timestamptz;
  v_class_month date;
  v_class_type text;
  v_tipo_reserva text;
  v_credit_debited boolean;
  v_free_credit_debited boolean;
  v_used_unlimited boolean;
  v_pack_id bigint;
  v_cancel_limit_hours integer := 24;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión.' USING errcode = '42501';
  END IF;

  v_actor_is_staff := public.es_staff_actual();
  v_actor_is_admin := public.es_admin_actual();

  SELECT parent_reserva_id INTO v_parent_id
    FROM public.reservas_yoga
   WHERE id = p_reserva_id;

  IF v_parent_id IS NOT NULL THEN
    v_titular_reserva_id := v_parent_id;
  ELSE
    v_titular_reserva_id := p_reserva_id;
  END IF;

  SELECT user_id, clase_id, coalesce(bono_descontado, false),
         coalesce(saldo_gratis_descontado, false),
         coalesce(usado_bono_mensual, false),
         tipo_reserva, class_pack_id
    INTO v_target_id, v_class_id, v_credit_debited,
         v_free_credit_debited, v_used_unlimited,
         v_tipo_reserva, v_pack_id
    FROM public.reservas_yoga
   WHERE id = v_titular_reserva_id
     AND estado = 'confirmada'
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La reserva especificada no existe o ya fue cancelada.' USING errcode = 'P0002';
  END IF;

  IF v_target_id <> v_actor_id AND NOT v_actor_is_staff THEN
    RAISE EXCEPTION 'No puedes cancelar la reserva de otra persona.' USING errcode = '42501';
  END IF;

  SELECT fecha_inicio, lower(trim(coalesce(tipo_clase, '')))
    INTO v_starts_at, v_class_type
    FROM public.clases
   WHERE id = v_class_id
   FOR UPDATE;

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

  IF v_actor_is_admin THEN
    SELECT lower(trim(coalesce(valor, ''))) IN ('true', '1', 'yes', 'on')
      INTO v_allow_admin_override
      FROM public.configuracion
     WHERE clave = 'permitir_cancelacion_admin_siempre'
     LIMIT 1;
    v_allow_admin_override := coalesce(v_allow_admin_override, false);
  END IF;

  IF NOT (v_actor_is_admin AND v_allow_admin_override)
    AND (v_starts_at IS NULL
      OR v_starts_at <= now() + make_interval(hours => v_cancel_limit_hours)) THEN
    RAISE EXCEPTION 'Ya no puedes cancelar: faltan menos de % horas para la actividad.',
      v_cancel_limit_hours USING errcode = 'P0001';
  END IF;

  v_class_month := date_trunc('month', v_starts_at AT TIME ZONE 'Europe/Madrid')::date;

  DELETE FROM public.reservas_yoga WHERE parent_reserva_id = v_titular_reserva_id;
  DELETE FROM public.reservas_yoga WHERE id = v_titular_reserva_id;

  IF v_class_type = 'taller' OR v_tipo_reserva = 'reprogramacion_taller' THEN
    INSERT INTO public.creditos_reprogramacion
      (user_id, tipo, subtipo, mes, clase_id_origen, reserva_id_origen, estado)
    VALUES
      (v_target_id, 'taller', 'taller_120', v_class_month, v_class_id, v_titular_reserva_id, 'disponible');
  ELSIF v_class_type = 'clase_especial' OR v_tipo_reserva = 'clase_especial' THEN
    INSERT INTO public.bonos_clases_especiales (user_id, mes, saldo, origen)
    VALUES (v_target_id, v_class_month, 1, 'reintegro_cancelacion')
    ON CONFLICT (user_id, mes)
    DO UPDATE SET
      saldo = public.bonos_clases_especiales.saldo + 1,
      updated_at = timezone('utc', now());
  ELSIF v_free_credit_debited THEN
    UPDATE public.profiles
       SET saldo_clases_gratis = coalesce(saldo_clases_gratis, 0) + 1
     WHERE id = v_target_id;
  ELSIF v_credit_debited AND v_pack_id IS NOT NULL THEN
    UPDATE public.class_credit_packs
       SET credits_remaining = least(credits_total, credits_remaining + 1),
           updated_at = timezone('utc', now())
     WHERE id = v_pack_id AND user_id = v_target_id;

    UPDATE public.profiles
       SET bonos = (
         SELECT coalesce(sum(credits_remaining), 0)::integer
           FROM public.class_credit_packs
          WHERE user_id = v_target_id AND expires_at > timezone('utc', now())
       )
     WHERE id = v_target_id;
  ELSIF v_credit_debited THEN
    UPDATE public.profiles
       SET bonos = coalesce(bonos, 0) + 1
     WHERE id = v_target_id;
  END IF;
END;
$function$;

COMMIT;
