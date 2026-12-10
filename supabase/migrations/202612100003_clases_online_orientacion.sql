-- ============================================================================
-- Migración 202612100003: orientación del vídeo de las Clases Online
--
-- Los vídeos pueden grabarse en horizontal (16:9) o en vertical (9:16, p. ej.
-- un Short de YouTube). La app usa este campo para dar al reproductor la
-- proporción correcta. Por defecto horizontal para no cambiar las filas
-- existentes.
-- ============================================================================

alter table public.clases_online
  add column if not exists orientacion text not null default 'horizontal';

alter table public.clases_online
  drop constraint if exists clases_online_orientacion_chk;

alter table public.clases_online
  add constraint clases_online_orientacion_chk
  check (orientacion in ('horizontal', 'vertical'));

comment on column public.clases_online.orientacion is
  'Formato del video: horizontal (16:9) o vertical (9:16, Short). El reproductor de la app adapta la proporcion.';
