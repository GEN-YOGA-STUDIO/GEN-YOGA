-- ============================================================================
-- Migración 202612161230: BONO DIGITAL para Clases Online (escenario ideal)
--
-- Hasta ahora el acceso a las clases grabadas exige un bono PRESENCIAL
-- activo (Inicial/Mensual/Ilimitado). Este cambio añade un acceso digital
-- independiente del presencial:
--
--   profiles.bono_digital_hasta timestamptz
--     · Fecha hasta la que el cliente puede ver las Clases Online grabadas
--       sin necesidad de bono presencial (Bono Digital Mensual / sueltas).
--     · NULL = sin bono digital.
--
-- Acceso (puede_ver_clases_online + política RLS de clases_online):
--   bono presencial activo (tiene_bono_activo, sin cambios)
--   O bono_digital_hasta > now().
-- El bono digital NO da acceso a clases presenciales: tiene_bono_activo()
-- (que usan reserva y el resto de la lógica presencial) no se toca.
--
-- Protección: un cliente no puede autoextenderse el bono; solo el servicio
-- (webhook de Stripe / admin) puede cambiar la columna (trigger estilo
-- proteger_rol_email_perfiles).
--
-- PENDIENTE OPERATIVO (dashboard de Stripe, no código): crear los productos
-- "Bono Digital Mensual" (25 €/30 días, lookup bono_digital_mensual) y
-- "Clase Online suelta" (8 €/48 h, lookup clase_online_suelta) y, al pagar,
-- el fulfillment debe fijar
--   bono_digital_hasta = greatest(bono_digital_hasta, now() + interval '30 days')
-- (mensual) o now() + interval '48 hours' (suelta). Hasta entonces la app
-- muestra las tarjetas Digital como "muy pronto" con captación por WhatsApp
-- y un admin puede conceder el acceso fijando la columna a mano o por SQL:
--   update public.profiles
--      set bono_digital_hasta = now() + interval '30 days'
--    where email = 'alumno@ejemplo.com';
-- ============================================================================

alter table public.profiles
  add column if not exists bono_digital_hasta timestamptz;

comment on column public.profiles.bono_digital_hasta is
  'Bono Digital: hasta cuando el cliente puede ver las Clases Online grabadas sin bono presencial. Solo escribible por servicio/admin (trigger).';

-- Helper único para la condición digital (RPC + RLS), sin tocar la lógica
-- presencial de tiene_bono_activo().
create or replace function public.tiene_bono_digital_activo(p_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = p_user_id
      and p.bono_digital_hasta is not null
      and p.bono_digital_hasta > now()
  );
$$;

revoke all on function public.tiene_bono_digital_activo(uuid) from public, anon;
grant execute on function public.tiene_bono_digital_activo(uuid) to authenticated, service_role;

-- RPC de la app: presencial activo O digital activo.
create or replace function public.puede_ver_clases_online()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.tiene_bono_activo(auth.uid())
      or public.tiene_bono_digital_activo(auth.uid());
$$;

revoke all on function public.puede_ver_clases_online() from public, anon;
grant execute on function public.puede_ver_clases_online() to authenticated, service_role;

-- RLS de lectura de la biblioteca: misma regla que la RPC.
drop policy if exists "clases_online_select" on public.clases_online;
create policy "clases_online_select"
on public.clases_online
for select
to authenticated
using (
  activo = true
  and now() >= disponible_desde
  and (disponible_hasta is null or now() < disponible_hasta)
  and (public.tiene_bono_activo(auth.uid()) or public.tiene_bono_digital_activo(auth.uid()))
);

-- Guardián: el cliente no puede tocar su propio bono_digital_hasta.
create or replace function public.proteger_bono_digital_perfiles()
returns trigger
language plpgsql
set search_path to 'public', 'pg_temp'
as $$
declare
  v_rol text;
begin
  if new.bono_digital_hasta is not distinct from old.bono_digital_hasta then
    return new;
  end if;
  -- Vías servidoras (webhook Stripe con service_role, SQL del estudio): pasan.
  if auth.role() = 'service_role' or auth.uid() is null then
    return new;
  end if;
  select lower(trim(coalesce(p.rol, ''))) into v_rol
    from public.profiles as p
   where p.id = auth.uid();
  if v_rol = 'admin' then
    return new;
  end if;
  raise exception 'Solo el estudio puede modificar el Bono Digital.'
    using errcode = '42501';
end;
$$;

revoke all on function public.proteger_bono_digital_perfiles() from anon, authenticated, public;
drop trigger if exists trg_proteger_bono_digital on public.profiles;
create trigger trg_proteger_bono_digital
  before update on public.profiles
  for each row execute function public.proteger_bono_digital_perfiles();
