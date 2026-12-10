-- ============================================================================
-- Migración 202612100002: Clases Online solo con BONO ACTIVO
--
-- Según decisión del estudio: las clases grabadas son para clientes que van
-- con Yanira y tienen un bono activo. No basta con tener cuenta (v18.10) y
-- tampoco valen clases sueltas ni packs: se exige Bono Inicial, Mensual o
-- Ilimitado vigente y, en los bonos de cupo, con clases restantes.
-- ============================================================================

-- Unica fuente de verdad: la usa la política RLS y la app (via RPC).
create or replace function public.tiene_bono_activo(p_user_id uuid default auth.uid())
returns boolean
language plpgsql
security definer
stable
set search_path = public, pg_temp
as $func$
declare
  v_now timestamptz := now();
  v_ok boolean := false;
  r record;
  v_usadas integer;
  v_cupo integer;
  v_tipo text;
begin
  if p_user_id is null then
    return false;
  end if;

  -- 1. Bono Ilimitado vigente (periodo de 30 dias o flag legacy)
  select exists (
    select 1
    from public.unlimited_membership_periods u
    where u.user_id = p_user_id
      and v_now >= u.starts_at
      and v_now < u.ends_at
  ) into v_ok;
  if v_ok then return true; end if;

  select exists (
    select 1
    from public.profiles p
    where p.id = p_user_id
      and p.bono_mensual_activo = true
      and (p.bono_mensual_fin is null or p.bono_mensual_fin > v_now)
  ) into v_ok;
  if v_ok then return true; end if;

  -- 2. Bono Inicial (4) o Mensual (8) vigente y con cupo sin agotar.
  --    Misma regla que reservar_con_bono: reservas confirmadas del tipo
  --    dentro de la ventana starts_at .. ends_at.
  for r in
    select m.id, m.starts_at, m.ends_at, m.plan_type, m.max_classes_per_week
    from public.monthly_membership_periods m
    where m.user_id = p_user_id
      and v_now >= m.starts_at
      and v_now < m.ends_at
  loop
    if r.plan_type = 'bono_inicial' or coalesce(r.max_classes_per_week, 0) = 1 then
      v_tipo := 'bono_inicial';
      v_cupo := 4;
    else
      v_tipo := 'bono_mensual';
      v_cupo := 8;
    end if;

    select count(*) into v_usadas
    from public.reservas_yoga ry
    join public.clases c on c.id = ry.clase_id
    where ry.user_id = p_user_id
      and ry.estado = 'confirmada'
      and ry.tipo_reserva = v_tipo
      and c.fecha_inicio >= r.starts_at
      and c.fecha_inicio < r.ends_at;

    if coalesce(v_usadas, 0) < v_cupo then
      return true;
    end if;
  end loop;

  -- 3. Clases sueltas y packs NO dan acceso.
  return false;
end;
$func$;

revoke all on function public.tiene_bono_activo(uuid) from public, anon;
grant execute on function public.tiene_bono_activo(uuid) to authenticated, service_role;

-- RPC sin argumentos para la app (zona privada)
create or replace function public.puede_ver_clases_online()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$ select public.tiene_bono_activo(auth.uid()) $$;

revoke all on function public.puede_ver_clases_online() from public, anon;
grant execute on function public.puede_ver_clases_online() to authenticated, service_role;

-- La política de lectura pasa a exigir bono activo además de la ventana.
drop policy if exists "clases_online_select" on public.clases_online;
create policy "clases_online_select"
on public.clases_online
for select
to authenticated
using (
  activo = true
  and now() >= disponible_desde
  and (disponible_hasta is null or now() < disponible_hasta)
  and public.tiene_bono_activo(auth.uid())
);