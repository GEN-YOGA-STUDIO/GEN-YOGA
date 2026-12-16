-- Migration: 202612160003_admin_resumen_economico.sql
-- Fecha: 16 dic 2026 — v18.22 (Análisis Económico del Dashboard)
--
-- El Dashboard necesita cifras económicas REALES (cobros de Stripe), pero
-- stripe_purchases/stripe_subscriptions están cerradas al navegador (RLS sin
-- políticas y REVOKE a authenticated). Esta RPC SECURITY DEFINER agrega en el
-- servidor y solo devuelve totales a un administrador autenticado; nunca
-- expone filas de compras ni datos de clientes.
--
-- Métricas (las que mira un CEO/inversor de un estudio de yoga):
--   · Ingresos del periodo por producto y por línea de negocio.
--   · Ticket medio y LTV aproximado (ingreso histórico / clientes).
--   · MRR de suscripciones vivas (importe de su última compra registrada).
--   · Clientes activos (bono/pack/suscripción vigente) y altas del periodo.
--   · Aforo de yoga: clases, asistentes y capacidad (ocupación real).
--   · Pasivo en bonos: clases pagadas sin consumir y las que caducan en 30 d.
--
-- Idempotente: CREATE OR REPLACE.

begin;

create or replace function public.admin_resumen_economico(
  p_desde date default null,
  p_hasta date default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol text;
  v_desde timestamptz;
  v_hasta timestamptz;
  v_total bigint := 0;
  v_compras integer := 0;
  v_ventas jsonb := '[]'::jsonb;
  v_lineas jsonb := '[]'::jsonb;
  v_subs integer := 0;
  v_mrr bigint := 0;
  v_clientes integer := 0;
  v_altas integer := 0;
  v_activos integer := 0;
  v_clases integer := 0;
  v_asistentes integer := 0;
  v_capacidad bigint := 0;
  v_pasivo integer := 0;
  v_caducan integer := 0;
  v_historico bigint := 0;
  v_mensuales integer := 0;
  v_ilimitados integer := 0;
  v_packs integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión.' using errcode = '42501';
  end if;
  select rol into v_rol from public.profiles where id = auth.uid();
  if lower(coalesce(v_rol, '')) <> 'admin' then
    raise exception 'Solo administración puede ver el análisis económico.' using errcode = '42501';
  end if;

  v_desde := coalesce(p_desde::timestamptz, '-infinity'::timestamptz);
  v_hasta := case
    when p_hasta is null then 'infinity'::timestamptz
    else (p_hasta + 1)::timestamptz
  end;

  -- Cobros reales del periodo (LIVE, pagados y sin reembolso).
  select coalesce(sum(amount_total), 0)::bigint, count(*)::integer
    into v_total, v_compras
    from public.stripe_purchases
   where payment_status = 'paid'
     and refunded_at is null
     and created_at >= v_desde
     and created_at < v_hasta;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.ingresos desc), '[]'::jsonb)
    into v_ventas
    from (
      select purchase_type as producto,
             count(*)::integer as compras,
             sum(amount_total)::bigint as ingresos
        from public.stripe_purchases
       where payment_status = 'paid'
         and refunded_at is null
         and created_at >= v_desde
         and created_at < v_hasta
       group by 1
    ) t;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.ingresos desc), '[]'::jsonb)
    into v_lineas
    from (
      select case
               when purchase_type in ('bono_inicial', 'bono_mensual', 'bono_ilimitado') then 'Bonos mensuales'
               when purchase_type in ('clase_suelta', 'pack_4', 'pack_6', 'pack_10', 'promo_50_clase', 'clase_especial') then 'Clases y packs'
               when purchase_type like 'miriam%' or purchase_type like 'silvia%' or purchase_type like 'isabel%' then 'Consultas'
               when purchase_type like '%taller%' then 'Talleres'
               else 'Otros'
             end as linea,
             count(*)::integer as compras,
             sum(amount_total)::bigint as ingresos
        from public.stripe_purchases
       where payment_status = 'paid'
         and refunded_at is null
         and created_at >= v_desde
         and created_at < v_hasta
       group by 1
    ) t;

  -- MRR: última compra registrada de cada suscripción viva.
  select count(*)::integer, coalesce(sum(ultimo), 0)::bigint
    into v_subs, v_mrr
    from (
      select s.subscription_id,
             (select p.amount_total
                from public.stripe_purchases p
               where p.subscription_id = s.subscription_id
               order by p.created_at desc
               limit 1) as ultimo
        from public.stripe_subscriptions s
       where s.status in ('active', 'trialing', 'past_due')
    ) t
   where ultimo is not null;

  select count(*)::integer
    into v_clientes
    from public.profiles
   where lower(coalesce(rol, '')) not in ('admin', 'profesor', 'staff');

  select count(*)::integer
    into v_altas
    from public.profiles
   where lower(coalesce(rol, '')) not in ('admin', 'profesor', 'staff')
     and created_at >= v_desde
     and created_at < v_hasta;

  select count(*)::integer
    into v_activos
    from public.profiles p
   where lower(coalesce(p.rol, '')) not in ('admin', 'profesor', 'staff')
     and (
       exists (select 1 from public.monthly_membership_periods m
                where m.user_id = p.id and now() >= m.starts_at and now() < m.ends_at)
       or exists (select 1 from public.unlimited_membership_periods u
                where u.user_id = p.id and now() >= u.starts_at and now() < u.ends_at)
       or exists (select 1 from public.class_credit_packs c
                where c.user_id = p.id and c.credits_remaining > 0 and c.expires_at > now())
       or exists (select 1 from public.stripe_subscriptions s
                where s.user_id = p.id and s.status in ('active', 'trialing', 'past_due'))
     );

  -- Aforo real de yoga en el periodo (solo clases ya impartidas: las
  -- futuras programadas diluirían el ingreso por clase).
  select count(*)::integer, coalesce(sum(c.capacidad_max), 0)::bigint
    into v_clases, v_capacidad
    from public.clases c
   where c.activa is not false
     and c.fecha_inicio >= v_desde
     and c.fecha_inicio < least(v_hasta, now())
     and c.tipo_clase not in ('psicologia', 'nutricion');

  select count(*)::integer
    into v_asistentes
    from public.reservas_yoga r
    join public.clases c on c.id = r.clase_id
   where r.estado = 'confirmada'
     and c.fecha_inicio >= v_desde
     and c.fecha_inicio < v_hasta
     and c.tipo_clase not in ('psicologia', 'nutricion');

  select coalesce(sum(credits_remaining), 0)::integer
    into v_pasivo
    from public.class_credit_packs
   where credits_remaining > 0 and expires_at > now();

  select coalesce(sum(credits_remaining), 0)::integer
    into v_caducan
    from public.class_credit_packs
   where credits_remaining > 0
     and expires_at > now()
     and expires_at <= now() + interval '30 days';

  select coalesce(sum(amount_total), 0)::bigint
    into v_historico
    from public.stripe_purchases
   where payment_status = 'paid' and refunded_at is null;

  select count(*)::integer into v_mensuales
    from public.monthly_membership_periods
   where now() >= starts_at and now() < ends_at;
  select count(*)::integer into v_ilimitados
    from public.unlimited_membership_periods
   where now() >= starts_at and now() < ends_at;
  select count(*)::integer into v_packs
    from public.class_credit_packs
   where credits_remaining > 0 and expires_at > now();

  return jsonb_build_object(
    'total', v_total,
    'compras', v_compras,
    'ticket_medio', case when v_compras > 0 then v_total / v_compras else 0 end,
    'ventas_por_tipo', v_ventas,
    'ventas_por_linea', v_lineas,
    'suscripciones', v_subs,
    'mrr', v_mrr,
    'clientes', v_clientes,
    'altas', v_altas,
    'activos', v_activos,
    'clases', v_clases,
    'asistentes', v_asistentes,
    'capacidad', v_capacidad,
    'pasivo_clases', v_pasivo,
    'caducan_30d', v_caducan,
    'historico_total', v_historico,
    'ltv', case when v_clientes > 0 then v_historico / v_clientes else 0 end,
    'periodos_activos', jsonb_build_object(
      'mensuales', v_mensuales,
      'ilimitados', v_ilimitados,
      'packs', v_packs
    )
  );
end;
$$;

revoke all on function public.admin_resumen_economico(date, date) from public, anon;
grant execute on function public.admin_resumen_economico(date, date) to authenticated, service_role;

commit;
