-- Migración 202612190004: Sistema completo de Consentimientos y Protección de Datos (RGPD / LOPDGDD)
-- 1. Tabla versionada de documentos legales (consentimientos_rgpd_documentos) para actualizar el texto sin tocar frontend.
-- 2. Tabla de auditoría inmutable de consentimientos firmados (consentimientos_rgpd) con soporte digital (web/iOS/Android) y papel en estudio.
-- 3. Columnas resumen en profiles para consulta rápida en perfil de alumno y panel admin.
-- 4. RPCs SECURITY DEFINER para consultar estado, firmar digitalmente y registrar/revocar firma en papel (admin).

CREATE TABLE IF NOT EXISTS public.consentimientos_rgpd_documentos (
  version text PRIMARY KEY,
  titulo text NOT NULL,
  contenido_html text NOT NULL,
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.consentimientos_rgpd (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  version text NOT NULL REFERENCES public.consentimientos_rgpd_documentos(version),
  canal text NOT NULL CHECK (canal IN ('web', 'app_ios', 'app_android', 'papel_estudio')),
  aceptado boolean NOT NULL DEFAULT true,
  acepta_comunicaciones boolean NOT NULL DEFAULT false,
  nombre_firmante text,
  texto_snapshot text,
  user_agent text,
  registrado_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  notas_admin text,
  firmado_at timestamptz NOT NULL DEFAULT now(),
  revocado_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_consentimientos_rgpd_user_version
  ON public.consentimientos_rgpd (user_id, version, firmado_at DESC);

CREATE INDEX IF NOT EXISTS idx_consentimientos_rgpd_user_activo
  ON public.consentimientos_rgpd (user_id)
  WHERE aceptado IS true AND revocado_at IS NULL;

-- Columnas resumen en profiles para acceso rápido en UI y panel admin
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS rgpd_consentimiento_version text,
  ADD COLUMN IF NOT EXISTS rgpd_consentimiento_fecha timestamptz,
  ADD COLUMN IF NOT EXISTS rgpd_consentimiento_canal text,
  ADD COLUMN IF NOT EXISTS rgpd_acepta_comunicaciones boolean NOT NULL DEFAULT false;

-- RLS
ALTER TABLE public.consentimientos_rgpd_documentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consentimientos_rgpd ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "rgpd_docs_select_all" ON public.consentimientos_rgpd_documentos;
CREATE POLICY "rgpd_docs_select_all"
  ON public.consentimientos_rgpd_documentos
  FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "rgpd_consents_select_own_or_admin" ON public.consentimientos_rgpd;
CREATE POLICY "rgpd_consents_select_own_or_admin"
  ON public.consentimientos_rgpd
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND lower(trim(coalesce(p.rol, ''))) = 'admin'
    )
  );

REVOKE INSERT, UPDATE, DELETE ON public.consentimientos_rgpd_documentos FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.consentimientos_rgpd FROM anon, authenticated;
GRANT SELECT ON public.consentimientos_rgpd_documentos TO anon, authenticated;
GRANT SELECT ON public.consentimientos_rgpd TO authenticated;
GRANT ALL ON public.consentimientos_rgpd_documentos TO service_role;
GRANT ALL ON public.consentimientos_rgpd TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.consentimientos_rgpd_id_seq TO service_role;

-- Insertar documento v1.0 inicial (borrador estructurado listo para sustituir por el modelo definitivo)
INSERT INTO public.consentimientos_rgpd_documentos (version, titulo, contenido_html, activo)
VALUES (
  'v1.0',
  'Consentimiento de Protección de Datos Personales (RGPD / LOPDGDD)',
  E'[MODELO BASE v1.0 - PENDIENTE DE TEXTO DEFINITIVO DEL ESTUDIO]\n\nResponsable del tratamiento: GEN Yoga Studio.\n\nFinalidad: Gestión de tu alta como alumno/a, reservas de clases y consultas, control de bonos y membresías, facturación y comunicaciones operativas necesarias para la prestación del servicio.\n\nLegitimación: Ejecución de la relación contractual y tu consentimiento expreso conforme al Reglamento (UE) 2016/679 (RGPD) y la Ley Orgánica 3/2018 (LOPDGDD).\n\nConservación y destinatarios: Los datos se conservarán mientras se mantenga la relación activa y durante los plazos legalmente exigidos. No se cederán a terceros salvo obligación legal o proveedores tecnológicos necesarios para el servicio.\n\nDerechos: Puedes ejercer tus derechos de acceso, rectificación, supresión, oposición, limitación y portabilidad en cualquier momento solicitándolo al estudio.',
  true
)
ON CONFLICT (version) DO NOTHING;

-- RPC 1: Consultar estado de consentimiento del usuario autenticado
CREATE OR REPLACE FUNCTION public.obtener_estado_consentimiento_rgpd()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  WITH active_doc AS (
    SELECT version, titulo, contenido_html, updated_at
    FROM public.consentimientos_rgpd_documentos
    WHERE activo IS true
    ORDER BY created_at DESC
    LIMIT 1
  ),
  my_consent AS (
    SELECT c.id, c.version, c.canal, c.acepta_comunicaciones, c.nombre_firmante, c.firmado_at
    FROM public.consentimientos_rgpd c
    JOIN active_doc d ON d.version = c.version
    WHERE c.user_id = auth.uid()
      AND c.aceptado IS true
      AND c.revocado_at IS NULL
    ORDER BY c.firmado_at DESC
    LIMIT 1
  ),
  me AS (
    SELECT
      id,
      coalesce(nullif(trim(concat_ws(' ', nombre, apellidos)), ''), email, '') AS nombre_completo,
      lower(trim(coalesce(rol, 'cliente'))) AS rol
    FROM public.profiles
    WHERE id = auth.uid()
  )
  SELECT jsonb_build_object(
    'version_activa', d.version,
    'titulo', d.titulo,
    'contenido_html', d.contenido_html,
    'firmado', (mc.id IS NOT NULL),
    'canal', mc.canal,
    'firmado_at', mc.firmado_at,
    'acepta_comunicaciones', coalesce(mc.acepta_comunicaciones, false),
    'nombre_firmante', coalesce(mc.nombre_firmante, me.nombre_completo, ''),
    'requiere_firma', (mc.id IS NULL AND coalesce(me.rol, 'cliente') NOT IN ('admin', 'profesor', 'psicologia', 'nutricion', 'staff'))
  )
  FROM active_doc d
  LEFT JOIN my_consent mc ON true
  LEFT JOIN me ON true;
$function$;

REVOKE ALL ON FUNCTION public.obtener_estado_consentimiento_rgpd() FROM public;
GRANT EXECUTE ON FUNCTION public.obtener_estado_consentimiento_rgpd() TO authenticated, service_role;

-- RPC 2: Registrar consentimiento digital del usuario autenticado
CREATE OR REPLACE FUNCTION public.registrar_consentimiento_rgpd(
  p_version text DEFAULT NULL,
  p_canal text DEFAULT 'web',
  p_nombre_firmante text DEFAULT NULL,
  p_acepta_comunicaciones boolean DEFAULT false,
  p_user_agent text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_doc record;
  v_canal text;
  v_nombre text;
  v_now timestamptz := now();
  v_id bigint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para firmar el consentimiento RGPD';
  END IF;

  SELECT version, titulo, contenido_html
    INTO v_doc
    FROM public.consentimientos_rgpd_documentos
   WHERE (p_version IS NOT NULL AND version = p_version)
      OR (p_version IS NULL AND activo IS true)
   ORDER BY created_at DESC
   LIMIT 1;

  IF v_doc.version IS NULL THEN
    RAISE EXCEPTION 'No hay un documento RGPD activo disponible';
  END IF;

  v_canal := lower(trim(coalesce(p_canal, 'web')));
  IF v_canal NOT IN ('web', 'app_ios', 'app_android') THEN
    v_canal := 'web';
  END IF;

  v_nombre := nullif(trim(coalesce(p_nombre_firmante, '')), '');
  IF v_nombre IS NULL THEN
    SELECT nullif(trim(concat_ws(' ', nombre, apellidos)), '') INTO v_nombre
      FROM public.profiles WHERE id = v_uid;
  END IF;

  INSERT INTO public.consentimientos_rgpd (
    user_id, version, canal, aceptado, acepta_comunicaciones,
    nombre_firmante, texto_snapshot, user_agent, firmado_at
  ) VALUES (
    v_uid, v_doc.version, v_canal, true, coalesce(p_acepta_comunicaciones, false),
    v_nombre, v_doc.contenido_html, left(coalesce(p_user_agent, ''), 500), v_now
  )
  RETURNING id INTO v_id;

  UPDATE public.profiles
     SET rgpd_consentimiento_version = v_doc.version,
         rgpd_consentimiento_fecha = v_now,
         rgpd_consentimiento_canal = v_canal,
         rgpd_acepta_comunicaciones = coalesce(p_acepta_comunicaciones, false)
   WHERE id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_id,
    'version', v_doc.version,
    'canal', v_canal,
    'firmado_at', v_now,
    'acepta_comunicaciones', coalesce(p_acepta_comunicaciones, false)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.registrar_consentimiento_rgpd(text, text, text, boolean, text) FROM public;
GRANT EXECUTE ON FUNCTION public.registrar_consentimiento_rgpd(text, text, text, boolean, text) TO authenticated, service_role;

-- RPC 3: Admin registra o revoca consentimiento firmado en papel en el estudio
CREATE OR REPLACE FUNCTION public.admin_registrar_consentimiento_papel(
  p_user_id uuid,
  p_firmado boolean DEFAULT true,
  p_notas text DEFAULT NULL,
  p_acepta_comunicaciones boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_admin_uid uuid := auth.uid();
  v_is_admin boolean := false;
  v_doc record;
  v_nombre text;
  v_now timestamptz := now();
BEGIN
  IF auth.role() = 'service_role' THEN
    v_is_admin := true;
  ELSIF v_admin_uid IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = v_admin_uid AND lower(trim(coalesce(rol, ''))) = 'admin'
    ) INTO v_is_admin;
  END IF;

  IF NOT v_is_admin THEN
    RAISE EXCEPTION 'Solo administradores pueden registrar consentimientos en papel';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id es obligatorio';
  END IF;

  SELECT version, contenido_html
    INTO v_doc
    FROM public.consentimientos_rgpd_documentos
   WHERE activo IS true
   ORDER BY created_at DESC
   LIMIT 1;

  IF v_doc.version IS NULL THEN
    RAISE EXCEPTION 'No hay documento RGPD activo';
  END IF;

  IF p_firmado IS true THEN
    SELECT nullif(trim(concat_ws(' ', nombre, apellidos)), '') INTO v_nombre
      FROM public.profiles WHERE id = p_user_id;

    INSERT INTO public.consentimientos_rgpd (
      user_id, version, canal, aceptado, acepta_comunicaciones,
      nombre_firmante, texto_snapshot, registrado_por, notas_admin, firmado_at
    ) VALUES (
      p_user_id, v_doc.version, 'papel_estudio', true, coalesce(p_acepta_comunicaciones, false),
      v_nombre, v_doc.contenido_html, v_admin_uid,
      coalesce(nullif(trim(coalesce(p_notas, '')), ''), 'Firmado en papel en el estudio'),
      v_now
    );

    UPDATE public.profiles
       SET rgpd_consentimiento_version = v_doc.version,
           rgpd_consentimiento_fecha = v_now,
           rgpd_consentimiento_canal = 'papel_estudio',
           rgpd_acepta_comunicaciones = coalesce(p_acepta_comunicaciones, false)
     WHERE id = p_user_id;

    RETURN jsonb_build_object(
      'ok', true,
      'firmado', true,
      'version', v_doc.version,
      'canal', 'papel_estudio',
      'firmado_at', v_now
    );
  ELSE
    UPDATE public.consentimientos_rgpd
       SET revocado_at = v_now
     WHERE user_id = p_user_id
       AND revocado_at IS NULL;

    UPDATE public.profiles
       SET rgpd_consentimiento_version = NULL,
           rgpd_consentimiento_fecha = NULL,
           rgpd_consentimiento_canal = NULL,
           rgpd_acepta_comunicaciones = false
     WHERE id = p_user_id;

    RETURN jsonb_build_object(
      'ok', true,
      'firmado', false,
      'revocado_at', v_now
    );
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_registrar_consentimiento_papel(uuid, boolean, text, boolean) FROM public;
GRANT EXECUTE ON FUNCTION public.admin_registrar_consentimiento_papel(uuid, boolean, text, boolean) TO authenticated, service_role;
