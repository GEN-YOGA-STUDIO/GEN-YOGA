-- Migration: 202612010007_security_hardening_audit.sql
-- Cierre de brechas críticas de seguridad, PII y cron detectadas en auditoría:
--   1) Corregir bypass anónimo en admin_crear_cliente_mostrador (v_actor_id IS NOT NULL)
--   2) Añadir verificación estricta auth.uid() + rol staff en profesor_obtener_perfiles_alumnos
--   3) Proteger obtener_saldo_clases_especiales_mes frente a consultas de terceros
--   4) Convertir vista public.sesiones a security_invoker = true y enmascarar emails a no-staff
--   5) Reparar cron public.actualizar_clases_completadas() (reservas -> reservas_yoga)
--   6) Retirar RPCs legacy rotas (reservas/bonos_usuarios) sin auth.uid()
--   7) Revocar EXECUTE a PUBLIC/anon en RPCs admin/staff/usuario y triggers SECURITY DEFINER
--   8) Fijar search_path en las 8 funciones con search_path mutable
--   9) Limpiar privilegios de tabla excesivos en password_reset_codes, profesionales y credit_ledger
--  10) Actualizar app_remote_config web latest_version a '18.6'

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Endurecer admin_crear_cliente_mostrador (todas las sobrecargas)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_crear_cliente_mostrador(
  p_nombre text,
  p_apellidos text DEFAULT ''::text,
  p_bonos integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_caller_id uuid := auth.uid();
  v_caller_role text;
  v_nombre text;
  v_apellidos text;
  v_bonos int := coalesce(p_bonos, 0);
  v_profile_id uuid := gen_random_uuid();
  v_email text;
  v_created public.profiles%rowtype;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    IF v_caller_id IS NULL THEN
      RAISE EXCEPTION 'Debes iniciar sesión.' USING errcode = '42501';
    END IF;

    SELECT lower(trim(coalesce(rol, ''))) INTO v_caller_role
      FROM public.profiles WHERE id = v_caller_id;

    IF v_caller_role IS NULL OR v_caller_role NOT IN ('admin', 'trabajador', 'profesor', 'profesional', 'recepcion') THEN
      RAISE EXCEPTION 'Permisos insuficientes para crear clientes.' USING errcode = '42501';
    END IF;
  END IF;

  v_nombre := regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g');
  v_apellidos := regexp_replace(trim(coalesce(p_apellidos, '')), '\s+', ' ', 'g');

  IF length(v_nombre) < 1 THEN
    RAISE EXCEPTION 'El nombre es obligatorio.' USING errcode = '22023';
  END IF;

  IF v_bonos < 0 OR v_bonos > 10000 THEN
    RAISE EXCEPTION 'Los bonos deben estar entre 0 y 10000.' USING errcode = '22023';
  END IF;

  v_email := 'mostrador+' || substr(md5(v_profile_id::text || clock_timestamp()::text), 1, 16) || '@genyoga.studio';

  INSERT INTO public.profiles (
    id, email, nombre, apellidos, rol, bonos,
    saldo_clases_gratis, saldo_consultas_gratis, saldo_yoga_compania
  ) VALUES (
    v_profile_id, v_email, v_nombre, v_apellidos, 'cliente', v_bonos,
    1, 0, 0
  )
  RETURNING * INTO v_created;

  RETURN to_jsonb(v_created);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_crear_cliente_mostrador(
  p_nombre text,
  p_apellidos text DEFAULT ''::text,
  p_bonos integer DEFAULT 0,
  p_email text DEFAULT NULL::text,
  p_telefono text DEFAULT NULL::text,
  p_notas text DEFAULT NULL::text
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_caller_id uuid := auth.uid();
  v_caller_role text;
  v_user_id uuid;
  v_email text;
  v_kiosk_id text;
  v_nombre text := trim(coalesce(p_nombre, ''));
  v_apellidos text := trim(coalesce(p_apellidos, ''));
  v_bonos integer := greatest(0, least(10000, coalesce(p_bonos, 0)));
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    IF v_caller_id IS NULL THEN
      RAISE EXCEPTION 'Debes iniciar sesión.' USING errcode = '42501';
    END IF;

    SELECT lower(trim(coalesce(rol, ''))) INTO v_caller_role
      FROM public.profiles WHERE id = v_caller_id;

    IF v_caller_role IS NULL OR v_caller_role NOT IN ('admin', 'trabajador', 'profesor', 'profesional', 'recepcion') THEN
      RAISE EXCEPTION 'No tienes permisos para crear clientes desde el mostrador.' USING errcode = '42501';
    END IF;
  END IF;

  IF v_nombre = '' THEN
    RAISE EXCEPTION 'El nombre del cliente es obligatorio.' USING errcode = '22023';
  END IF;

  v_email := NULLIF(btrim(p_email), '');
  IF v_email IS NULL THEN
    v_kiosk_id := encode(gen_random_bytes(8), 'hex');
    v_email := 'mostrador+' || v_kiosk_id || '@genyoga.studio';
  END IF;

  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at
  ) VALUES (
    '00000000-0000-0000-0000-000000000000',
    gen_random_uuid(),
    'authenticated',
    'authenticated',
    v_email,
    crypt(encode(gen_random_bytes(16), 'hex'), gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}',
    json_build_object('nombre', v_nombre, 'apellidos', v_apellidos, 'auth_method', 'kiosk'),
    now(),
    now()
  )
  RETURNING id INTO v_user_id;

  INSERT INTO public.profiles (
    id, email, nombre, apellidos, telefono, bonos, rol, notas,
    saldo_clases_gratis, saldo_yoga_compania, saldo_consultas_gratis
  ) VALUES (
    v_user_id, v_email, v_nombre, v_apellidos,
    NULLIF(btrim(p_telefono), ''), v_bonos, 'cliente', NULLIF(btrim(p_notas), ''),
    1, 0, 0
  )
  ON CONFLICT (id) DO UPDATE SET
    nombre = EXCLUDED.nombre,
    apellidos = EXCLUDED.apellidos,
    telefono = COALESCE(EXCLUDED.telefono, public.profiles.telefono),
    bonos = public.profiles.bonos + v_bonos,
    notas = COALESCE(EXCLUDED.notas, public.profiles.notas);

  RETURN json_build_object(
    'success', true,
    'created', true,
    'profile', json_build_object(
      'id', v_user_id,
      'email', v_email,
      'nombre', v_nombre,
      'apellidos', v_apellidos,
      'telefono', p_telefono,
      'bonos', v_bonos,
      'notas', p_notas
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_crear_cliente_mostrador(
  p_nombre text,
  p_apellidos text DEFAULT ''::text,
  p_fecha_nacimiento date DEFAULT NULL::date,
  p_telefono text DEFAULT NULL::text,
  p_email text DEFAULT NULL::text,
  p_notas text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_profile_id uuid;
  v_email text;
  v_nombre text := trim(coalesce(p_nombre, ''));
  v_apellidos text := trim(coalesce(p_apellidos, ''));
  v_notas text := trim(coalesce(p_notas, ''));
  v_created public.profiles%ROWTYPE;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    IF v_actor_id IS NULL THEN
      RAISE EXCEPTION 'Debes iniciar sesión.' USING errcode = '42501';
    END IF;
    SELECT lower(trim(coalesce(rol, ''))) INTO v_actor_role
      FROM public.profiles WHERE id = v_actor_id;
    IF v_actor_role IS NULL OR v_actor_role NOT IN ('admin', 'profesor', 'trabajador', 'profesional', 'recepcion') THEN
      RAISE EXCEPTION 'No tienes permiso para registrar clientes desde el mostrador.' USING errcode = '42501';
    END IF;
  END IF;

  IF v_nombre = '' THEN
    RAISE EXCEPTION 'El nombre del cliente es obligatorio.' USING errcode = '22023';
  END IF;

  v_profile_id := gen_random_uuid();
  v_email := lower(trim(coalesce(p_email, '')));
  IF v_email = '' THEN
    v_email := 'kiosk.' || replace(v_profile_id::text, '-', '') || '@cliente.genyoga.studio';
  END IF;

  INSERT INTO public.profiles (
    id, email, nombre, apellidos, fecha_nacimiento, telefono, notas, rol,
    bonos, saldo_clases_gratis, saldo_consultas_gratis, saldo_yoga_compania
  ) VALUES (
    v_profile_id, v_email, v_nombre, v_apellidos, p_fecha_nacimiento,
    nullif(v_telefono, ''), v_notas, 'cliente',
    0, 1, 0, 0
  )
  RETURNING * INTO v_created;

  RETURN to_jsonb(v_created);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_crear_cliente_mostrador(text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_crear_cliente_mostrador(text, text, integer) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_crear_cliente_mostrador(text, text, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_crear_cliente_mostrador(text, text, integer, text, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_crear_cliente_mostrador(text, text, date, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_crear_cliente_mostrador(text, text, date, text, text, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Endurecer profesor_obtener_perfiles_alumnos (evitar fuga masiva de PII)
-- ---------------------------------------------------------------------------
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
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    IF v_actor_id IS NULL THEN
      RAISE EXCEPTION 'Debes iniciar sesión.' USING errcode = '42501';
    END IF;

    SELECT lower(trim(coalesce(p.rol, ''))) INTO v_actor_role
      FROM public.profiles p
     WHERE p.id = v_actor_id;

    IF v_actor_role IS NULL OR v_actor_role NOT IN ('admin', 'profesor', 'trabajador', 'profesional', 'recepcion') THEN
      RAISE EXCEPTION 'No tienes permisos para consultar perfiles de alumnos.' USING errcode = '42501';
    END IF;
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
  WHERE p.id = ANY(p_user_ids);
END;
$function$;

REVOKE ALL ON FUNCTION public.profesor_obtener_perfiles_alumnos(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.profesor_obtener_perfiles_alumnos(uuid[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Proteger obtener_saldo_clases_especiales_mes frente a consultas ajenas
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.obtener_saldo_clases_especiales_mes(
  p_user_id uuid,
  p_mes date DEFAULT NULL::date
)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT CASE
    WHEN coalesce(auth.role(), '') = 'service_role'
      OR (auth.uid() IS NOT NULL AND (p_user_id = auth.uid() OR public.es_staff_o_admin(auth.uid())))
    THEN coalesce((
      SELECT sum(saldo)::integer
        FROM public.bonos_clases_especiales
       WHERE user_id = p_user_id
         AND mes = date_trunc('month', coalesce(p_mes, timezone('Europe/Madrid', now())::date))::date
         AND saldo > 0
    ), 0)
    ELSE 0
  END;
$function$;

REVOKE ALL ON FUNCTION public.obtener_saldo_clases_especiales_mes(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_saldo_clases_especiales_mes(uuid, date) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Vista public.sesiones -> security_invoker y emails protegidos
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.sesiones
WITH (security_invoker = true) AS
SELECT
  c.id,
  c.nombre,
  c.tipo_clase,
  c.fecha_inicio,
  c.fecha_fin,
  c.duracion_minutos,
  c.capacidad_max,
  c.profesor_id,
  p.nombre AS profesional_nombre,
  p.apellidos AS profesional_apellidos,
  CASE
    WHEN coalesce(auth.role(), '') = 'service_role'
      OR (auth.uid() IS NOT NULL AND public.es_staff_o_admin(auth.uid()))
    THEN p.email
    ELSE NULL::text
  END AS profesional_email,
  p.foto_url AS profesional_foto_url,
  c.activa,
  c.es_especial,
  c.es_gratuita,
  c.created_at,
  c.updated_at,
  c.profesor2_id,
  p2.nombre AS profesional2_nombre,
  p2.apellidos AS profesional2_apellidos,
  CASE
    WHEN coalesce(auth.role(), '') = 'service_role'
      OR (auth.uid() IS NOT NULL AND public.es_staff_o_admin(auth.uid()))
    THEN p2.email
    ELSE NULL::text
  END AS profesional2_email,
  p2.foto_url AS profesional2_foto_url
FROM public.clases c
LEFT JOIN public.profesionales p ON p.id = c.profesor_id
LEFT JOIN public.profesionales p2 ON p2.id = c.profesor2_id;

REVOKE ALL ON public.sesiones FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sesiones TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Reparar cron public.actualizar_clases_completadas() (reservas_yoga)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.actualizar_clases_completadas()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  UPDATE public.profiles p
     SET clases_completadas = coalesce(sub.cnt, 0)
    FROM (
      SELECT p2.id AS user_id, count(r.id)::integer AS cnt
        FROM public.profiles p2
        LEFT JOIN public.reservas_yoga r
          ON r.user_id = p2.id
         AND r.estado = 'confirmada'
        LEFT JOIN public.clases c
          ON c.id = r.clase_id
         AND c.fecha_fin < now()
       GROUP BY p2.id
    ) sub
   WHERE p.id = sub.user_id
     AND coalesce(p.clases_completadas, -1) IS DISTINCT FROM coalesce(sub.cnt, 0)
     AND EXISTS (
       SELECT 1
         FROM public.reservas_yoga r2
         JOIN public.clases c2 ON c2.id = r2.clase_id
        WHERE r2.user_id = p.id
          AND r2.estado = 'confirmada'
          AND c2.fecha_fin < now()
     );
END;
$function$;

REVOKE ALL ON FUNCTION public.actualizar_clases_completadas() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.actualizar_clases_completadas() TO service_role;

-- ---------------------------------------------------------------------------
-- 6. Eliminar RPCs legacy sin control de sesión sobre tablas inexistentes
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.reservar_clase(bigint, uuid);
DROP FUNCTION IF EXISTS public.cancelar_reserva(bigint, uuid);
DROP FUNCTION IF EXISTS public.reservarconbono(bigint, uuid);
DROP FUNCTION IF EXISTS public.reservarconbono(uuid, uuid);
DROP FUNCTION IF EXISTS public.cancelarconbono(bigint);
DROP FUNCTION IF EXISTS public.cancelarconbono(uuid);
DROP FUNCTION IF EXISTS public.get_bonos_disponibles(uuid);
DROP FUNCTION IF EXISTS public.recalcular_stats_mes_anterior();
DROP FUNCTION IF EXISTS public.calcular_estadisticas_clases();

-- ---------------------------------------------------------------------------
-- 7. Revocar EXECUTE a PUBLIC/anon en RPCs privadas y funciones de trigger
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.admin_actualizar_perfil_usuario(uuid, text, text, text, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_actualizar_perfil_usuario(uuid, text, text, text, date, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_actualizar_perfil_usuario(uuid, text, text, text, date, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_actualizar_perfil_usuario(uuid, text, text, text, date, text, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_ajustar_creditos_reprogramacion(uuid, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_ajustar_creditos_reprogramacion(uuid, integer, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_eliminar_usuario_completo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_eliminar_usuario_completo(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_fusionar_perfiles(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_fusionar_perfiles(uuid, uuid, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_obtener_asistencias_completas(bigint[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_obtener_asistencias_completas(bigint[]) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_retirar_credito_reprogramacion(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_retirar_credito_reprogramacion(bigint) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_set_promo_50(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_promo_50(uuid, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_vaciar_creditos_reprogramacion(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_vaciar_creditos_reprogramacion(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.ajustar_saldo_usuario(uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ajustar_saldo_usuario(uuid, text, integer) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_actualizar_clase_simple(bigint, text, bigint, timestamptz, timestamptz, integer, integer, bigint, boolean, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_actualizar_clase_simple(bigint, text, bigint, timestamptz, timestamptz, integer, integer, bigint, boolean, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.asegurar_saldos_bienvenida_usuario() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asegurar_saldos_bienvenida_usuario() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.cancelar_con_bono(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancelar_con_bono(bigint) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.canjear_codigo_promocional(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.canjear_codigo_promocional(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.canjear_oferta_promocional(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.canjear_oferta_promocional(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.check_cancellation_policy(timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_cancellation_policy(timestamptz, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.es_staff_o_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.es_staff_o_admin(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.obtener_mis_ofertas_canjeadas() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_mis_ofertas_canjeadas() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.register_push_token(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_push_token(text, text, text, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.unregister_push_token(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unregister_push_token(text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.reservar_con_bono_compania(bigint, uuid, text, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reservar_con_bono_compania(bigint, uuid, text, integer, jsonb) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.reservar_yoga_compania_multiplaza(bigint, text, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reservar_yoga_compania_multiplaza(bigint, text, integer, jsonb) TO authenticated, service_role;

-- Trigger functions: nunca deben invocarse por REST/RPC
REVOKE ALL ON FUNCTION public.borrar_auth_si_desaparece_perfil() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_deleted_auth_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_profile_to_profesional() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_guard_class_credit_packs_bounds() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_guard_reservas_consulta_atomic_bi() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_guard_reservas_yoga_atomic_bi() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_guard_reservas_yoga_bi() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_ledger_bonos_especiales_aiu() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_ledger_class_credit_packs_ai() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_ledger_monthly_periods_ai() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_ledger_reservas_consulta_aiud() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_ledger_reservas_yoga_aiud() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_ledger_unlimited_periods_ai() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_profiles_welcome_ledger_ai() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Fijar search_path en las funciones restantes del Security Advisor
-- ---------------------------------------------------------------------------
ALTER FUNCTION public.admin_actualizar_clase_simple(bigint, text, bigint, timestamptz, timestamptz, integer, integer, bigint, boolean, text, text)
  SET search_path = pg_catalog, public;
ALTER FUNCTION public.reject_1330_to_1430_slots()
  SET search_path = pg_catalog, public;
ALTER FUNCTION public.enforce_capacidad_max_rules()
  SET search_path = pg_catalog, public;
ALTER FUNCTION public.fn_reject_angel_invalid_slots()
  SET search_path = pg_catalog, public;
ALTER FUNCTION public.fn_reject_yanira_1030_slots()
  SET search_path = pg_catalog, public;
ALTER FUNCTION public.sanitize_telemetry_text(text, integer)
  SET search_path = pg_catalog, public;
ALTER FUNCTION public.es_clase_elegible_bono_gratis(text, timestamptz, text, boolean)
  SET search_path = pg_catalog, public;

-- ---------------------------------------------------------------------------
-- 9. Limpiar privilegios de tabla excesivos en password_reset_codes, profesionales y credit_ledger
-- ---------------------------------------------------------------------------
REVOKE ALL ON TABLE public.password_reset_codes FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.password_reset_codes TO service_role;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.profesionales FROM PUBLIC, anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.profesionales FROM authenticated;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.credit_ledger FROM PUBLIC, anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.credit_ledger FROM authenticated;

-- ---------------------------------------------------------------------------
-- 10. Sincronizar app_remote_config para web
-- ---------------------------------------------------------------------------
UPDATE public.app_remote_config
   SET latest_version = '18.6',
       updated_at = now()
 WHERE platform = 'web';

COMMIT;
