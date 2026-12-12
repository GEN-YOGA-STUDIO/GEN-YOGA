-- Migration: 202612120005_interaction_engagement.sql
-- Nuevas señales de engagement real en app_interaction_events:
--   scroll_depth : el usuario alcanzó un hito de scroll (25/50/75/100%)
--                  en una página. 1 punto por hito (máx. ~4 por página/sesión).
--   engagement   : la página estuvo visible ≥30 segundos (una vez por
--                  página/sesión). 1 punto.
--
-- Ambos hitos son señales de PROFUNDIDAD de uso (web y app vía WebView), que
-- es lo que faltaba para medir uso real y no solo reservas/aperturas.
-- Pesos: 1 punto cada uno (eventos acotados por sesión, sin inflar el score).

ALTER TABLE public.app_interaction_events DROP CONSTRAINT IF EXISTS app_interaction_events_event_type_check;
ALTER TABLE public.app_interaction_events
  ADD CONSTRAINT app_interaction_events_event_type_check
  CHECK (event_type IN ('page_view', 'click', 'cta_click', 'share', 'app_download', 'scroll_depth', 'engagement'));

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
  -- Peso oficial de la fórmula v2 (+ engagement).
  v_points := CASE v_type
    WHEN 'page_view' THEN 1
    WHEN 'click' THEN 1
    WHEN 'share' THEN 3
    WHEN 'cta_click' THEN 4
    WHEN 'app_download' THEN 10
    WHEN 'scroll_depth' THEN 1
    WHEN 'engagement' THEN 1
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

-- Vista con las dos nuevas señales (score desde conteos, retroactivo).
-- DROP+CREATE porque CREATE OR REPLACE no permite insertar columnas nuevas
-- en medio del ORDER BY de salida.
DROP VIEW IF EXISTS public.v_daily_interactions;
CREATE VIEW public.v_daily_interactions
WITH (security_invoker = true) AS
WITH ev AS (
  SELECT
    (created_at AT TIME ZONE 'Europe/Madrid')::date AS day,
    event_type,
    session_anon_id
  FROM public.app_interaction_events
  WHERE coalesce(context->>'source', '') <> 'backfill'
),
ev_counts AS (
  SELECT
    day,
    COUNT(*) FILTER (WHERE event_type = 'page_view')    AS page_views,
    COUNT(*) FILTER (WHERE event_type = 'click')        AS clicks,
    COUNT(*) FILTER (WHERE event_type = 'cta_click')    AS cta_clicks,
    COUNT(*) FILTER (WHERE event_type = 'share')        AS shares,
    COUNT(*) FILTER (WHERE event_type = 'app_download') AS app_downloads,
    COUNT(*) FILTER (WHERE event_type = 'scroll_depth') AS scroll_depths,
    COUNT(*) FILTER (WHERE event_type = 'engagement')   AS engagements,
    COUNT(DISTINCT session_anon_id)                     AS unique_sessions
  FROM ev
  GROUP BY day
),
ev_day AS (
  SELECT
    day,
    page_views, clicks, cta_clicks, shares, app_downloads,
    scroll_depths, engagements, unique_sessions,
    (page_views * 1 + clicks * 1 + cta_clicks * 4 + shares * 3
      + app_downloads * 10 + scroll_depths * 1 + engagements * 1)::int AS events_score
  FROM ev_counts
),
tel AS (
  SELECT
    (created_at AT TIME ZONE 'Europe/Madrid')::date AS day,
    platform
  FROM public.app_telemetry_events
  WHERE event_type = 'cold_start'
),
tel_day AS (
  SELECT
    day,
    COUNT(*) FILTER (WHERE platform = 'ios')     AS app_opens_ios,
    COUNT(*) FILTER (WHERE platform = 'android') AS app_opens_android,
    COUNT(*) FILTER (WHERE platform = 'web')     AS app_opens_web,
    COUNT(*)                                   AS app_opens
  FROM tel
  GROUP BY day
),
reg_day AS (
  SELECT
    (created_at AT TIME ZONE 'Europe/Madrid')::date AS day,
    COUNT(*) AS registros
  FROM public.profiles
  WHERE created_at IS NOT NULL
  GROUP BY 1
),
res_day AS (
  SELECT day, COUNT(*) AS reservas
  FROM (
    SELECT (created_at AT TIME ZONE 'Europe/Madrid')::date AS day
    FROM public.reservas_yoga
    WHERE estado = 'confirmada' AND created_at IS NOT NULL
    UNION ALL
    SELECT (created_at AT TIME ZONE 'Europe/Madrid')::date
    FROM public.reservas_psicologia
    WHERE estado = 'confirmada' AND created_at IS NOT NULL
    UNION ALL
    SELECT (created_at AT TIME ZONE 'Europe/Madrid')::date
    FROM public.reservas_nutricion
    WHERE estado = 'confirmada' AND created_at IS NOT NULL
    UNION ALL
    SELECT (created_at AT TIME ZONE 'Europe/Madrid')::date
    FROM public.reservas_talleres
    WHERE estado = 'confirmada' AND created_at IS NOT NULL
  ) r
  GROUP BY day
),
pur_day AS (
  SELECT
    (created_at AT TIME ZONE 'Europe/Madrid')::date AS day,
    COUNT(*) AS compras
  FROM public.stripe_purchases
  WHERE created_at IS NOT NULL
  GROUP BY 1
),
all_days AS (
  SELECT day FROM ev_day
  UNION SELECT day FROM tel_day
  UNION SELECT day FROM reg_day
  UNION SELECT day FROM res_day
  UNION SELECT day FROM pur_day
)
SELECT
  d.day,
  COALESCE(e.page_views, 0)        AS page_views,
  COALESCE(e.clicks, 0)            AS clicks,
  COALESCE(e.cta_clicks, 0)        AS cta_clicks,
  COALESCE(e.shares, 0)            AS shares,
  COALESCE(e.app_downloads, 0)     AS app_downloads,
  COALESCE(e.scroll_depths, 0)     AS scroll_depths,
  COALESCE(e.engagements, 0)       AS engagements,
  COALESCE(e.unique_sessions, 0)   AS unique_sessions,
  COALESCE(t.app_opens_ios, 0)     AS app_opens_ios,
  COALESCE(t.app_opens_android, 0) AS app_opens_android,
  COALESCE(t.app_opens_web, 0)     AS app_opens_web,
  COALESCE(t.app_opens, 0)         AS app_opens,
  COALESCE(r.registros, 0)         AS registros,
  COALESCE(s.reservas, 0)          AS reservas,
  COALESCE(p.compras, 0)           AS compras,
  (COALESCE(e.events_score, 0)
    + COALESCE(t.app_opens, 0) * 1
    + COALESCE(r.registros, 0) * 6
    + COALESCE(s.reservas, 0) * 8
    + COALESCE(p.compras, 0) * 15)::int AS interaction_score
FROM all_days d
LEFT JOIN ev_day  e ON e.day = d.day
LEFT JOIN tel_day t ON t.day = d.day
LEFT JOIN reg_day r ON r.day = d.day
LEFT JOIN res_day s ON s.day = d.day
LEFT JOIN pur_day p ON p.day = d.day
ORDER BY d.day DESC;

GRANT SELECT ON public.v_daily_interactions TO authenticated;
