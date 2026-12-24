-- =============================================================================
-- v19.0.0 — Blindaje Integral de Ciberseguridad y Protección de Datos (GEN Yoga)
-- Fecha: 2026-12-24
--
-- Cierra hallazgos críticos y altos detectados en la auditoría de seguridad:
--   C1: Neutraliza privilegios de cuenta de pruebas filtrada (profesor@profesor.com)
--   C4: Aislamiento RGPD Art. 9 (psicología/nutrición) y privilegios mínimos de staff
--   C5: Cierra bypass financiero p_cobrar_saldo=false en reservas de consultas
--   C6: Cierra escritura/borrado anónimo en bucket Storage gazapo-videos
--   C7: Verificación atómica (anti-TOCTOU) de intentos de código de recuperación
--   H1: RPC obtener_mi_perfil_profesional() para eliminar emails hardcoded en frontend
--   H3: Revoca EXECUTE anon en RPCs privadas/admin, oráculos de información,
--       TRUNCATE/TRIGGER/REFERENCES excesivos y search_path mutable en triggers
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. [C1] Neutralizar cuenta de pruebas con credenciales filtradas en repo/cert
--    No elimina ningún dato histórico; corta inmediatamente permisos de staff.
-- -----------------------------------------------------------------------------
UPDATE public.profiles
   SET rol = 'user',
       activo = false,
       updated_at = timezone('utc', now())
 WHERE lower(trim(coalesce(email, ''))) = 'profesor@profesor.com'
   AND lower(trim(coalesce(rol, ''))) <> 'admin';

-- -----------------------------------------------------------------------------
-- 2. [C4/H3] Endurecer funciones auxiliares de rol/estado (evita oráculos y
--    exige cuenta activa y no en proceso de eliminación)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.es_admin_actual()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.profiles p
     WHERE p.id = auth.uid()
       AND lower(trim(coalesce(p.rol, ''))) = 'admin'
       AND coalesce(p.activo, true) = true
       AND coalesce(p.account_deletion_pending, false) = false
  );
$function$;

CREATE OR REPLACE FUNCTION public.es_staff_actual()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM public.profiles p
     WHERE p.id = auth.uid()
       AND lower(trim(coalesce(p.rol, ''))) IN ('admin', 'profesor', 'trabajador', 'profesional')
       AND coalesce(p.activo, true) = true
       AND coalesce(p.account_deletion_pending, false) = false
  );
$function$;

-- Evita oráculo: un cliente normal no puede consultar si otro UUID es staff/admin.
CREATE OR REPLACE FUNCTION public.es_staff_o_admin(p_user_id uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT CASE
    WHEN coalesce(auth.role(), '') = 'service_role' THEN
      EXISTS (
        SELECT 1
          FROM public.profiles p
         WHERE p.id = p_user_id
           AND lower(trim(coalesce(p.rol, ''))) IN ('admin', 'profesor', 'trabajador', 'profesional')
           AND coalesce(p.activo, true) = true
           AND coalesce(p.account_deletion_pending, false) = false
      )
    WHEN auth.uid() IS NULL THEN false
    WHEN coalesce(p_user_id, auth.uid()) = auth.uid() THEN
      EXISTS (
        SELECT 1
          FROM public.profiles p
         WHERE p.id = auth.uid()
           AND lower(trim(coalesce(p.rol, ''))) IN ('admin', 'profesor', 'trabajador', 'profesional')
           AND coalesce(p.activo, true) = true
           AND coalesce(p.account_deletion_pending, false) = false
      )
    WHEN public.es_staff_actual() THEN
      EXISTS (
        SELECT 1
          FROM public.profiles p
         WHERE p.id = p_user_id
           AND lower(trim(coalesce(p.rol, ''))) IN ('admin', 'profesor', 'trabajador', 'profesional')
           AND coalesce(p.activo, true) = true
           AND coalesce(p.account_deletion_pending, false) = false
      )
    ELSE false
  END;
$function$;

-- Evita oráculo: un cliente normal solo puede consultar su propio estado de bono.
CREATE OR REPLACE FUNCTION public.tiene_bono_activo(p_user_id uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_now timestamptz := now();
  v_target uuid := coalesce(p_user_id, auth.uid());
  v_ok boolean := false;
  r record;
  v_usadas integer;
  v_cupo integer;
  v_tipo text;
BEGIN
  IF v_target IS NULL THEN
    RETURN false;
  END IF;

  IF coalesce(auth.role(), '') <> 'service_role' THEN
    IF auth.uid() IS NULL THEN
      RETURN false;
    END IF;
    IF v_target <> auth.uid() AND NOT public.es_staff_actual() THEN
      RETURN false;
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.unlimited_membership_periods u
     WHERE u.user_id = v_target
       AND v_now >= u.starts_at
       AND v_now < u.ends_at
  ) INTO v_ok;
  IF v_ok THEN RETURN true; END IF;

  FOR r IN
    SELECT m.id, m.starts_at, m.ends_at, m.plan_type, m.max_classes_per_week
      FROM public.monthly_membership_periods m
     WHERE m.user_id = v_target
       AND v_now >= m.starts_at
       AND v_now < m.ends_at
  LOOP
    IF r.plan_type = 'bono_inicial' OR coalesce(r.max_classes_per_week, 0) = 1 THEN
      v_tipo := 'bono_inicial';
      v_cupo := 4;
    ELSE
      v_tipo := 'bono_mensual';
      v_cupo := 8;
    END IF;

    SELECT count(*) INTO v_usadas
      FROM public.reservas_yoga ry
      JOIN public.clases c ON c.id = ry.clase_id
     WHERE ry.user_id = v_target
       AND ry.estado = 'confirmada'
       AND ry.tipo_reserva = v_tipo
       AND c.fecha_inicio >= r.starts_at
       AND c.fecha_inicio < r.ends_at;

    IF coalesce(v_usadas, 0) < v_cupo THEN
      RETURN true;
    END IF;
  END LOOP;

  RETURN false;
END;
$function$;

-- -----------------------------------------------------------------------------
-- 3. [C4] Cerrar acceso masivo a profiles y escrituras directas desde navegador
--    Solo el propio usuario o un admin leen filas completas de profiles.
--    El staff usa directorio_perfiles_staff (sin teléfono/DOB/notas/Stripe)
--    y profesor_obtener_perfiles_alumnos (aislado a sus propios alumnos).
-- -----------------------------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES
  ON TABLE public.profiles FROM anon, authenticated;

DROP POLICY IF EXISTS staff_can_update_profiles ON public.profiles;
DROP POLICY IF EXISTS pol_profiles_update_own ON public.profiles;
DROP POLICY IF EXISTS profiles_select_staff ON public.profiles;

-- El directorio de staff nunca expone cuentas de administrador.
CREATE OR REPLACE FUNCTION private.listar_directorio_perfiles_staff()
RETURNS TABLE(id uuid, email text, rol text, nombre text, apellidos text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT
    profile.id,
    profile.email,
    profile.rol,
    profile.nombre,
    profile.apellidos
  FROM public.profiles AS profile
  WHERE public.es_staff_actual()
    AND coalesce(profile.activo, true)
    AND NOT coalesce(profile.account_deletion_pending, false)
    AND (
      public.es_admin_actual()
      OR lower(trim(coalesce(profile.rol, ''))) <> 'admin'
    );
$function$;

-- -----------------------------------------------------------------------------
-- 4. [C4] Blindar admin_actualizar_perfil_usuario contra escalada de staff
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_actualizar_perfil_usuario(
  p_user_id uuid,
  p_nombre text DEFAULT NULL::text,
  p_apellidos text DEFAULT NULL::text,
  p_telefono text DEFAULT NULL::text,
  p_fecha_nacimiento date DEFAULT NULL::date,
  p_rol text DEFAULT NULL::text,
  p_email text DEFAULT NULL::text,
  p_notas text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_caller_id uuid := auth.uid();
  v_caller_role text;
  v_caller_active boolean;
  v_caller_deleting boolean;
  v_target_role text;
  v_nombre text;
  v_apellidos text;
  v_telefono text;
  v_email text;
  v_notas text;
  v_rol text;
  v_updated public.profiles%rowtype;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión.' USING errcode = '42501';
  END IF;

  SELECT lower(trim(coalesce(rol, ''))),
         coalesce(activo, true),
         coalesce(account_deletion_pending, false)
    INTO v_caller_role, v_caller_active, v_caller_deleting
    FROM public.profiles
   WHERE id = v_caller_id;

  IF NOT FOUND OR NOT v_caller_active OR v_caller_deleting
     OR v_caller_role NOT IN ('admin', 'trabajador', 'profesor', 'recepcion', 'profesional') THEN
    RAISE EXCEPTION 'No tienes permisos de administración.' USING errcode = '42501';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Identificador de usuario no válido.' USING errcode = '22023';
  END IF;

  SELECT lower(trim(coalesce(rol, '')))
    INTO v_target_role
    FROM public.profiles
   WHERE id = p_user_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usuario no encontrado.' USING errcode = 'P0002';
  END IF;

  -- Solo un administrador puede modificar perfiles de admin o staff
  IF v_caller_role <> 'admin'
     AND v_target_role IN ('admin', 'profesor', 'trabajador', 'profesional', 'recepcion') THEN
    RAISE EXCEPTION 'Solo un administrador puede modificar cuentas del equipo.' USING errcode = '42501';
  END IF;

  v_nombre := regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g');
  v_apellidos := regexp_replace(trim(coalesce(p_apellidos, '')), '\s+', ' ', 'g');
  v_telefono := regexp_replace(trim(coalesce(p_telefono, '')), '[^0-9+]', '', 'g');
  v_email := lower(trim(coalesce(p_email, '')));
  v_notas := trim(coalesce(p_notas, ''));
  v_rol := lower(trim(coalesce(p_rol, '')));

  IF length(v_rol) > 0 AND v_rol NOT IN ('user', 'cliente', 'alumno', 'cliente_temporal', 'profesor', 'profesional', 'trabajador', 'admin') THEN
    RAISE EXCEPTION 'Rol no válido.' USING errcode = '22023';
  END IF;

  -- Solo un administrador puede cambiar email o rol
  IF v_caller_role <> 'admin' AND length(v_email) > 0 THEN
    RAISE EXCEPTION 'Solo un administrador puede modificar el correo electrónico.' USING errcode = '42501';
  END IF;

  UPDATE public.profiles
     SET nombre = CASE WHEN length(v_nombre) > 0 THEN v_nombre ELSE nombre END,
         apellidos = CASE WHEN p_apellidos IS NOT NULL THEN v_apellidos ELSE apellidos END,
         telefono = CASE WHEN p_telefono IS NOT NULL THEN nullif(v_telefono, '') ELSE telefono END,
         fecha_nacimiento = CASE WHEN p_fecha_nacimiento IS NOT NULL THEN p_fecha_nacimiento ELSE fecha_nacimiento END,
         email = CASE WHEN v_caller_role = 'admin' AND length(v_email) >= 3 AND v_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN v_email ELSE email END,
         notas = CASE WHEN p_notas IS NOT NULL THEN v_notas ELSE notas END,
         rol = CASE WHEN v_caller_role = 'admin' AND length(v_rol) > 0 THEN v_rol ELSE rol END,
         updated_at = timezone('utc', now())
   WHERE id = p_user_id
   RETURNING * INTO v_updated;

  RETURN to_jsonb(v_updated);
END;
$function$;

-- -----------------------------------------------------------------------------
-- 5. [C4] Aislamiento RGPD Art. 9 en admin_obtener_asistencias_completas y
--    profesor_obtener_perfiles_alumnos: un profesor/terapeuta SOLO puede ver
--    alumnos/pacientes de SUS clases/consultas/grupos asignados.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_obtener_asistencias_completas(
  p_clase_ids bigint[] DEFAULT NULL::bigint[]
)
RETURNS TABLE(
  reserva_id bigint,
  clase_id bigint,
  user_id uuid,
  tipo_clase text,
  estado text,
  nombre text,
  apellidos text,
  email text,
  telefono text,
  auth_method text,
  fecha_nacimiento date,
  rol text,
  usado_bono_mensual boolean,
  bono_descontado boolean,
  saldo_gratis_descontado boolean,
  welcome_companion_modality text,
  class_pack_id bigint,
  beneficio_invitado_de uuid,
  num_plazas integer,
  tipo_reserva text,
  nombre_acompanante text,
  acompanantes jsonb,
  parent_reserva_id bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_actor_email text;
  v_actor_active boolean;
  v_actor_deleting boolean;
  v_is_admin boolean := false;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión.' USING errcode = '42501';
  END IF;

  SELECT lower(trim(coalesce(p.rol, ''))),
         lower(nullif(trim(p.email), '')),
         coalesce(p.activo, true),
         coalesce(p.account_deletion_pending, false)
    INTO v_actor_role, v_actor_email, v_actor_active, v_actor_deleting
    FROM public.profiles p
   WHERE p.id = v_actor_id;

  IF NOT FOUND OR NOT v_actor_active OR v_actor_deleting
     OR v_actor_role NOT IN ('admin', 'profesor', 'trabajador', 'profesional') THEN
    RAISE EXCEPTION 'No tienes permisos suficientes.' USING errcode = '42501';
  END IF;

  v_is_admin := (v_actor_role = 'admin');

  RETURN QUERY
  SELECT
    r.id AS reserva_id,
    r.clase_id,
    r.user_id,
    'yoga'::text AS tipo_clase,
    r.estado::text,
    coalesce(nullif(trim(p.nombre), ''), 'Alumno') AS nombre,
    coalesce(nullif(trim(p.apellidos), ''), '') AS apellidos,
    coalesce(nullif(trim(p.email), ''), '') AS email,
    coalesce(nullif(trim(p.telefono), ''), '') AS telefono,
    coalesce(p.auth_method, '') AS auth_method,
    p.fecha_nacimiento,
    coalesce(p.rol, 'alumno') AS rol,
    coalesce(r.usado_bono_mensual, false) AS usado_bono_mensual,
    coalesce(r.bono_descontado, false) AS bono_descontado,
    coalesce(r.saldo_gratis_descontado, false) AS saldo_gratis_descontado,
    r.welcome_companion_modality::text AS welcome_companion_modality,
    r.class_pack_id,
    r.beneficio_invitado_de,
    coalesce(r.num_plazas, 1)::integer AS num_plazas,
    coalesce(r.tipo_reserva, 'individual')::text AS tipo_reserva,
    r.nombre_acompanante,
    coalesce(r.acompanantes, '[]'::jsonb) AS acompanantes,
    r.parent_reserva_id
  FROM public.reservas_yoga r
  JOIN public.clases c ON c.id = r.clase_id
  LEFT JOIN public.profiles p ON p.id = r.user_id
  WHERE r.estado = 'confirmada'
    AND (p_clase_ids IS NULL OR r.clase_id = ANY(p_clase_ids))
    AND (
      v_is_admin
      OR EXISTS (
        SELECT 1
          FROM public.profesionales pr
         WHERE pr.id IN (c.profesor_id, c.profesor2_id)
           AND v_actor_email IS NOT NULL
           AND lower(nullif(trim(pr.email), '')) = v_actor_email
      )
    )

  UNION ALL

  SELECT
    rp.id AS reserva_id,
    rp.clase_id,
    rp.user_id,
    'psicologia'::text AS tipo_clase,
    rp.estado::text,
    coalesce(nullif(trim(p.nombre), ''), 'Paciente') AS nombre,
    coalesce(nullif(trim(p.apellidos), ''), '') AS apellidos,
    coalesce(nullif(trim(p.email), ''), '') AS email,
    coalesce(nullif(trim(p.telefono), ''), '') AS telefono,
    coalesce(p.auth_method, '') AS auth_method,
    p.fecha_nacimiento,
    coalesce(p.rol, 'alumno') AS rol,
    false AS usado_bono_mensual,
    false AS bono_descontado,
    coalesce(rp.saldo_gratis_descontado, false) AS saldo_gratis_descontado,
    null::text AS welcome_companion_modality,
    null::bigint AS class_pack_id,
    null::uuid AS beneficio_invitado_de,
    1::integer AS num_plazas,
    'individual'::text AS tipo_reserva,
    null::text AS nombre_acompanante,
    '[]'::jsonb AS acompanantes,
    null::bigint AS parent_reserva_id
  FROM public.reservas_psicologia rp
  JOIN public.clases c ON c.id = rp.clase_id
  LEFT JOIN public.profiles p ON p.id = rp.user_id
  WHERE rp.estado = 'confirmada'
    AND (p_clase_ids IS NULL OR rp.clase_id = ANY(p_clase_ids))
    AND (
      v_is_admin
      OR EXISTS (
        SELECT 1
          FROM public.profesionales pr
         WHERE pr.id IN (c.profesor_id, c.profesor2_id)
           AND v_actor_email IS NOT NULL
           AND lower(nullif(trim(pr.email), '')) = v_actor_email
      )
    )

  UNION ALL

  SELECT
    rn.id AS reserva_id,
    rn.clase_id,
    rn.user_id,
    'nutricion'::text AS tipo_clase,
    rn.estado::text,
    coalesce(nullif(trim(p.nombre), ''), 'Paciente') AS nombre,
    coalesce(nullif(trim(p.apellidos), ''), '') AS apellidos,
    coalesce(nullif(trim(p.email), ''), '') AS email,
    coalesce(nullif(trim(p.telefono), ''), '') AS telefono,
    coalesce(p.auth_method, '') AS auth_method,
    p.fecha_nacimiento,
    coalesce(p.rol, 'alumno') AS rol,
    false AS usado_bono_mensual,
    false AS bono_descontado,
    coalesce(rn.saldo_gratis_descontado, false) AS saldo_gratis_descontado,
    null::text AS welcome_companion_modality,
    null::bigint AS class_pack_id,
    null::uuid AS beneficio_invitado_de,
    1::integer AS num_plazas,
    'individual'::text AS tipo_reserva,
    null::text AS nombre_acompanante,
    '[]'::jsonb AS acompanantes,
    null::bigint AS parent_reserva_id
  FROM public.reservas_nutricion rn
  JOIN public.clases c ON c.id = rn.clase_id
  LEFT JOIN public.profiles p ON p.id = rn.user_id
  WHERE rn.estado = 'confirmada'
    AND (p_clase_ids IS NULL OR rn.clase_id = ANY(p_clase_ids))
    AND (
      v_is_admin
      OR EXISTS (
        SELECT 1
          FROM public.profesionales pr
         WHERE pr.id IN (c.profesor_id, c.profesor2_id)
           AND v_actor_email IS NOT NULL
           AND lower(nullif(trim(pr.email), '')) = v_actor_email
      )
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.profesor_obtener_perfiles_alumnos(p_user_ids uuid[])
RETURNS TABLE(
  id uuid,
  nombre text,
  apellidos text,
  email text,
  telefono text,
  auth_method text,
  fecha_nacimiento date,
  rol text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_actor_email text;
  v_actor_active boolean;
  v_actor_deleting boolean;
  v_is_admin boolean := false;
BEGIN
  IF coalesce(auth.role(), '') = 'service_role' THEN
    v_is_admin := true;
  ELSE
    IF v_actor_id IS NULL THEN
      RAISE EXCEPTION 'Debes iniciar sesión.' USING errcode = '42501';
    END IF;

    SELECT lower(trim(coalesce(p.rol, ''))),
           lower(nullif(trim(p.email), '')),
           coalesce(p.activo, true),
           coalesce(p.account_deletion_pending, false)
      INTO v_actor_role, v_actor_email, v_actor_active, v_actor_deleting
      FROM public.profiles p
     WHERE p.id = v_actor_id;

    IF NOT FOUND OR NOT v_actor_active OR v_actor_deleting
       OR v_actor_role NOT IN ('admin', 'profesor', 'trabajador', 'profesional', 'recepcion') THEN
      RAISE EXCEPTION 'No tienes permisos para consultar perfiles de alumnos.' USING errcode = '42501';
    END IF;

    v_is_admin := (v_actor_role = 'admin');
  END IF;

  IF p_user_ids IS NULL OR array_length(p_user_ids, 1) IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    coalesce(nullif(trim(p.nombre), ''), 'Alumno') AS nombre,
    coalesce(nullif(trim(p.apellidos), ''), '') AS apellidos,
    coalesce(nullif(trim(p.email), ''), '') AS email,
    coalesce(nullif(trim(p.telefono), ''), '') AS telefono,
    coalesce(p.auth_method, '') AS auth_method,
    p.fecha_nacimiento,
    coalesce(p.rol, 'alumno') AS rol
  FROM public.profiles p
  WHERE p.id = ANY(p_user_ids)
    AND (
      v_is_admin
      OR (
        lower(trim(coalesce(p.rol, ''))) <> 'admin'
        AND v_actor_email IS NOT NULL
        AND (
          EXISTS (
            SELECT 1
              FROM public.reservas_yoga r
              JOIN public.clases c ON c.id = r.clase_id
              JOIN public.profesionales pr ON pr.id IN (c.profesor_id, c.profesor2_id)
             WHERE r.user_id = p.id
               AND lower(nullif(trim(pr.email), '')) = v_actor_email
          )
          OR EXISTS (
            SELECT 1
              FROM public.reservas_psicologia rp
              JOIN public.clases c ON c.id = rp.clase_id
              JOIN public.profesionales pr ON pr.id IN (c.profesor_id, c.profesor2_id)
             WHERE rp.user_id = p.id
               AND lower(nullif(trim(pr.email), '')) = v_actor_email
          )
          OR EXISTS (
            SELECT 1
              FROM public.reservas_nutricion rn
              JOIN public.clases c ON c.id = rn.clase_id
              JOIN public.profesionales pr ON pr.id IN (c.profesor_id, c.profesor2_id)
             WHERE rn.user_id = p.id
               AND lower(nullif(trim(pr.email), '')) = v_actor_email
          )
          OR EXISTS (
            SELECT 1
              FROM public.grupos_profesionales gp
              JOIN public.profesionales pr ON pr.id = gp.profesional_id
             WHERE gp.alumno_id = p.id
               AND lower(nullif(trim(pr.email), '')) = v_actor_email
          )
        )
      )
    );
END;
$function$;

-- -----------------------------------------------------------------------------
-- 6. [C5] Cerrar bypass financiero en reservar_consulta_atomica y
--    reservar_consulta_virtual (p_cobrar_saldo=false SOLO para staff/admin)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reservar_consulta_atomica(
  p_tipo text,
  p_clase_id bigint,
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
  v_actor_role text;
  v_actor_email text;
  v_actor_active boolean;
  v_actor_deleting boolean;
  v_actor_is_staff boolean;
  v_target_id uuid := coalesce(p_user_id, auth.uid());
  v_target_role text;
  v_class_type text;
  v_class_active boolean;
  v_capacity integer;
  v_starts_at timestamptz;
  v_professor_id public.clases.profesor_id%type;
  v_is_free boolean;
  v_name text;
  v_is_group boolean := false;
  v_occupied integer;
  v_reservation_id bigint;
  v_no_charge boolean := false;
  v_charge_credit boolean := true;
  v_booking_limit_hours integer := 12;
  v_effective_producto text := trim(coalesce(p_producto_contratado, ''));
  v_effective_lookup text := trim(coalesce(p_stripe_lookup_key, ''));
  v_effective_origen text := trim(coalesce(p_origen_pago, 'local'));
  v_effective_notas text := left(trim(coalesce(p_notas, '')), 1000);
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING errcode = '42501';
  END IF;
  IF p_tipo IS NULL OR p_tipo NOT IN ('psicologia', 'nutricion') THEN
    RAISE EXCEPTION 'invalid consultation type' USING errcode = '22023';
  END IF;
  IF p_clase_id IS NULL OR p_clase_id <= 0 OR v_target_id IS NULL THEN
    RAISE EXCEPTION 'invalid booking request' USING errcode = '22023';
  END IF;

  SELECT lower(trim(coalesce(rol, ''))),
         lower(nullif(trim(email), '')),
         coalesce(activo, true),
         coalesce(account_deletion_pending, false)
    INTO v_actor_role, v_actor_email, v_actor_active, v_actor_deleting
    FROM public.profiles
   WHERE id = v_actor_id;
  IF NOT FOUND OR NOT v_actor_active OR v_actor_deleting THEN
    RAISE EXCEPTION 'actor profile not found or inactive' USING errcode = '42501';
  END IF;
  v_actor_is_staff := v_actor_role IN ('admin', 'profesor', 'trabajador', 'profesional');

  IF v_target_id <> v_actor_id AND NOT v_actor_is_staff THEN
    RAISE EXCEPTION 'not allowed to book for another user' USING errcode = '42501';
  END IF;

  SELECT lower(trim(coalesce(tipo_clase, ''))), coalesce(activa, true),
         coalesce(capacidad_max, 0), fecha_inicio, profesor_id,
         coalesce(es_gratuita, false), lower(trim(coalesce(nombre, '')))
    INTO v_class_type, v_class_active, v_capacity, v_starts_at,
         v_professor_id, v_is_free, v_name
    FROM public.clases
   WHERE id = p_clase_id
   FOR UPDATE;

  IF NOT FOUND OR v_class_type <> p_tipo OR NOT v_class_active
    OR v_capacity <= 0 OR v_starts_at IS NULL THEN
    RAISE EXCEPTION 'consultation slot not found or invalid' USING errcode = 'P0002';
  END IF;

  v_is_group := (v_capacity > 1 OR v_name LIKE '%autoayuda%' OR v_name LIKE '%terap%' OR v_name LIKE '%grupo%' OR v_class_type = 'consulta_grupal');

  IF v_target_id <> v_actor_id AND v_actor_role NOT IN ('admin', 'trabajador')
    AND NOT EXISTS (
      SELECT 1
        FROM public.profesionales
       WHERE id = v_professor_id
         AND lower(nullif(trim(email), '')) = v_actor_email
    ) THEN
    RAISE EXCEPTION 'staff may only manage consultation slots linked to their professional profile'
      USING errcode = '42501';
  END IF;

  SELECT lower(trim(coalesce(rol, '')))
    INTO v_target_role
    FROM public.profiles
   WHERE id = v_target_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'target profile not found' USING errcode = 'P0002';
  END IF;

  IF NOT v_actor_is_staff AND v_target_role IN ('admin', 'profesor', 'trabajador', 'profesional') THEN
    RAISE EXCEPTION 'staff users cannot book consultations' USING errcode = '42501';
  END IF;

  IF NOT v_actor_is_staff THEN
    BEGIN
      SELECT CASE
        WHEN trim(coalesce(valor, '')) ~ '^[0-9]{1,3}$'
          THEN least(168, greatest(0, trim(valor)::integer))
        ELSE 12
      END
        INTO v_booking_limit_hours
        FROM public.configuracion
       WHERE clave = 'horas_limite_reserva'
       LIMIT 1;
    EXCEPTION
      WHEN invalid_text_representation OR numeric_value_out_of_range THEN
        v_booking_limit_hours := 12;
    END;
    v_booking_limit_hours := coalesce(v_booking_limit_hours, 12);

    IF v_starts_at <= now() THEN
      RAISE EXCEPTION 'consultation slot has already passed' USING errcode = 'P0001';
    END IF;
    IF v_starts_at <= now() + make_interval(hours => v_booking_limit_hours) THEN
      RAISE EXCEPTION 'consultation booking deadline passed' USING errcode = 'P0001';
    END IF;
  END IF;

  IF p_tipo = 'psicologia' THEN
    IF EXISTS (
      SELECT 1 FROM public.reservas_psicologia
       WHERE clase_id = p_clase_id AND user_id = v_target_id AND estado = 'confirmada'
    ) OR EXISTS (
      SELECT 1 FROM public.reservas_yoga
       WHERE clase_id = p_clase_id AND user_id = v_target_id AND estado = 'confirmada'
    ) THEN
      RAISE EXCEPTION 'consultation already booked' USING errcode = '23505';
    END IF;
  ELSE
    IF EXISTS (
      SELECT 1 FROM public.reservas_nutricion
       WHERE clase_id = p_clase_id AND user_id = v_target_id AND estado = 'confirmada'
    ) OR EXISTS (
      SELECT 1 FROM public.reservas_yoga
       WHERE clase_id = p_clase_id AND user_id = v_target_id AND estado = 'confirmada'
    ) THEN
      RAISE EXCEPTION 'consultation already booked' USING errcode = '23505';
    END IF;
  END IF;

  SELECT (
    coalesce((SELECT count(*) FROM public.reservas_psicologia WHERE clase_id = p_clase_id AND estado = 'confirmada'), 0)
    +
    coalesce((SELECT count(*) FROM public.reservas_nutricion WHERE clase_id = p_clase_id AND estado = 'confirmada'), 0)
    +
    coalesce((SELECT sum(greatest(coalesce(num_plazas_reservadas, 1), coalesce(num_plazas, 1), 1)) FROM public.reservas_yoga WHERE clase_id = p_clase_id AND estado = 'confirmada'), 0)
  )::integer INTO v_occupied;

  IF v_occupied >= v_capacity THEN
    RAISE EXCEPTION 'consultation is full' USING errcode = 'P0001';
  END IF;

  -- [C5] SOLO staff/admin autorizado puede omitir el cobro de saldo
  v_no_charge := (v_actor_is_staff AND NOT coalesce(p_cobrar_saldo, true));

  IF (v_is_free OR v_name LIKE '%introduct%') THEN
    v_is_free := true;
  END IF;

  IF v_effective_producto = '' THEN
    IF v_is_free THEN
      v_effective_producto := 'Sesión Introductoria Gratuita (0 €)';
    ELSIF v_is_group THEN
      v_effective_producto := 'Sesión Grupal (30 €)';
    ELSE
      SELECT coalesce(metodo_pago, 'Consulta ' || initcap(p_tipo)) INTO v_effective_producto
        FROM public.clases WHERE id = p_clase_id;
      IF v_effective_producto IS NULL OR v_effective_producto = '' THEN
        v_effective_producto := 'Consulta ' || initcap(p_tipo);
      END IF;
    END IF;
  END IF;

  -- [C5] SOLO staff puede modificar los metadatos de precio de la clase
  IF v_actor_is_staff AND NOT v_is_group THEN
    UPDATE public.clases
       SET metodo_pago = COALESCE(NULLIF(v_effective_producto, ''), metodo_pago),
           stripe_lookup_key = COALESCE(NULLIF(v_effective_lookup, ''), stripe_lookup_key)
     WHERE id = p_clase_id;
  END IF;

  IF v_is_free THEN
    IF p_tipo = 'psicologia' THEN
      INSERT INTO public.reservas_psicologia (
        clase_id, user_id, estado, saldo_descontado, saldo_gratis_descontado,
        producto_contratado, stripe_lookup_key, origen_pago, notas
      ) VALUES (
        p_clase_id, v_target_id, 'confirmada', false, false,
        v_effective_producto, coalesce(nullif(v_effective_lookup, ''), 'gratuita'), v_effective_origen, v_effective_notas
      ) RETURNING id INTO v_reservation_id;
    ELSE
      INSERT INTO public.reservas_nutricion (
        clase_id, user_id, estado, saldo_descontado, saldo_gratis_descontado,
        producto_contratado, stripe_lookup_key, origen_pago, notas
      ) VALUES (
        p_clase_id, v_target_id, 'confirmada', false, false,
        v_effective_producto, coalesce(nullif(v_effective_lookup, ''), 'gratuita'), v_effective_origen, v_effective_notas
      ) RETURNING id INTO v_reservation_id;
    END IF;
    RETURN v_reservation_id;
  END IF;

  v_charge_credit := NOT v_no_charge;

  IF v_charge_credit THEN
    IF v_is_group THEN
      UPDATE public.profiles
         SET saldo_grupal = saldo_grupal - 1
       WHERE id = v_target_id
         AND saldo_grupal >= 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'insufficient group session credit' USING errcode = 'P0001';
      END IF;
    ELSIF p_tipo = 'psicologia' THEN
      UPDATE public.profiles
         SET saldo_psicologia = saldo_psicologia - 1
       WHERE id = v_target_id
         AND saldo_psicologia >= 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'insufficient psychology credit' USING errcode = 'P0001';
      END IF;
    ELSIF p_tipo = 'nutricion' THEN
      UPDATE public.profiles
         SET saldo_nutricion = saldo_nutricion - 1
       WHERE id = v_target_id
         AND saldo_nutricion >= 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'insufficient nutrition credit' USING errcode = 'P0001';
      END IF;
    END IF;
  END IF;

  IF p_tipo = 'psicologia' THEN
    INSERT INTO public.reservas_psicologia (
      clase_id, user_id, estado, saldo_descontado, saldo_gratis_descontado,
      producto_contratado, stripe_lookup_key, origen_pago, notas
    ) VALUES (
      p_clase_id, v_target_id, 'confirmada', v_charge_credit, false,
      v_effective_producto, v_effective_lookup, v_effective_origen, v_effective_notas
    ) RETURNING id INTO v_reservation_id;
  ELSE
    INSERT INTO public.reservas_nutricion (
      clase_id, user_id, estado, saldo_descontado, saldo_gratis_descontado,
      producto_contratado, stripe_lookup_key, origen_pago, notas
    ) VALUES (
      p_clase_id, v_target_id, 'confirmada', v_charge_credit, false,
      v_effective_producto, v_effective_lookup, v_effective_origen, v_effective_notas
    ) RETURNING id INTO v_reservation_id;
  END IF;

  RETURN v_reservation_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reservar_consulta_virtual(
  p_tipo text,
  p_profesor_id bigint,
  p_fecha_inicio timestamp with time zone,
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
  v_actor_is_staff boolean := false;
  v_target_user_id uuid;
  v_effective_charge boolean;
  v_clase_id bigint;
  v_duracion integer := 60;
  v_nombre_clase text;
  v_fecha_fin timestamptz;
  v_effective_producto text := trim(coalesce(p_producto_contratado, ''));
  v_effective_lookup text := trim(coalesce(p_stripe_lookup_key, ''));
  v_effective_origen text := trim(coalesce(p_origen_pago, 'local'));
  v_effective_notas text := left(trim(coalesce(p_notas, '')), 1000);
  v_lock_key text;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING errcode = '42501';
  END IF;
  IF p_tipo IS NULL OR p_tipo NOT IN ('psicologia', 'nutricion') THEN
    RAISE EXCEPTION 'invalid consultation type' USING errcode = '22023';
  END IF;
  IF p_profesor_id IS NULL OR p_fecha_inicio IS NULL THEN
    RAISE EXCEPTION 'invalid consultation request' USING errcode = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profesionales WHERE id = p_profesor_id) THEN
    RAISE EXCEPTION 'invalid professional' USING errcode = '22023';
  END IF;

  v_actor_is_staff := public.es_staff_actual();
  IF NOT v_actor_is_staff THEN
    IF p_fecha_inicio <= now() OR p_fecha_inicio > now() + interval '120 days' THEN
      RAISE EXCEPTION 'consultation date out of allowed range' USING errcode = '22023';
    END IF;
    v_target_user_id := v_actor_id;
    v_effective_charge := true;
  ELSE
    v_target_user_id := coalesce(p_user_id, v_actor_id);
    v_effective_charge := coalesce(p_cobrar_saldo, true);
  END IF;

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
      nombre, fecha_inicio, fecha_fin, capacidad_max, profesor_id,
      tipo_clase, duracion_minutos, activa, metodo_pago, stripe_lookup_key
    ) VALUES (
      v_nombre_clase, p_fecha_inicio, v_fecha_fin, 1, p_profesor_id,
      p_tipo, v_duracion, true,
      CASE WHEN v_actor_is_staff THEN nullif(v_effective_producto, '') ELSE NULL END,
      CASE WHEN v_actor_is_staff THEN nullif(v_effective_lookup, '') ELSE NULL END
    ) RETURNING id INTO v_clase_id;
  END IF;

  RETURN public.reservar_consulta_atomica(
    p_tipo,
    v_clase_id,
    v_target_user_id,
    v_effective_charge,
    v_effective_producto,
    v_effective_lookup,
    v_effective_origen,
    v_effective_notas
  );
END;
$function$;

-- -----------------------------------------------------------------------------
-- 7. [H3] Limitar limpiar_meses_caducados: usuario normal solo limpia sus
--    propios periodos caducados y no ve contadores globales de otros clientes.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.limpiar_meses_caducados()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_current_month date := date_trunc('month', timezone('Europe/Madrid', now()))::date;
  v_uid uuid := auth.uid();
  v_is_privileged boolean := (coalesce(auth.role(), '') = 'service_role') OR public.es_staff_actual();
  v_deleted_unlimited integer := 0;
  v_deleted_monthly integer := 0;
  v_deleted_special integer := 0;
  v_updated_profiles integer := 0;
BEGIN
  IF NOT v_is_privileged AND v_uid IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión.' USING errcode = '42501';
  END IF;

  IF NOT v_is_privileged THEN
    DELETE FROM public.unlimited_membership_periods
     WHERE user_id = v_uid
       AND (ends_at <= v_now OR (ends_at IS NULL AND membership_month < v_current_month));

    DELETE FROM public.monthly_membership_periods
     WHERE user_id = v_uid
       AND (ends_at <= v_now OR (ends_at IS NULL AND membership_month < v_current_month));

    DELETE FROM public.bonos_clases_especiales b
     WHERE b.user_id = v_uid
       AND b.mes < v_current_month
       AND NOT (
         b.origen = 'bono_ilimitado'
         AND EXISTS (
           SELECT 1 FROM public.unlimited_membership_periods u
            WHERE u.user_id = v_uid AND u.ends_at > v_now
         )
       );

    UPDATE public.profiles p
       SET bono_mensual_activo = false,
           bono_mensual_inicio = NULL,
           bono_mensual_fin = NULL,
           updated_at = v_now
     WHERE p.id = v_uid
       AND (p.bono_mensual_activo = true OR p.bono_mensual_inicio IS NOT NULL OR p.bono_mensual_fin IS NOT NULL)
       AND NOT EXISTS (
         SELECT 1 FROM public.unlimited_membership_periods u
          WHERE u.user_id = v_uid AND u.ends_at > v_now
       );

    RETURN jsonb_build_object('success', true, 'scope', 'self', 'executed_at', v_now);
  END IF;

  WITH del_unlim AS (
    DELETE FROM public.unlimited_membership_periods
     WHERE ends_at <= v_now
        OR (ends_at IS NULL AND membership_month < v_current_month)
     RETURNING id
  )
  SELECT count(*) INTO v_deleted_unlimited FROM del_unlim;

  WITH del_month AS (
    DELETE FROM public.monthly_membership_periods
     WHERE ends_at <= v_now
        OR (ends_at IS NULL AND membership_month < v_current_month)
     RETURNING id
  )
  SELECT count(*) INTO v_deleted_monthly FROM del_month;

  WITH del_spec AS (
    DELETE FROM public.bonos_clases_especiales b
     WHERE b.mes < v_current_month
       AND NOT (
         b.origen = 'bono_ilimitado'
         AND EXISTS (
           SELECT 1 FROM public.unlimited_membership_periods u
            WHERE u.user_id = b.user_id AND u.ends_at > v_now
         )
       )
     RETURNING id
  )
  SELECT count(*) INTO v_deleted_special FROM del_spec;

  WITH upd_profiles_off AS (
    UPDATE public.profiles p
       SET bono_mensual_activo = false,
           bono_mensual_inicio = NULL,
           bono_mensual_fin = NULL,
           updated_at = v_now
     WHERE (
             p.bono_mensual_activo = true
             OR p.bono_mensual_inicio IS NOT NULL
             OR p.bono_mensual_fin IS NOT NULL
           )
       AND NOT EXISTS (
         SELECT 1 FROM public.unlimited_membership_periods u
          WHERE u.user_id = p.id AND u.ends_at > v_now
       )
     RETURNING p.id
  )
  SELECT count(*) INTO v_updated_profiles FROM upd_profiles_off;

  UPDATE public.profiles p
     SET bono_mensual_activo = true,
         bono_mensual_inicio = sub.min_start,
         bono_mensual_fin = sub.max_end,
         updated_at = v_now
    FROM (
      SELECT user_id, min(starts_at) AS min_start, max(ends_at) AS max_end
        FROM public.unlimited_membership_periods
       WHERE ends_at > v_now
       GROUP BY user_id
    ) sub
   WHERE p.id = sub.user_id
     AND (
       p.bono_mensual_activo IS NOT TRUE
       OR p.bono_mensual_inicio IS DISTINCT FROM sub.min_start
       OR p.bono_mensual_fin IS DISTINCT FROM sub.max_end
     );

  RETURN jsonb_build_object(
    'success', true,
    'scope', 'global',
    'deleted_unlimited', v_deleted_unlimited,
    'deleted_monthly', v_deleted_monthly,
    'deleted_special', v_deleted_special,
    'updated_profiles', v_updated_profiles,
    'executed_at', v_now
  );
END;
$function$;

-- -----------------------------------------------------------------------------
-- 8. [C7] RPC atómica (anti-TOCTOU) para verificación de códigos de recuperación
--    Solo invocable por service_role desde reset-password-with-code.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.consumir_intento_recuperacion_codigo(
  p_user_id uuid,
  p_code_hash text,
  p_max_attempts integer DEFAULT 5
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_row record;
  v_new_attempts integer;
  v_limit integer := greatest(1, least(coalesce(p_max_attempts, 5), 10));
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role required' USING errcode = '42501';
  END IF;

  IF p_user_id IS NULL OR coalesce(trim(p_code_hash), '') = '' THEN
    RETURN 'invalid';
  END IF;

  -- Serializar intentos concurrentes sobre la misma cuenta
  PERFORM pg_advisory_xact_lock(hashtext('pwd_reset:' || p_user_id::text));

  SELECT id, code_hash, attempts
    INTO v_row
    FROM public.password_reset_codes
   WHERE user_id = p_user_id
     AND used_at IS NULL
     AND expires_at > now()
   ORDER BY created_at DESC
   LIMIT 1
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'none';
  END IF;

  v_new_attempts := coalesce(v_row.attempts, 0) + 1;

  IF v_row.code_hash = p_code_hash THEN
    -- Marcar este código y cualquier otro pendiente del usuario como consumido
    UPDATE public.password_reset_codes
       SET attempts = v_new_attempts,
           used_at = now()
     WHERE user_id = p_user_id
       AND used_at IS NULL;
    RETURN 'ok';
  END IF;

  IF v_new_attempts >= v_limit THEN
    UPDATE public.password_reset_codes
       SET attempts = v_new_attempts,
           used_at = now()
     WHERE id = v_row.id;
    RETURN 'locked';
  END IF;

  UPDATE public.password_reset_codes
     SET attempts = v_new_attempts
   WHERE id = v_row.id;
  RETURN 'mismatch';
END;
$function$;

REVOKE ALL ON FUNCTION public.consumir_intento_recuperacion_codigo(uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consumir_intento_recuperacion_codigo(uuid, text, integer) TO service_role;

-- -----------------------------------------------------------------------------
-- 9. [H1] RPC obtener_mi_perfil_profesional() para eliminar emails hardcoded
--    en profile.html (KNOWN_PROFESSORES_MAP)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.obtener_mi_perfil_profesional()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_role text;
  v_email text;
  v_prof public.profesionales%rowtype;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT lower(trim(coalesce(rol, ''))), lower(nullif(trim(email), ''))
    INTO v_role, v_email
    FROM public.profiles
   WHERE id = v_uid
     AND coalesce(activo, true) = true
     AND coalesce(account_deletion_pending, false) = false;

  IF NOT FOUND OR v_role NOT IN ('admin', 'profesor', 'trabajador', 'profesional') OR v_email IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT *
    INTO v_prof
    FROM public.profesionales
   WHERE lower(trim(coalesce(email, ''))) = v_email
      OR lower(trim(coalesce(email_notificaciones, ''))) = v_email
   ORDER BY id ASC
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN to_jsonb(v_prof);
END;
$function$;

REVOKE ALL ON FUNCTION public.obtener_mi_perfil_profesional() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_mi_perfil_profesional() TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 10. [C4/H3] Restringir RLS de stripe_customers, stripe_purchases,
--     notificaciones_email_log y clases
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS marketing_report_staff_select_customers ON public.stripe_customers;
CREATE POLICY stripe_customers_select_admin_only
  ON public.stripe_customers
  FOR SELECT
  TO authenticated
  USING (public.es_admin_actual());

DROP POLICY IF EXISTS marketing_report_staff_select_purchases ON public.stripe_purchases;
CREATE POLICY stripe_purchases_select_own_or_admin
  ON public.stripe_purchases
  FOR SELECT
  TO authenticated
  USING ((user_id = (SELECT auth.uid())) OR public.es_admin_actual());

DROP POLICY IF EXISTS "Usuarios autenticados y servicio pueden registrar notificacione" ON public.notificaciones_email_log;
DROP POLICY IF EXISTS "Admins y staff pueden consultar logs de notificaciones" ON public.notificaciones_email_log;

CREATE POLICY notificaciones_email_log_insert_staff_only
  ON public.notificaciones_email_log
  FOR INSERT
  TO authenticated
  WITH CHECK (public.es_staff_actual());

CREATE POLICY notificaciones_email_log_select_admin_or_own_staff
  ON public.notificaciones_email_log
  FOR SELECT
  TO authenticated
  USING (
    public.es_admin_actual()
    OR (
      public.es_staff_actual()
      AND EXISTS (
        SELECT 1
          FROM public.profiles p
         WHERE p.id = (SELECT auth.uid())
           AND lower(trim(coalesce(p.email, ''))) = lower(trim(coalesce(notificaciones_email_log.destinatario, '')))
      )
    )
  );

DROP POLICY IF EXISTS "Admins can update clases" ON public.clases;
DROP POLICY IF EXISTS pol_clases_all_admin ON public.clases;
CREATE POLICY pol_clases_all_admin
  ON public.clases
  FOR ALL
  TO authenticated
  USING (public.es_admin_actual())
  WITH CHECK (public.es_admin_actual());

-- -----------------------------------------------------------------------------
-- 11. [C6] Cerrar escritura/edición/borrado ANÓNIMO en Storage gazapo-videos
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "gazapo anon upload" ON storage.objects;
DROP POLICY IF EXISTS "gazapo anon update" ON storage.objects;
DROP POLICY IF EXISTS "gazapo anon delete" ON storage.objects;

DROP POLICY IF EXISTS "gazapo admin write" ON storage.objects;
CREATE POLICY "gazapo admin write"
  ON storage.objects
  FOR ALL
  TO authenticated
  USING (bucket_id = 'gazapo-videos' AND public.es_admin_actual())
  WITH CHECK (bucket_id = 'gazapo-videos' AND public.es_admin_actual());

UPDATE storage.buckets
   SET file_size_limit = 52428800,
       allowed_mime_types = ARRAY['video/mp4', 'video/webm']
 WHERE id = 'gazapo-videos';

-- -----------------------------------------------------------------------------
-- 12. [H3] Revocar EXECUTE a anon en RPCs que requieren autenticación/admin
-- -----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.admin_registrar_consentimiento_papel(uuid, boolean, text, boolean) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.obtener_ocupacion_dashboard_admin(bigint[]) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.obtener_retencion_yoga_admin() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.obtener_estado_consentimiento_rgpd() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.obtener_perfil_habitos_usuario() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.registrar_consentimiento_rgpd(text, text, text, boolean, text) FROM PUBLIC, anon;

-- -----------------------------------------------------------------------------
-- 13. [H3] Fijar search_path en triggers con warning del Security Advisor
-- -----------------------------------------------------------------------------
ALTER FUNCTION public.farmacia_q19_posts_touch_updated_at() SET search_path = pg_catalog, public;
ALTER FUNCTION public.clases_online_touch_updated_at() SET search_path = pg_catalog, public;

-- -----------------------------------------------------------------------------
-- 14. [H3] Principio de mínimo privilegio en permisos de tabla (revocar
--     TRUNCATE, TRIGGER, REFERENCES de anon/authenticated y escrituras de anon)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT tablename
      FROM pg_tables
     WHERE schemaname = 'public'
  LOOP
    EXECUTE format('REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.%I FROM anon, authenticated', r.tablename);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON TABLE public.%I FROM anon', r.tablename);
  END LOOP;

  FOR r IN
    SELECT table_name
      FROM information_schema.views
     WHERE table_schema = 'public'
  LOOP
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON TABLE public.%I FROM anon, authenticated', r.table_name);
  END LOOP;
END $$;

-- Las vistas de analítica de interacciones solo las leen usuarios autenticados (staff)
REVOKE SELECT ON TABLE public.v_daily_interactions FROM anon;
REVOKE SELECT ON TABLE public.v_interaction_daily FROM anon;

COMMIT;
