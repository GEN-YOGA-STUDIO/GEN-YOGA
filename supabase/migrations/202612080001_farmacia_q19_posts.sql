-- ============================================================================
-- Migración 202612080001: Contenido editorial de Farmacia Q19
--
-- La app tiene una pantalla propia para Farmacia Q19 (ecosistema de salud
-- integrativa). Su contenido (posts/avisos) lo gestiona el personal desde el
-- panel de admin (profile.html) y se publica aquí.
--
-- Reglas:
--   · Lectura pública (anon + authenticated) de las publicaciones activas.
--   · El personal (admin/profesor/trabajador/profesional) ve también las
--     archivadas para poder editarlas.
--   · Escritura solo para staff/admin, verificada con es_staff_o_admin()
--     (SECURITY DEFINER, sin recursión RLS).
-- ============================================================================

create table if not exists public.farmacia_q19_posts (
  id uuid primary key default gen_random_uuid(),
  titulo text not null,
  resumen text,
  cuerpo text not null default '',
  imagen_url text,
  enlace_url text,
  etiqueta text,
  idioma text not null default 'es',
  activo boolean not null default true,
  destacado boolean not null default false,
  orden integer not null default 100,
  autor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint farmacia_q19_posts_idioma_chk check (idioma in ('es', 'en')),
  constraint farmacia_q19_posts_titulo_chk check (char_length(trim(titulo)) > 0)
);

create index if not exists farmacia_q19_posts_list_idx
  on public.farmacia_q19_posts (activo, destacado desc, orden asc, created_at desc);

comment on table public.farmacia_q19_posts is
  'Publicaciones editoriales de Farmacia Q19 mostradas en la pantalla de la app';

-- updated_at automático
create or replace function public.farmacia_q19_posts_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists farmacia_q19_posts_touch on public.farmacia_q19_posts;
create trigger farmacia_q19_posts_touch
before update on public.farmacia_q19_posts
for each row execute function public.farmacia_q19_posts_touch_updated_at();

-- ── Permisos ────────────────────────────────────────────────────────────────
revoke all on table public.farmacia_q19_posts from public, anon;
grant select on table public.farmacia_q19_posts to anon, authenticated;
grant insert, update, delete on table public.farmacia_q19_posts to authenticated;

alter table public.farmacia_q19_posts enable row level security;

-- Anon solo ve activas: no evalua es_staff_o_admin (esa funcion no es ejecutable
-- por anon y romperia la lectura publica de la pantalla de la app).
drop policy if exists "farmacia_q19_posts_select" on public.farmacia_q19_posts;
create policy "farmacia_q19_posts_select"
on public.farmacia_q19_posts
for select
to anon
using (activo = true);

drop policy if exists "farmacia_q19_posts_select_staff" on public.farmacia_q19_posts;
create policy "farmacia_q19_posts_select_staff"
on public.farmacia_q19_posts
for select
to authenticated
using (
  activo = true
  or public.es_staff_o_admin(auth.uid())
);

drop policy if exists "farmacia_q19_posts_write" on public.farmacia_q19_posts;
create policy "farmacia_q19_posts_write"
on public.farmacia_q19_posts
for all
to authenticated
using (public.es_staff_o_admin(auth.uid()))
with check (public.es_staff_o_admin(auth.uid()));

-- Realtime no es necesario: la app refresca al entrar en la pantalla.