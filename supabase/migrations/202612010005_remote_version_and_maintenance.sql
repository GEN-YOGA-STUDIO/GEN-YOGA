-- Migration: 202612010005_remote_version_and_maintenance.sql
-- Control remoto de versión mínima soportada, última versión disponible y modo mantenimiento
-- diferenciado por plataforma (android / ios / web).
-- Consulta ligera sin bloqueo: devuelve JSON compacto en una única lectura indexada por PK.

CREATE TABLE IF NOT EXISTS public.app_remote_config (
  platform text PRIMARY KEY CHECK (platform IN ('android', 'ios', 'web')),
  min_supported_version text NOT NULL DEFAULT '18.0',
  latest_version text NOT NULL DEFAULT '18.5',
  maintenance_mode boolean NOT NULL DEFAULT false,
  maintenance_message_es text NOT NULL DEFAULT 'Estamos realizando mejoras en GEN Yoga para ofrecerte un mejor servicio. Volveremos en unos minutos.',
  maintenance_message_en text NOT NULL DEFAULT 'We are performing scheduled maintenance on GEN Yoga to improve your experience. We will be back in a few minutes.',
  store_url text NOT NULL DEFAULT 'https://genyoga.studio',
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.app_remote_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "app_remote_config_select_public" ON public.app_remote_config;
CREATE POLICY "app_remote_config_select_public"
  ON public.app_remote_config
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "app_remote_config_admin_manage" ON public.app_remote_config;
CREATE POLICY "app_remote_config_admin_manage"
  ON public.app_remote_config
  FOR ALL
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND lower(trim(coalesce(p.rol, ''))) = 'admin'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND lower(trim(coalesce(p.rol, ''))) = 'admin'
    )
  );

GRANT SELECT ON public.app_remote_config TO anon, authenticated;
GRANT ALL ON public.app_remote_config TO service_role;

INSERT INTO public.app_remote_config (
  platform,
  min_supported_version,
  latest_version,
  maintenance_mode,
  maintenance_message_es,
  maintenance_message_en,
  store_url
)
VALUES
  (
    'android',
    '18.0',
    '18.5',
    false,
    'Estamos realizando mejoras en GEN Yoga para ofrecerte un mejor servicio. Volveremos en unos minutos.',
    'We are performing scheduled maintenance on GEN Yoga to improve your experience. We will be back in a few minutes.',
    'https://play.google.com/store/apps/details?id=gen.yoga.app'
  ),
  (
    'ios',
    '18.0',
    '18.5',
    false,
    'Estamos realizando mejoras en GEN Yoga para ofrecerte un mejor servicio. Volveremos en unos minutos.',
    'We are performing scheduled maintenance on GEN Yoga to improve your experience. We will be back in a few minutes.',
    'https://apps.apple.com/es/app/genyoga'
  ),
  (
    'web',
    '18.0',
    '18.5',
    false,
    'Estamos realizando mejoras en GEN Yoga para ofrecerte un mejor servicio. Volveremos en unos minutos.',
    'We are performing scheduled maintenance on GEN Yoga to improve your experience. We will be back in a few minutes.',
    'https://genyoga.studio'
  )
ON CONFLICT (platform) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_app_remote_config(
  p_platform text DEFAULT 'android'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_plat text := lower(trim(coalesce(p_platform, 'android')));
  v_row public.app_remote_config%ROWTYPE;
BEGIN
  IF v_plat NOT IN ('android', 'ios', 'web') THEN
    v_plat := 'android';
  END IF;

  SELECT *
  INTO v_row
  FROM public.app_remote_config
  WHERE platform = v_plat;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'platform', v_plat,
      'min_supported_version', '18.0',
      'latest_version', '18.5',
      'maintenance_mode', false,
      'maintenance_message', jsonb_build_object(
        'es', 'Estamos realizando mejoras en GEN Yoga. Volveremos en unos minutos.',
        'en', 'We are performing scheduled maintenance on GEN Yoga. We will be back in a few minutes.'
      ),
      'store_url', CASE
        WHEN v_plat = 'ios' THEN 'https://apps.apple.com/es/app/genyoga'
        WHEN v_plat = 'android' THEN 'https://play.google.com/store/apps/details?id=gen.yoga.app'
        ELSE 'https://genyoga.studio'
      END,
      'updated_at', now()
    );
  END IF;

  RETURN jsonb_build_object(
    'platform', v_row.platform,
    'min_supported_version', v_row.min_supported_version,
    'latest_version', v_row.latest_version,
    'maintenance_mode', coalesce(v_row.maintenance_mode, false),
    'maintenance_message', jsonb_build_object(
      'es', v_row.maintenance_message_es,
      'en', v_row.maintenance_message_en
    ),
    'store_url', v_row.store_url,
    'updated_at', v_row.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_app_remote_config(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_app_remote_config(text) TO anon, authenticated;
