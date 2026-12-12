-- Migration: 202612120002_interaction_backfill.sql
-- Backfill histórico de app_interaction_events a partir de datos reales ya
-- existentes en la base de datos, para que el dashboard "Interacciones" tenga
-- una serie inicial verificada en lugar de empezar de cero.
--
-- Mapeo (todo trazable a tablas reales, context.source='backfill'):
--   app_telemetry_events.cold_start      -> page_view  (1 pt)  apertura real de la app
--   profiles.created_at                  -> cta_click  (3 pts) alta de usuario (registro)
--   reservas_* confirmadas                -> cta_click  (3 pts) reserva de clase/consulta
--   stripe_purchases.created_at          -> cta_click  (3 pts) compra real
--
-- Idempotente: borra antes las filas backfill previas y vuelve a insertarlas.
-- No inventa datos: cada fila corresponde a un registro real de la BD.

DELETE FROM public.app_interaction_events
WHERE context->>'source' = 'backfill';

-- 1) Aperturas de app registradas por telemetría (cold_start)
INSERT INTO public.app_interaction_events
  (event_type, page, element, platform, app_version, session_anon_id, context, points, created_at)
SELECT
  'page_view',
  left(coalesce(nullif(t.screen, ''), 'app'), 80),
  NULL,
  CASE WHEN t.platform IN ('android','ios','web') THEN t.platform ELSE 'web' END,
  left(coalesce(t.app_version, ''), 24),
  left(coalesce(t.session_anon_id, ''), 64),
  jsonb_build_object('source', 'backfill', 'origin', 'cold_start'),
  1,
  t.created_at
FROM public.app_telemetry_events t
WHERE t.event_type = 'cold_start';

-- 2) Altas de usuario (perfiles creados)
INSERT INTO public.app_interaction_events
  (event_type, page, element, platform, app_version, session_anon_id, context, points, created_at)
SELECT
  'cta_click',
  'registro',
  'alta_usuario',
  'web',
  NULL,
  NULL,
  jsonb_build_object('source', 'backfill', 'origin', 'registro'),
  3,
  p.created_at
FROM public.profiles p
WHERE p.created_at IS NOT NULL;

-- 3) Reservas confirmadas de clases de yoga
INSERT INTO public.app_interaction_events
  (event_type, page, element, platform, app_version, session_anon_id, context, points, created_at)
SELECT
  'cta_click',
  'clases',
  'reserva_clase',
  'web',
  NULL,
  NULL,
  jsonb_build_object('source', 'backfill', 'origin', 'reserva_yoga'),
  3,
  r.created_at
FROM public.reservas_yoga r
WHERE r.estado = 'confirmada' AND r.created_at IS NOT NULL;

-- 4) Reservas confirmadas de consultas (psicología y nutrición)
INSERT INTO public.app_interaction_events
  (event_type, page, element, platform, app_version, session_anon_id, context, points, created_at)
SELECT
  'cta_click',
  'consultas',
  'reserva_consulta',
  'web',
  NULL,
  NULL,
  jsonb_build_object('source', 'backfill', 'origin', CASE WHEN t.tabla = 'reservas_psicologia' THEN 'reserva_psicologia' ELSE 'reserva_nutricion' END),
  3,
  t.created_at
FROM (
  SELECT 'reservas_psicologia' AS tabla, created_at FROM public.reservas_psicologia WHERE estado = 'confirmada' AND created_at IS NOT NULL
  UNION ALL
  SELECT 'reservas_nutricion' AS tabla, created_at FROM public.reservas_nutricion WHERE estado = 'confirmada' AND created_at IS NOT NULL
) t;

-- 5) Compras Stripe (conversión real)
INSERT INTO public.app_interaction_events
  (event_type, page, element, platform, app_version, session_anon_id, context, points, created_at)
SELECT
  'cta_click',
  'tarifas',
  'compra',
  'web',
  NULL,
  NULL,
  jsonb_build_object('source', 'backfill', 'origin', 'compra'),
  3,
  s.created_at
FROM public.stripe_purchases s
WHERE s.created_at IS NOT NULL;
