-- Migración 202612010008: Blindaje de columnas PII en public.profesionales
--
-- Problema: el rol `anon` (internet pública) podía leer TODAS las columnas de
-- profesionales, incluyendo email, email_notificaciones, notificaciones_config
-- y notificaciones_email_activas mediante PostgREST.
--
-- Solución: revocar SELECT de tabla a anon y conceder SELECT solo a las
-- columnas estrictamente necesarias para el calendario/matchmaking público:
--   id, nombre, apellidos, especialidad, descripcion, foto_url, color,
--   color_bg, visible_publico
--
-- El rol `authenticated` conserva SELECT completo: el área privada/admin
-- (profile.html) necesita email y configuración de notificaciones de los
-- profesionales, y solo acceden usuarios con sesión.
--
-- RLS sigue aplicando encima: anon solo ve filas con visible_publico = true.

BEGIN;

REVOKE SELECT ON public.profesionales FROM anon;

GRANT SELECT (
    id,
    nombre,
    apellidos,
    especialidad,
    descripcion,
    foto_url,
    color,
    color_bg,
    visible_publico
) ON public.profesionales TO anon;

COMMIT;
