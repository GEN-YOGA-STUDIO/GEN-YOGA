-- ============================================================================
-- Migración 202612100001: Clases Online (clases grabadas para la app)
--
-- Yanira graba sus clases durante sus vacaciones y los clientes las ven en la
-- sección "Clases Online" de la app, dentro de la zona privada (con cuenta).
-- No hace falta tener bono activo: basta con una cuenta en la app.
--
--   · Alojamiento por ahora en YouTube "no listado" (youtube_id). La columna
--     `origen` permite más adelante migrar a Supabase Storage sin tocar la app.
--   · Ventana de disponibilidad por clase (disponible_desde / disponible_hasta):
--     fuera de esas fechas la clase no se publica (RLS la filtra).
--   · Escritura solo para staff/admin (es_staff_o_admin).
-- ============================================================================

create table if not exists public.clases_online (
  id uuid primary key default gen_random_uuid(),
  titulo text not null,
  descripcion text,
  origen text not null default 'youtube',
  youtube_id text,
  storage_path text,
  imagen_url text,
  profesor_nombre text,
  fecha_clase date,
  duracion_minutos integer,
  disponible_desde timestamptz not null default now(),
  disponible_hasta timestamptz,
  activo boolean not null default true,
  orden integer not null default 100,
  autor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint clases_online_origen_chk check (origen in ('youtube', 'storage')),
  constraint clases_online_titulo_chk check (char_length(trim(titulo)) > 0),
  constraint clases_online_youtube_chk
    check (origen <> 'youtube' or (youtube_id is not null and char_length(trim(youtube_id)) >= 8)),
  constraint clases_online_ventana_chk
    check (disponible_hasta is null or disponible_hasta > disponible_desde)
);

create index if not exists clases_online_public_idx
  on public.clases_online (activo, disponible_desde, disponible_hasta, orden asc, fecha_clase desc);

comment on table public.clases_online is
  'Clases grabadas publicadas en la seccion Clases Online de la app (zona privada con cuenta)';

-- updated_at automático
create or replace function public.clases_online_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists clases_online_touch on public.clases_online;
create trigger clases_online_touch
before update on public.clases_online
for each row execute function public.clases_online_touch_updated_at();

-- ── Permisos ────────────────────────────────────────────────────────────────
revoke all on table public.clases_online from public, anon;
grant select on table public.clases_online to authenticated;
grant insert, update, delete on table public.clases_online to authenticated;

alter table public.clases_online enable row level security;

-- Solo usuarios con cuenta, solo clases activas y dentro de su ventana.
-- (anon no lee nada: la seccion es de la zona privada de la app.)
-- La ventana se evalúa en el servidor, no depende del huso del cliente.
drop policy if exists "clases_online_select" on public.clases_online;
create policy "clases_online_select"
on public.clases_online
for select
to authenticated
using (
  activo = true
  and now() >= disponible_desde
  and (disponible_hasta is null or now() < disponible_hasta)
);

-- Escritura: solo staff/admin.
drop policy if exists "clases_online_write" on public.clases_online;
create policy "clases_online_write"
on public.clases_online
for all
to authenticated
using (public.es_staff_o_admin(auth.uid()))
with check (public.es_staff_o_admin(auth.uid()));