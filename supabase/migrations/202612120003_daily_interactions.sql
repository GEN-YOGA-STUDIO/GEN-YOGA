-- Migration: 202612120003_daily_interactions.sql
-- Vista oficial v_daily_interactions: agregación diaria REAL y trazable de
-- todas las señales de uso de GEN Yoga, para el apartado "Interacciones".
--
-- A diferencia de v_interaction_daily (solo eventos del tracker), esta vista
-- combina las señales reales que ya existían en la base de datos, de modo que
-- el histórico es verificable registro a registro:
--
--   SEÑAL                                   FUENTE                          PUNTOS
--   --------------------------------------  -----------------------------  ------
--   Visita web/app (page_view)              app_interaction_events          1
--   Click                                   app_interaction_events          1
--   Compartir (share)                       app_interaction_events          2
--   CTA web (click en reservar/comprar...)  app_interaction_events          3
--   Descarga app (enlace a tienda)          app_interaction_events          10
--   Apertura de app (cold_start)            app_telemetry_events            1
--   Usuario dado de alta                    profiles.created_at             5
--   Reserva confirmada (clase/consulta)     reservas_*.created_at           4
--   Compra (Stripe / consulta)              stripe_purchases.created_at     8
--
--   interaction_score del día = suma de todos los puntos de ese día.
--   Días agregados en Europe/Madrid.
--   security_invoker: hereda el RLS de cada tabla base (solo staff/admin).
--
-- Las filas de app_interaction_events con context.source='backfill' se ignoran
-- aquí (la historia se reconstruye desde las tablas reales, sin duplicar).

CREATE OR REPLACE VIEW public.v_daily_interactions
WITH (security_invoker = true) AS
WITH ev AS (
  SELECT
    (created_at AT TIME ZONE 'Europe/Madrid')::date AS day,
    event_type,
    points,
    platform,
    session_anon_id
  FROM public.app_interaction_events
  WHERE coalesce(context->>'source', '') <> 'backfill'
),
ev_day AS (
  SELECT
    day,
    COUNT(*) FILTER (WHERE event_type = 'page_view')    AS page_views,
    COUNT(*) FILTER (WHERE event_type = 'click')        AS clicks,
    COUNT(*) FILTER (WHERE event_type = 'cta_click')    AS cta_clicks,
    COUNT(*) FILTER (WHERE event_type = 'share')        AS shares,
    COUNT(*) FILTER (WHERE event_type = 'app_download') AS app_downloads,
    COUNT(DISTINCT session_anon_id)                     AS unique_sessions,
    COALESCE(SUM(points), 0)::int                       AS events_score
  FROM ev
  GROUP BY day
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
    + COALESCE(r.registros, 0) * 5
    + COALESCE(s.reservas, 0) * 4
    + COALESCE(p.compras, 0) * 8)::int AS interaction_score
FROM all_days d
LEFT JOIN ev_day  e ON e.day = d.day
LEFT JOIN tel_day t ON t.day = d.day
LEFT JOIN reg_day r ON r.day = d.day
LEFT JOIN res_day s ON s.day = d.day
LEFT JOIN pur_day p ON p.day = d.day
ORDER BY d.day DESC;

GRANT SELECT ON public.v_daily_interactions TO authenticated;
