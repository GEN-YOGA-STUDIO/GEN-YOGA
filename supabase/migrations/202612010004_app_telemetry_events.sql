-- Migration: 202612010004_app_telemetry_events.sql
-- Sistema ligero y controlado de telemetría en producción para GEN Yoga (Android / iOS / Web).
-- Privacidad estricta por diseño:
--   * No almacena user_id, email, teléfono, contraseñas, tokens ni datos de tarjeta.
--   * Sanitiza en servidor emails, teléfonos, JWT/Bearer tokens, claves Stripe y campos sensibles.
--   * Solo lectura para staff autorizado (admin/trabajador/profesor/profesional) vía RLS.
--   * Ingestión controlada por RPC SECURITY DEFINER (funciona también en fallos pre-login/arranque).

CREATE TABLE IF NOT EXISTS public.app_telemetry_events (
  id bigserial PRIMARY KEY,
  event_type text NOT NULL CHECK (
    event_type IN (
      'js_error',
      'promise_rejection',
      'native_crash',
      'webview_crash',
      'long_task',
      'cold_start',
      'login_error',
      'schedule_load_error',
      'checkout_error',
      'booking_error',
      'cancel_error',
      'network_error'
    )
  ),
  severity text NOT NULL DEFAULT 'error' CHECK (severity IN ('info', 'warn', 'error', 'fatal')),
  platform text NOT NULL DEFAULT 'web' CHECK (platform IN ('android', 'ios', 'web')),
  app_version text,
  build_number integer,
  screen text,
  error_name text,
  error_message text,
  error_stack text,
  duration_ms integer,
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  session_anon_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_app_telemetry_created_at
  ON public.app_telemetry_events (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_app_telemetry_type_platform
  ON public.app_telemetry_events (event_type, platform, created_at DESC);

ALTER TABLE public.app_telemetry_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "telemetry_select_staff_only" ON public.app_telemetry_events;
CREATE POLICY "telemetry_select_staff_only"
  ON public.app_telemetry_events
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND lower(trim(coalesce(p.rol, ''))) IN ('admin', 'trabajador', 'profesor', 'profesional')
    )
  );

REVOKE INSERT, UPDATE, DELETE ON public.app_telemetry_events FROM anon, authenticated;
GRANT SELECT ON public.app_telemetry_events TO authenticated;
GRANT ALL ON public.app_telemetry_events TO service_role;

CREATE OR REPLACE FUNCTION public.sanitize_telemetry_text(p_text text, p_max_len integer DEFAULT 300)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_clean text := coalesce(p_text, '');
BEGIN
  IF v_clean = '' THEN
    RETURN NULL;
  END IF;
  -- 1) Emails
  v_clean := regexp_replace(v_clean, '[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}', '[redacted-email]', 'gi');
  -- 2) Bearer / JWT tokens (eyJ...)
  v_clean := regexp_replace(v_clean, 'Bearer\s+[A-Za-z0-9\-_\.]+', 'Bearer [redacted]', 'gi');
  v_clean := regexp_replace(v_clean, '\meyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+', '[redacted-jwt]', 'g');
  -- 3) Stripe keys / checkout secrets / webhook secrets
  v_clean := regexp_replace(v_clean, '\m(sk|pk|rk|whsec|cs)_(live|test)_[A-Za-z0-9]+', '[redacted-key]', 'g');
  -- 4) Tarjetas (secuencias de 13 a 19 dígitos con o sin espacios/guiones)
  v_clean := regexp_replace(v_clean, '\m(?:\d[ \-]?){13,19}\M', '[redacted-pan]', 'g');
  -- 5) Pares clave=valor con password/pwd/token/secret/cvv/cvc/apikey
  v_clean := regexp_replace(v_clean, '(password|pwd|pass|secret|token|apikey|cvv|cvc)\s*[:=]\s*[^\s,;\}&]+', '\1=[redacted]', 'gi');
  -- 6) Teléfonos móviles españoles / internacionales largos (>=9 dígitos)
  v_clean := regexp_replace(v_clean, '(?:\+?\d[\d \-]{7,13}\d)', '[redacted-phone]', 'g');

  v_clean := left(trim(v_clean), GREATEST(1, least(p_max_len, 1000)));
  RETURN NULLIF(v_clean, '');
END;
$$;

CREATE OR REPLACE FUNCTION public.report_app_telemetry(
  p_event_type text,
  p_severity text DEFAULT 'error',
  p_platform text DEFAULT 'web',
  p_app_version text DEFAULT NULL,
  p_build_number integer DEFAULT NULL,
  p_screen text DEFAULT NULL,
  p_error_name text DEFAULT NULL,
  p_error_message text DEFAULT NULL,
  p_error_stack text DEFAULT NULL,
  p_duration_ms integer DEFAULT NULL,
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
  v_sev text := lower(trim(coalesce(p_severity, 'error')));
  v_plat text := lower(trim(coalesce(p_platform, 'web')));
  v_ctx jsonb := '{}'::jsonb;
  v_key text;
  v_val text;
BEGIN
  IF v_type NOT IN (
    'js_error', 'promise_rejection', 'native_crash', 'webview_crash',
    'long_task', 'cold_start', 'login_error', 'schedule_load_error',
    'checkout_error', 'booking_error', 'cancel_error', 'network_error'
  ) THEN
    RETURN;
  END IF;

  IF v_sev NOT IN ('info', 'warn', 'error', 'fatal') THEN
    v_sev := 'error';
  END IF;

  IF v_plat NOT IN ('android', 'ios', 'web') THEN
    v_plat := 'web';
  END IF;

  -- Lista blanca de metadatos no sensibles en context
  IF jsonb_typeof(p_context) = 'object' THEN
    FOR v_key IN SELECT unnest(ARRAY['action', 'code', 'http_status', 'tab', 'online', 'is_native', 'os_version', 'source']) LOOP
      IF p_context ? v_key THEN
        v_val := public.sanitize_telemetry_text(p_context ->> v_key, 120);
        IF v_val IS NOT NULL THEN
          v_ctx := v_ctx || jsonb_build_object(v_key, v_val);
        END IF;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.app_telemetry_events (
    event_type,
    severity,
    platform,
    app_version,
    build_number,
    screen,
    error_name,
    error_message,
    error_stack,
    duration_ms,
    context,
    session_anon_id
  )
  VALUES (
    v_type,
    v_sev,
    v_plat,
    public.sanitize_telemetry_text(p_app_version, 24),
    CASE WHEN p_build_number BETWEEN 1 AND 9999999 THEN p_build_number ELSE NULL END,
    public.sanitize_telemetry_text(p_screen, 48),
    public.sanitize_telemetry_text(p_error_name, 80),
    public.sanitize_telemetry_text(p_error_message, 300),
    public.sanitize_telemetry_text(p_error_stack, 900),
    CASE WHEN p_duration_ms BETWEEN 0 AND 300000 THEN p_duration_ms ELSE NULL END,
    v_ctx,
    public.sanitize_telemetry_text(p_session_anon_id, 64)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.report_app_telemetry(text, text, text, text, integer, text, text, text, text, integer, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.report_app_telemetry(text, text, text, text, integer, text, text, text, text, integer, jsonb, text) TO anon, authenticated;
