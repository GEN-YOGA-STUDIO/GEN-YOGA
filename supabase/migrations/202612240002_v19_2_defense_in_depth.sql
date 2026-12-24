-- ============================================================================
-- GEN YOGA v19.1.1 / Defensa en Profundidad (Auditoría Red-Team Defensiva)
-- Fecha: 2026-12-24
--
-- Cierra brechas residuales de exposición de datos y control de acceso:
--   1. admin_auditar_bonos_duplicados(): restringido a admin activo (sin emails
--      de clientes a profesores).
--   2. admin_crear_o_obtener_usuario_temporal(): exige staff activo y bloquea
--      acceso/modificación sobre cuentas admin o staff por parte de no-admin.
--   3. puede_ver_reserva_consulta(): exige activo = true y account_deletion_pending = false.
--   4. Estandariza políticas RLS heredadas a es_admin_actual() / es_staff_actual()
--      (cierra acceso a cuentas desactivadas y limita telemetría/ledger/RGPD a admin).
--   5. Revoca SELECT al rol anon en 11 tablas privadas y escrituras directas
--      a authenticated en reservas_talleres.
-- ============================================================================

BEGIN;

-- 1. admin_auditar_bonos_duplicados: solo admin activo o service_role
CREATE OR REPLACE FUNCTION public.admin_auditar_bonos_duplicados()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_flags_fantasma jsonb := '[]'::jsonb;
  v_dobles_periodos jsonb := '[]'::jsonb;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    IF NOT public.es_admin_actual() THEN
      RAISE EXCEPTION 'Solo administración activa puede auditar bonos.' USING errcode = '42501';
    END IF;
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
    INTO v_flags_fantasma
    FROM (
      SELECT p.id, trim(coalesce(p.nombre, '') || ' ' || coalesce(p.apellidos, '')) AS nombre,
             p.email, p.bono_mensual_activo, p.bono_mensual_inicio, p.bono_mensual_fin
        FROM public.profiles p
       WHERE (p.bono_mensual_activo = true OR (p.bono_mensual_fin IS NOT NULL AND p.bono_mensual_fin > now()))
         AND NOT EXISTS (
           SELECT 1 FROM public.unlimited_membership_periods u
            WHERE u.user_id = p.id AND u.ends_at > now()
         )
       ORDER BY nombre
    ) t;

  SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
    INTO v_dobles_periodos
    FROM (
      SELECT p.id, trim(coalesce(p.nombre, '') || ' ' || coalesce(p.apellidos, '')) AS nombre,
             p.email,
             u.id AS unlimited_id,
             m.id AS monthly_id,
             m.plan_type AS monthly_plan
        FROM public.profiles p
        JOIN public.unlimited_membership_periods u ON u.user_id = p.id AND u.ends_at > now()
        JOIN public.monthly_membership_periods m ON m.user_id = p.id AND m.ends_at > now()
       ORDER BY nombre
    ) t;

  RETURN jsonb_build_object(
    'flags_ilimitado_fantasma', v_flags_fantasma,
    'total_flags_fantasma', jsonb_array_length(v_flags_fantasma),
    'dobles_periodos_en_bd', v_dobles_periodos,
    'total_dobles_periodos', jsonb_array_length(v_dobles_periodos),
    'auditado_en', now()
  );
END;
$function$;

-- 2. admin_crear_o_obtener_usuario_temporal: exige staff activo y protege cuentas admin/staff
CREATE OR REPLACE FUNCTION public.admin_crear_o_obtener_usuario_temporal(
  p_nombre text,
  p_apellidos text DEFAULT ''::text,
  p_email text DEFAULT NULL::text,
  p_telefono text DEFAULT NULL::text
)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_is_admin boolean := false;
  v_user_id uuid;
  v_target_role text;
  v_clean_email text;
  v_clean_nombre text;
  v_clean_apellidos text;
  v_clean_telefono text;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING errcode = '42501';
  END IF;

  IF NOT public.es_staff_actual() THEN
    RAISE EXCEPTION 'unauthorized: active staff or admin role required' USING errcode = '42501';
  END IF;
  v_is_admin := public.es_admin_actual();

  v_clean_nombre := trim(coalesce(p_nombre, ''));
  IF v_clean_nombre = '' THEN
    RAISE EXCEPTION 'El nombre es obligatorio' USING errcode = '22023';
  END IF;

  v_clean_apellidos := trim(coalesce(p_apellidos, ''));
  v_clean_telefono := trim(coalesce(p_telefono, ''));
  v_clean_email := lower(trim(coalesce(p_email, '')));

  IF v_clean_email <> '' THEN
    SELECT id, lower(trim(coalesce(rol, '')))
      INTO v_user_id, v_target_role
      FROM public.profiles
     WHERE lower(trim(email)) = v_clean_email
     LIMIT 1;

    IF v_user_id IS NOT NULL THEN
      IF NOT v_is_admin AND v_target_role IN ('admin', 'profesor', 'trabajador', 'profesional') THEN
        RAISE EXCEPTION 'No autorizado sobre cuentas de personal o administración.' USING errcode = '42501';
      END IF;

      UPDATE public.profiles
         SET
           nombre = coalesce(nullif(nombre, ''), v_clean_nombre),
           apellidos = coalesce(nullif(apellidos, ''), v_clean_apellidos),
           telefono = coalesce(nullif(telefono, ''), v_clean_telefono)
       WHERE id = v_user_id;

      RETURN v_user_id;
    END IF;
  ELSE
    v_clean_email := 'paciente.' || substr(md5(random()::text || clock_timestamp()::text), 1, 10) || '@temporal.genyoga.studio';
  END IF;

  v_user_id := gen_random_uuid();

  INSERT INTO public.profiles (
    id,
    nombre,
    apellidos,
    email,
    telefono,
    rol,
    bonos,
    saldo_psicologia,
    saldo_nutricion,
    activo
  ) VALUES (
    v_user_id,
    v_clean_nombre,
    v_clean_apellidos,
    v_clean_email,
    v_clean_telefono,
    'cliente',
    0,
    0,
    0,
    true
  );

  RETURN v_user_id;
END;
$function$;

-- 3. puede_ver_reserva_consulta: exigir activo = true y sin eliminación pendiente
CREATE OR REPLACE FUNCTION public.puede_ver_reserva_consulta(p_user_id uuid, p_clase_id bigint)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_actor_email text;
  v_actor_deletion_pending boolean := false;
begin
  if v_actor_id is null then
    return false;
  end if;

  if v_actor_id = p_user_id then
    return true;
  end if;

  select lower(trim(coalesce(profile.rol, ''))),
         lower(nullif(trim(profile.email), '')),
         coalesce(profile.account_deletion_pending, false)
    into v_actor_role, v_actor_email, v_actor_deletion_pending
    from public.profiles as profile
   where profile.id = v_actor_id
     and coalesce(profile.activo, true) = true;

  if not found or v_actor_deletion_pending then
    return false;
  end if;

  if v_actor_role = 'admin' then
    return true;
  end if;

  if v_actor_role not in ('profesor', 'trabajador', 'profesional')
    or v_actor_email is null then
    return false;
  end if;

  return exists (
    select 1
      from public.clases as class
      join public.profesionales as professional
        on professional.id = class.profesor_id
     where class.id = p_clase_id
       and lower(nullif(trim(professional.email), '')) = v_actor_email
  );
end;
$function$;

-- 4. Estandarizar políticas RLS heredadas a es_admin_actual() / es_staff_actual()

-- app_interaction_events (telemetría/analítica: solo admin activo)
DROP POLICY IF EXISTS "interaction_select_staff_only" ON public.app_interaction_events;
CREATE POLICY "interaction_select_admin_only"
  ON public.app_interaction_events
  FOR SELECT
  TO authenticated
  USING (public.es_admin_actual());

-- app_telemetry_events (telemetría de errores: solo admin activo)
DROP POLICY IF EXISTS "telemetry_select_staff_only" ON public.app_telemetry_events;
CREATE POLICY "telemetry_select_admin_only"
  ON public.app_telemetry_events
  FOR SELECT
  TO authenticated
  USING (public.es_admin_actual());

-- credit_ledger (libro contable de créditos: propio usuario o admin activo)
DROP POLICY IF EXISTS "credit_ledger_select_own_or_staff" ON public.credit_ledger;
CREATE POLICY "credit_ledger_select_own_or_admin"
  ON public.credit_ledger
  FOR SELECT
  TO authenticated
  USING (((SELECT auth.uid()) = user_id) OR public.es_admin_actual());

-- consentimientos_rgpd (pruebas RGPD: propio usuario o admin activo)
DROP POLICY IF EXISTS "rgpd_consents_select_own_or_admin" ON public.consentimientos_rgpd;
CREATE POLICY "rgpd_consents_select_own_or_admin"
  ON public.consentimientos_rgpd
  FOR SELECT
  TO authenticated
  USING (((SELECT auth.uid()) = user_id) OR public.es_admin_actual());

-- ofertas_canjeadas (propio usuario o admin activo)
DROP POLICY IF EXISTS "Administradores pueden ver todas las ofertas canjeadas" ON public.ofertas_canjeadas;
CREATE POLICY "Administradores pueden ver todas las ofertas canjeadas"
  ON public.ofertas_canjeadas
  FOR ALL
  TO authenticated
  USING (public.es_admin_actual())
  WITH CHECK (public.es_admin_actual());

-- dashboard_markers (lectura staff activo, escritura solo admin activo)
DROP POLICY IF EXISTS "markers_select_staff" ON public.dashboard_markers;
DROP POLICY IF EXISTS "markers_insert_admin" ON public.dashboard_markers;
DROP POLICY IF EXISTS "markers_update_admin" ON public.dashboard_markers;
DROP POLICY IF EXISTS "markers_delete_admin" ON public.dashboard_markers;
CREATE POLICY "markers_select_staff"
  ON public.dashboard_markers
  FOR SELECT
  TO authenticated
  USING (public.es_staff_actual());
CREATE POLICY "markers_insert_admin"
  ON public.dashboard_markers
  FOR INSERT
  TO authenticated
  WITH CHECK (public.es_admin_actual());
CREATE POLICY "markers_update_admin"
  ON public.dashboard_markers
  FOR UPDATE
  TO authenticated
  USING (public.es_admin_actual())
  WITH CHECK (public.es_admin_actual());
CREATE POLICY "markers_delete_admin"
  ON public.dashboard_markers
  FOR DELETE
  TO authenticated
  USING (public.es_admin_actual());

-- bonos_clases_especiales (exigir staff activo)
DROP POLICY IF EXISTS "bonos_clases_especiales_admin_all" ON public.bonos_clases_especiales;
DROP POLICY IF EXISTS "bonos_clases_especiales_select" ON public.bonos_clases_especiales;
CREATE POLICY "bonos_clases_especiales_admin_all"
  ON public.bonos_clases_especiales
  FOR ALL
  TO authenticated
  USING (public.es_staff_actual())
  WITH CHECK (public.es_staff_actual());
CREATE POLICY "bonos_clases_especiales_select"
  ON public.bonos_clases_especiales
  FOR SELECT
  TO authenticated
  USING (((SELECT auth.uid()) = user_id) OR public.es_staff_actual());

-- creditos_reprogramacion (exigir staff activo)
DROP POLICY IF EXISTS "creditos_reprogramacion_staff_manage" ON public.creditos_reprogramacion;
DROP POLICY IF EXISTS "creditos_reprogramacion_select" ON public.creditos_reprogramacion;
CREATE POLICY "creditos_reprogramacion_staff_manage"
  ON public.creditos_reprogramacion
  FOR ALL
  TO authenticated
  USING (public.es_staff_actual())
  WITH CHECK (public.es_staff_actual());
CREATE POLICY "creditos_reprogramacion_select"
  ON public.creditos_reprogramacion
  FOR SELECT
  TO authenticated
  USING (((SELECT auth.uid()) = user_id) OR public.es_staff_actual());

-- monthly_membership_periods (exigir staff activo)
DROP POLICY IF EXISTS "monthly_membership_periods_staff_all" ON public.monthly_membership_periods;
CREATE POLICY "monthly_membership_periods_staff_all"
  ON public.monthly_membership_periods
  FOR ALL
  TO authenticated
  USING (public.es_staff_actual())
  WITH CHECK (public.es_staff_actual());

-- Tablas de configuración/catálogo con escritura admin (exigir admin activo)
DROP POLICY IF EXISTS "app_remote_config_admin_manage" ON public.app_remote_config;
CREATE POLICY "app_remote_config_admin_manage"
  ON public.app_remote_config
  FOR ALL
  TO authenticated
  USING (public.es_admin_actual())
  WITH CHECK (public.es_admin_actual());

DROP POLICY IF EXISTS "Solo admins modifican configuración" ON public.configuracion;
CREATE POLICY "Solo admins modifican configuración"
  ON public.configuracion
  FOR ALL
  TO authenticated
  USING (public.es_admin_actual())
  WITH CHECK (public.es_admin_actual());

DROP POLICY IF EXISTS "pol_profesores_all_admin" ON public.profesionales;
CREATE POLICY "pol_profesores_all_admin"
  ON public.profesionales
  FOR ALL
  TO authenticated
  USING (public.es_admin_actual())
  WITH CHECK (public.es_admin_actual());

DROP POLICY IF EXISTS "pol_tipos_clases_all_admin" ON public.tipos_servicios;
CREATE POLICY "pol_tipos_clases_all_admin"
  ON public.tipos_servicios
  FOR ALL
  TO authenticated
  USING (public.es_admin_actual())
  WITH CHECK (public.es_admin_actual());

DROP POLICY IF EXISTS "Admins pueden borrar reservas" ON public.reservas_yoga;
CREATE POLICY "Admins pueden borrar reservas"
  ON public.reservas_yoga
  FOR DELETE
  TO authenticated
  USING (public.es_admin_actual());

-- 5. Defensa en profundidad a nivel de privilegios de tabla
REVOKE SELECT ON TABLE
  public.app_interaction_events,
  public.app_telemetry_events,
  public.bonos_clases_especiales,
  public.consentimientos_rgpd,
  public.credit_ledger,
  public.creditos_reprogramacion,
  public.dashboard_markers,
  public.notificaciones_email_log,
  public.ofertas_canjeadas,
  public.push_notification_tokens,
  public.reservas_talleres
FROM anon;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.reservas_talleres FROM authenticated;

COMMIT;
