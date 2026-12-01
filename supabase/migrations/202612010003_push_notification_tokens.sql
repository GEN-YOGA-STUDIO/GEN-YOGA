-- Migration: 202612010003_push_notification_tokens.sql
-- Registro seguro de tokens push (APNs / FCM) por dispositivo y vinculación estricta a la sesión activa.
-- Garantiza que:
--   1) Al iniciar sesión se asocia el token del dispositivo exclusivamente a auth.uid()
--      (reasignándolo si el dispositivo físico pertenecía a otra cuenta).
--   2) Al cerrar sesión o eliminar cuenta el token se desvincula para no recibir avisos ajenos.

CREATE TABLE IF NOT EXISTS public.push_notification_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
  provider text NOT NULL DEFAULT 'fcm' CHECK (provider IN ('fcm', 'apns')),
  token text NOT NULL CHECK (length(trim(token)) BETWEEN 16 AND 512),
  device_id text,
  app_version text,
  reminders_enabled boolean NOT NULL DEFAULT true,
  studio_updates_enabled boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_push_notification_tokens_platform_token UNIQUE (platform, token)
);

CREATE INDEX IF NOT EXISTS idx_push_notification_tokens_user_active
  ON public.push_notification_tokens (user_id, is_active)
  WHERE is_active = true;

ALTER TABLE public.push_notification_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "push_tokens_select_own" ON public.push_notification_tokens;
CREATE POLICY "push_tokens_select_own"
  ON public.push_notification_tokens
  FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "push_tokens_delete_own" ON public.push_notification_tokens;
CREATE POLICY "push_tokens_delete_own"
  ON public.push_notification_tokens
  FOR DELETE
  USING (auth.uid() = user_id);

REVOKE INSERT, UPDATE ON public.push_notification_tokens FROM anon, authenticated;
GRANT SELECT, DELETE ON public.push_notification_tokens TO authenticated;
GRANT ALL ON public.push_notification_tokens TO service_role;

CREATE OR REPLACE FUNCTION public.register_push_token(
  p_token text,
  p_platform text,
  p_provider text DEFAULT NULL,
  p_device_id text DEFAULT NULL,
  p_app_version text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_token text := trim(coalesce(p_token, ''));
  v_platform text := lower(trim(coalesce(p_platform, '')));
  v_provider text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Autenticación requerida para registrar notificaciones.';
  END IF;

  IF length(v_token) < 16 OR length(v_token) > 512 THEN
    RAISE EXCEPTION 'Token push no válido.';
  END IF;

  IF v_platform NOT IN ('ios', 'android', 'web') THEN
    RAISE EXCEPTION 'Plataforma no soportada: %', v_platform;
  END IF;

  v_provider := lower(trim(coalesce(p_provider, CASE WHEN v_platform = 'ios' THEN 'apns' ELSE 'fcm' END)));
  IF v_provider NOT IN ('fcm', 'apns') THEN
    v_provider := CASE WHEN v_platform = 'ios' THEN 'apns' ELSE 'fcm' END;
  END IF;

  INSERT INTO public.push_notification_tokens (
    user_id,
    platform,
    provider,
    token,
    device_id,
    app_version,
    is_active,
    last_seen_at,
    updated_at
  )
  VALUES (
    v_user_id,
    v_platform,
    v_provider,
    v_token,
    NULLIF(trim(coalesce(p_device_id, '')), ''),
    NULLIF(trim(coalesce(p_app_version, '')), ''),
    true,
    now(),
    now()
  )
  ON CONFLICT (platform, token) DO UPDATE
  SET
    user_id = EXCLUDED.user_id,
    provider = EXCLUDED.provider,
    device_id = COALESCE(EXCLUDED.device_id, public.push_notification_tokens.device_id),
    app_version = COALESCE(EXCLUDED.app_version, public.push_notification_tokens.app_version),
    is_active = true,
    last_seen_at = now(),
    updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.register_push_token(text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_push_token(text, text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.unregister_push_token(
  p_token text DEFAULT NULL,
  p_device_id text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_token text := NULLIF(trim(coalesce(p_token, '')), '');
  v_device_id text := NULLIF(trim(coalesce(p_device_id, '')), '');
BEGIN
  IF v_user_id IS NULL THEN
    RETURN;
  END IF;

  IF v_token IS NOT NULL THEN
    DELETE FROM public.push_notification_tokens
    WHERE user_id = v_user_id AND token = v_token;
  ELSIF v_device_id IS NOT NULL THEN
    DELETE FROM public.push_notification_tokens
    WHERE user_id = v_user_id AND device_id = v_device_id;
  ELSE
    DELETE FROM public.push_notification_tokens
    WHERE user_id = v_user_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.unregister_push_token(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.unregister_push_token(text, text) TO authenticated;
