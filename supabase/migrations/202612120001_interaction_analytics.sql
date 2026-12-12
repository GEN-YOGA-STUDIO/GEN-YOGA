-- Migration: 202612120001_interaction_analytics.sql
-- Analítica de interacciones de usuario (página vista, clicks, CTA, descargas de app)
-- para el apartado "Interacciones" del dashboard de administración.
--
-- Privacidad estricta (misma filosofía que app_telemetry_events):
--   * No almacena user_id, email, teléfono ni datos personales.
--   * session_anon_id es un id aleatorio por pestaña/sesión (no persistent device id).
--   * Sanitización PII en servidor reutilizando sanitize_telemetry_text().
--   * Lectura solo para staff autorizado (admin/trabajador/profesor/profesional) vía RLS.
--   * Ingestión solo vía RPC SECURITY DEFINER report_app_interaction() (anon + authenticated).
--
-- PESOS OFICIALES (fórmula del "Interaction Score", verificable en v_interaction_daily):
--   page_view     = 1 punto   (carga de página / apertura de pantalla)
--   click         = 1 punto   (cualquier click en elemento interactivo)
--   share         = 2 puntos  (compartir contenido)
--   cta_click     = 3 puntos  (click en CTA de conversión: reservar, comprar, registro...)
--   app_download  = 10 puntos (click en enlace a tienda de apps / descarga)
--   interaction_score del día = SUM(points) de todos los eventos de ese día (Europe/Madrid).

CREATE TABLE IF NOT EXISTS public.app_interaction_events (
  id bigserial PRIMARY KEY,
  event_type text NOT NULL CHECK (
    event_type IN ('page_view', 'click', 'cta_click', 'share', 'app_download')
  ),
  page text,
  element text,
  platform text NOT NULL DEFAULT 'web' CHECK (platform IN ('android', 'ios', 'web')),
  app_version text,
  session_anon_id text,
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  points smallint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_app_interaction_created_at
  ON public.app_interaction_events (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_app_interaction_type_created
  ON public.app_interaction_events (event_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_app_interaction_session
  ON public.app_interaction_events (session_anon_id);

ALTER TABLE public.app_interaction_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "interaction_select_staff_only" ON public.app_interaction_events;
CREATE POLICY "interaction_select_staff_only"
  ON public.app_interaction_events
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND lower(trim(coalesce(p.rol, ''))) IN ('admin', 'trabajador', 'profesor', 'profesional')
    )
  );

REVOKE INSERT, UPDATE, DELETE ON public.app_interaction_events FROM anon, authenticated;
GRANT SELECT ON public.app_interaction_events TO authenticated;
GRANT ALL ON public.app_interaction_events TO service_role;

-- RPC de ingesta: punto único de entrada, sanitiza y asigna puntos.
CREATE OR REPLACE FUNCTION public.report_app_interaction(
  p_event_type text,
  p_page text DEFAULT NULL,
  p_element text DEFAULT NULL,
  p_platform text DEFAULT 'web',
  p_app_version text DEFAULT NULL,
  p_context jsonb DEFAULT '{}'::jsonb,
  p_session_anon_id text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_type text := lower(trim(coalesce(p_event_type, '')));
  v_plat text := lower(trim(coalesce(p_platform, 'web')));
  v_points smallint;
  v_ctx jsonb := '{}'::jsonb;
  v_key text;
  v_val text;
BEGIN
  -- Peso oficial de la fórmula (ver cabecera de la migración).
  v_points := CASE v_type
    WHEN 'page_view' THEN 1
    WHEN 'click' THEN 1
    WHEN 'share' THEN 2
    WHEN 'cta_click' THEN 3
    WHEN 'app_download' THEN 10
    ELSE NULL
  END;
  IF v_points IS NULL THEN
    RETURN;
  END IF;

  IF v_plat NOT IN ('android', 'ios', 'web') THEN
    v_plat := 'web';
  END IF;

  -- Contexto: solo metadatos no sensibles permitidos.
  IF jsonb_typeof(p_context) = 'object' THEN
    FOR v_key IN SELECT unnest(ARRAY['source', 'lang', 'online', 'is_native', 'os_version']) LOOP
      IF p_context ? v_key THEN
        v_val := public.sanitize_telemetry_text(p_context ->> v_key, 60);
        IF v_val IS NOT NULL THEN
          v_ctx := v_ctx || jsonb_build_object(v_key, v_val);
        END IF;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.app_interaction_events (
    event_type, page, element, platform, app_version,
    session_anon_id, context, points
  )
  VALUES (
    v_type,
    public.sanitize_telemetry_text(p_page, 80),
    public.sanitize_telemetry_text(p_element, 120),
    v_plat,
    public.sanitize_telemetry_text(p_app_version, 24),
    public.sanitize_telemetry_text(p_session_anon_id, 64),
    v_ctx,
    v_points
  );
END;
$$;

REVOKE ALL ON FUNCTION public.report_app_interaction(text, text, text, text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.report_app_interaction(text, text, text, text, text, jsonb, text) TO anon, authenticated;

-- ============================================================
-- Marcadores manuales del dashboard ("a partir del día X cambió la tendencia")
-- ============================================================
CREATE TABLE IF NOT EXISTS public.dashboard_markers (
  id bigserial PRIMARY KEY,
  event_date date NOT NULL,
  title text NOT NULL,
  description text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dashboard_markers_date
  ON public.dashboard_markers (event_date DESC);

ALTER TABLE public.dashboard_markers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "markers_select_staff" ON public.dashboard_markers;
CREATE POLICY "markers_select_staff"
  ON public.dashboard_markers
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND lower(trim(coalesce(p.rol, ''))) IN ('admin', 'trabajador', 'profesor', 'profesional')
    )
  );

DROP POLICY IF EXISTS "markers_insert_admin" ON public.dashboard_markers;
CREATE POLICY "markers_insert_admin"
  ON public.dashboard_markers
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND lower(trim(coalesce(p.rol, ''))) = 'admin'
    )
  );

DROP POLICY IF EXISTS "markers_update_admin" ON public.dashboard_markers;
CREATE POLICY "markers_update_admin"
  ON public.dashboard_markers
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND lower(trim(coalesce(p.rol, ''))) = 'admin'
    )
  );

DROP POLICY IF EXISTS "markers_delete_admin" ON public.dashboard_markers;
CREATE POLICY "markers_delete_admin"
  ON public.dashboard_markers
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND lower(trim(coalesce(p.rol, ''))) = 'admin'
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.dashboard_markers TO authenticated;
GRANT ALL ON public.dashboard_markers TO service_role;

-- ============================================================
-- Vista de verificación: agregación diaria oficial (Europe/Madrid)
-- interaction_score = suma de points = la fórmula documentada arriba.
-- security_invoker: hereda el RLS de app_interaction_events (solo staff).
-- ============================================================
CREATE OR REPLACE VIEW public.v_interaction_daily
WITH (security_invoker = true) AS
WITH events AS (
  SELECT
    ((created_at AT TIME ZONE 'Europe/Madrid')::date) AS day,
    event_type,
    points,
    session_anon_id,
    created_at,
    platform,
    element
  FROM public.app_interaction_events
),
first_seen AS (
  SELECT session_anon_id, MIN(created_at) AS first_created_at
  FROM public.app_interaction_events
  WHERE session_anon_id IS NOT NULL AND session_anon_id <> ''
  GROUP BY session_anon_id
)
SELECT
  e.day,
  COUNT(*) FILTER (WHERE e.event_type = 'page_view')    AS page_views,
  COUNT(*) FILTER (WHERE e.event_type = 'click')        AS clicks,
  COUNT(*) FILTER (WHERE e.event_type = 'cta_click')    AS cta_clicks,
  COUNT(*) FILTER (WHERE e.event_type = 'share')        AS shares,
  COUNT(*) FILTER (WHERE e.event_type = 'app_download') AS app_downloads,
  COUNT(*) FILTER (WHERE e.event_type = 'click'
                     AND e.element IS NOT NULL)         AS labelled_clicks,
  COUNT(DISTINCT e.session_anon_id)                     AS unique_sessions,
  COUNT(DISTINCT e.session_anon_id) FILTER (
    WHERE f.first_created_at IS NOT NULL
      AND ((f.first_created_at AT TIME ZONE 'Europe/Madrid')::date) = e.day
  )                                                     AS new_devices,
  COALESCE(SUM(e.points), 0)::int                        AS interaction_score
FROM events e
LEFT JOIN first_seen f ON f.session_anon_id = e.session_anon_id
GROUP BY e.day
ORDER BY e.day DESC;

GRANT SELECT ON public.v_interaction_daily TO authenticated;
