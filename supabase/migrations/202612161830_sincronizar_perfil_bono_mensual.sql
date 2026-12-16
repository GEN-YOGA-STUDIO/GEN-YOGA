-- Migration: 202612161830_sincronizar_perfil_bono_mensual.sql
-- Fecha: 16 dic 2026 — regularización bonos recurrentes (casos Eva María,
-- Helena y Lisa; mismo patrón que Eulalia el 15 dic).
--
-- Diagnóstico (verificado en BD el 16 dic):
-- 1. `limpiar_meses_caducados` solo sincronizaba profiles.bono_mensual_*
--    desde periodos ILIMITADOS. Un Bono Mensual/Inicial pagado y renovado
--    quedaba con bono_mensual_activo=false e inicio/fin a NULL en cuanto la
--    purga limpiaba la ventana del checkout (18 perfiles afectados), aunque
--    el periodo vigente existiera y las reservas funcionaran.
-- 2. `stripe_sync_subscription` (202612160002) no tocaba los flags
--    bono_mensual_* para planes mensual/inicial, solo para ilimitado.
-- 3. Las suscripciones migradas en lote el 2026-11-03 (Eva María Martínez
--    García, Helena Sánchez González, Lisa Mullineux) no registran
--    invoice.paid en las renovaciones: solo customer.subscription.updated
--    al cambiar el ciclo. Sin periodo creado en la renovación (Lisa: sin
--    periodo de diciembre pese a suscripción activa y cobrada).
-- 4. El periodo de diciembre de Eva María quedó alineado al mes natural
--    (01 00:00 → 31 00:00 UTC) y no a su ciclo de suscripción
--    (01 06:46 → 01 06:46): la clase del 01 dic 06:00 UTC se contaba en
--    diciembre en vez de en noviembre (quedaban 0 reales, había 1).
--
-- Arreglo:
-- A. limpiar_meses_caducados: D/E sincronizan el perfil desde la UNIÓN de
--    periodos vigentes (ilimitado + mensual/inicial), y limpian inicio/fin
--    obsoletos cuando no hay ninguno. Las bajas A/B/C quedan como están en
--    la versión desplegada (ends_at <= now o ends_at NULL de mes anterior).
-- B. stripe_sync_subscription: la creación de periodo de renovación se
--    acepta también desde customer.subscription.updated con derecho
--    (active/trialing), con la misma guarda de solape >50% (el checkout ya
--    creó el primer ciclo; un impago past_due/unpaid tiene p_entitled=false
--    y NO crea periodo). Tras sincronizar, los flags bono_mensual_* del
--    perfil se recalculan desde los periodos vigentes (fuente única: las
--    tablas de periodos), para cualquier plan.
-- C. Datos (idempotente):
--    - Eva María: ventana de diciembre alineada a su suscripción.
--    - Lisa Mullineux: se crea su periodo mensual de diciembre desde la
--      suscripción (cobrada, activa), con la guarda de solape.
--    - Helena: SIN periodo de diciembre a propósito — su renovación del
--      02 dic falló (past_due, 8 reintentos hasta el 15 dic); cuando pague,
--      el invoice.paid creará el periodo con el arreglo B. Su cobertura
--      actual es el pack_4 (2 clases), intacto.
-- D. Se ejecuta limpiar_meses_caducados() al final para resincronizar los
--    18 perfiles afectados.

begin;

-- ==========================================================================
-- A. limpiar_meses_caducados (base: versión desplegada, con D+E corregidos)
-- ==========================================================================
create or replace function public.limpiar_meses_caducados()
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_now timestamptz := now();
  v_current_month_madrid date := date_trunc('month', v_now at time zone 'Europe/Madrid')::date;
  v_deleted_unlimited integer := 0;
  v_deleted_monthly integer := 0;
  v_deleted_special integer := 0;
  v_updated_profiles integer := 0;
begin
  -- A. Eliminar periodos de bono ilimitado pasados (ends_at <= now O ends_at NULL y mes anterior)
  with del_unlim as (
    delete from public.unlimited_membership_periods
     where ends_at <= v_now
        or (ends_at is null and membership_month < v_current_month_madrid)
    returning id
  )
  select count(*) into v_deleted_unlimited from del_unlim;

  -- B. Eliminar periodos de bono mensual / inicial pasados
  with del_month as (
    delete from public.monthly_membership_periods
     where ends_at <= v_now
        or (ends_at is null and membership_month < v_current_month_madrid)
    returning id
  )
  select count(*) into v_deleted_monthly from del_month;

  -- C. Eliminar bonos de clases especiales de meses pasados (excepto si provienen de bono ilimitado vigente)
  with del_spec as (
    delete from public.bonos_clases_especiales b
     where b.mes < v_current_month_madrid
       and not (
         b.origen = 'bono_ilimitado'
         and exists (
           select 1 from public.unlimited_membership_periods u
            where u.user_id = b.user_id
              and u.ends_at > v_now
         )
       )
    returning id
  )
  select count(*) into v_deleted_special from del_spec;

  -- D. Sincronizar perfiles: sin ningún periodo vigente (ilimitado O
  --    mensual/inicial) → desactivar y limpiar inicio/fin obsoletos.
  with upd_profiles_off as (
    update public.profiles p
       set bono_mensual_activo = false,
           bono_mensual_inicio = null,
           bono_mensual_fin = null,
           updated_at = timezone('utc', now())
     where (p.bono_mensual_activo = true
            or p.bono_mensual_inicio is not null
            or p.bono_mensual_fin is not null)
       and not exists (
         select 1 from public.unlimited_membership_periods u
          where u.user_id = p.id
            and u.ends_at > v_now
       )
       and not exists (
         select 1 from public.monthly_membership_periods m
          where m.user_id = p.id
            and m.ends_at > v_now
       )
    returning p.id
  )
  select count(*) into v_updated_profiles from upd_profiles_off;

  -- E. Sincronizar perfiles con periodos vigentes (ambas tablas) para
  --    asegurar fechas exactas: inicio = menor start, fin = mayor end.
  update public.profiles p
     set bono_mensual_activo = true,
         bono_mensual_inicio = sub.min_start,
         bono_mensual_fin = sub.max_end,
         updated_at = timezone('utc', now())
    from (
      select user_id, min(starts_at) as min_start, max(ends_at) as max_end
        from (
          select user_id, starts_at, ends_at
            from public.unlimited_membership_periods
           where ends_at > v_now
          union all
          select user_id, starts_at, ends_at
            from public.monthly_membership_periods
           where ends_at > v_now
        ) vigentes
       group by user_id
    ) sub
   where p.id = sub.user_id
     and (
       p.bono_mensual_activo is not true
       or p.bono_mensual_inicio is distinct from sub.min_start
       or p.bono_mensual_fin is distinct from sub.max_end
     );

  return jsonb_build_object(
    'success', true,
    'deleted_unlimited', v_deleted_unlimited,
    'deleted_monthly', v_deleted_monthly,
    'deleted_special', v_deleted_special,
    'updated_profiles', v_updated_profiles,
    'executed_at', v_now
  );
end;
$function$;

-- ==========================================================================
-- B. stripe_sync_subscription (base 202612160002 + rollover por
--    subscription.updated + flags desde periodos vigentes)
-- ==========================================================================
create or replace function public.stripe_sync_subscription(
  p_event_id text,
  p_event_type text,
  p_event_created bigint,
  p_user_id uuid,
  p_subscription_id text,
  p_customer_id text,
  p_price_id text,
  p_status text,
  p_period_start timestamptz,
  p_period_end timestamptz,
  p_cancel_at_period_end boolean,
  p_purchase_type text,
  p_entitled boolean,
  p_livemode boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_inserted integer;
  v_subscription_updated integer;
  v_profile_updated integer;
  v_period_created boolean := false;
  v_month date;
  v_unlimited_updated integer;
begin
  if p_livemode is distinct from true then
    raise exception 'Only LIVE Stripe events are accepted' using errcode = '22023';
  end if;
  if nullif(trim(p_event_id), '') is null or p_user_id is null
    or nullif(trim(p_subscription_id), '') is null
    or nullif(trim(p_customer_id), '') is null
    or nullif(trim(p_price_id), '') is null
    or nullif(trim(p_status), '') is null
    or p_event_created is null or p_event_created <= 0
    or p_period_start is null or p_period_end is null
    or p_period_end <= p_period_start
    or p_entitled is null
    or coalesce(p_purchase_type, '') not in ('bono_inicial', 'bono_mensual', 'bono_ilimitado')
    or p_event_type is null or p_event_type not in (
      'invoice.paid',
      'invoice.payment_failed',
      'customer.subscription.updated',
      'customer.subscription.deleted'
    ) then
    raise exception 'Missing subscription identifiers' using errcode = '22023';
  end if;

  insert into public.stripe_webhook_events (
    event_id, event_type, livemode, object_id
  ) values (
    p_event_id, p_event_type, true, p_subscription_id
  ) on conflict (event_id) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    return jsonb_build_object('processed', false, 'reason', 'duplicate_event');
  end if;

  insert into public.stripe_subscriptions (
    subscription_id, user_id, customer_id, price_id, status,
    current_period_start, current_period_end, cancel_at_period_end,
    last_event_created
  ) values (
    p_subscription_id, p_user_id, p_customer_id, p_price_id, p_status,
    p_period_start, p_period_end, coalesce(p_cancel_at_period_end, false),
    p_event_created
  )
  on conflict (subscription_id) do update
    set user_id = excluded.user_id,
        customer_id = excluded.customer_id,
        price_id = excluded.price_id,
        status = excluded.status,
        current_period_start = excluded.current_period_start,
        current_period_end = excluded.current_period_end,
        cancel_at_period_end = excluded.cancel_at_period_end,
        last_event_created = excluded.last_event_created,
        updated_at = now()
    where public.stripe_subscriptions.last_event_created <= excluded.last_event_created;
  get diagnostics v_subscription_updated = row_count;

  if v_subscription_updated = 0 then
    return jsonb_build_object('processed', false, 'reason', 'stale_event');
  end if;

  insert into public.stripe_customers (user_id, customer_id)
  values (p_user_id, p_customer_id)
  on conflict (user_id) do update
    set customer_id = excluded.customer_id, updated_at = now();

  -- Renovación PAGADA: se entrega el bono del nuevo ciclo del mismo plan.
  -- Aceptamos también customer.subscription.updated con derecho (active/
  -- trialing): las suscripciones migradas en lote (nov 2026) no registran
  -- invoice.paid en la renovación, solo el cambio de ciclo; sin este
  -- disparador el periodo del nuevo ciclo nunca se creaba aunque Stripe
  -- hubiera cobrado. La guarda de solape >50% evita duplicar el periodo
  -- que el checkout ya creó para el primer ciclo, y un impago
  -- (past_due/unpaid, p_entitled=false) nunca crea periodo.
  if p_entitled and p_event_type in ('invoice.paid', 'customer.subscription.updated') then
    if p_purchase_type in ('bono_mensual', 'bono_inicial') then
      if not exists (
        select 1
          from public.monthly_membership_periods
         where user_id = p_user_id
           and plan_type = p_purchase_type
           and starts_at < p_period_end
           and ends_at > p_period_start
           and extract(epoch from least(ends_at, p_period_end) - greatest(starts_at, p_period_start))
             > extract(epoch from (p_period_end - p_period_start)) / 2
      ) then
        insert into public.monthly_membership_periods (
          user_id, checkout_session_id, membership_month, starts_at, ends_at,
          max_classes_per_week, plan_type, purchased_at
        ) values (
          p_user_id, null,
          date_trunc('month', p_period_start at time zone 'Europe/Madrid')::date,
          p_period_start, p_period_end,
          case when p_purchase_type = 'bono_inicial' then 1 else 2 end,
          p_purchase_type, to_timestamp(p_event_created)
        );
        v_period_created := true;
      end if;
    elsif p_purchase_type = 'bono_ilimitado' then
      v_month := date_trunc('month', p_period_start at time zone 'Europe/Madrid')::date;
      insert into public.unlimited_membership_periods (
        user_id, checkout_session_id, membership_month, starts_at, ends_at, purchased_at
      ) values (
        p_user_id, null, v_month, p_period_start, p_period_end, to_timestamp(p_event_created)
      )
      on conflict (user_id, membership_month) do update
        set starts_at = least(public.unlimited_membership_periods.starts_at, excluded.starts_at),
            ends_at = greatest(public.unlimited_membership_periods.ends_at, excluded.ends_at),
            purchased_at = coalesce(public.unlimited_membership_periods.purchased_at, excluded.purchased_at);
      get diagnostics v_unlimited_updated = row_count;
      v_period_created := v_unlimited_updated > 0;

      insert into public.bonos_clases_especiales (
        user_id, mes, saldo, origen, checkout_session_id
      ) values (
        p_user_id, v_month, 1, 'bono_ilimitado', null
      )
      on conflict (user_id, mes) do update
        set saldo = greatest(public.bonos_clases_especiales.saldo, 1),
            origen = 'bono_ilimitado',
            updated_at = now();
    end if;
  end if;

  -- Perfil: campos Stripe de la suscripción + flags bono_mensual_*
  -- recalculados desde los periodos vigentes (ambas tablas), para
  -- cualquier plan. Así el flag nunca diverge de los periodos que el
  -- motor de reservas realmente usa.
  update public.profiles p
     set bono_mensual_activo = vig.user_id is not null,
         bono_mensual_inicio = vig.min_start,
         bono_mensual_fin = vig.max_end,
         stripe_customer_id = p_customer_id,
         stripe_subscription_id = p_subscription_id,
         stripe_subscription_status = p_status,
         stripe_current_period_start = p_period_start,
         stripe_current_period_end = p_period_end,
         stripe_cancel_at_period_end = coalesce(p_cancel_at_period_end, false),
         stripe_subscription_event_created = p_event_created
    from (
      select user_id, min(starts_at) as min_start, max(ends_at) as max_end
        from (
          select user_id, starts_at, ends_at
            from public.unlimited_membership_periods
           where user_id = p_user_id and ends_at > now()
          union all
          select user_id, starts_at, ends_at
            from public.monthly_membership_periods
           where user_id = p_user_id and ends_at > now()
        ) vigentes
       group by user_id
    ) vig
   where p.id = p_user_id
     and coalesce(p.stripe_subscription_event_created, 0) <= p_event_created;
  get diagnostics v_profile_updated = row_count;

  if v_profile_updated <> 1 then
    -- Sin periodo vigente, el FROM no produce fila: el UPDATE anterior no
    -- cuenta. Se repite la parte Stripe sin flags derivados.
    update public.profiles
       set stripe_customer_id = p_customer_id,
           stripe_subscription_id = p_subscription_id,
           stripe_subscription_status = p_status,
           stripe_current_period_start = p_period_start,
           stripe_current_period_end = p_period_end,
           stripe_cancel_at_period_end = coalesce(p_cancel_at_period_end, false),
           stripe_subscription_event_created = p_event_created,
           bono_mensual_activo = false,
           bono_mensual_inicio = null,
           bono_mensual_fin = null
     where id = p_user_id
       and coalesce(stripe_subscription_event_created, 0) <= p_event_created;
    get diagnostics v_profile_updated = row_count;
  end if;

  if v_profile_updated <> 1 then
    if not exists (select 1 from public.profiles where id = p_user_id) then
      raise exception 'Profile not found for subscription sync' using errcode = 'P0002';
    end if;
    return jsonb_build_object('processed', false, 'reason', 'stale_profile_event', 'period_created', v_period_created);
  end if;

  return jsonb_build_object(
    'processed', true,
    'entitled', p_entitled,
    'purchase_type', p_purchase_type,
    'period_created', v_period_created
  );
end;
$$;

revoke all on function public.stripe_sync_subscription(
  text, text, bigint, uuid, text, text, text, text,
  timestamptz, timestamptz, boolean, text, boolean, boolean
) from public, anon, authenticated;

grant execute on function public.stripe_sync_subscription(
  text, text, bigint, uuid, text, text, text, text,
  timestamptz, timestamptz, boolean, text, boolean, boolean
) to service_role;

-- ==========================================================================
-- C. Correcciones de datos (idempotentes)
-- ==========================================================================

-- Eva María Martínez García: su periodo de diciembre quedó alineado al mes
-- natural (01 00:00 UTC) en vez de a su ciclo de suscripción
-- (01 06:46:59 UTC → 01 06:46:59 UTC). Con la ventana natural, su clase del
-- 01 dic 06:00 UTC se contaba en diciembre (8 usadas, 0 reales) cuando
-- pertenece al ciclo de noviembre (06:00 < 06:46:59). Se realinea.
update public.monthly_membership_periods
   set starts_at = '2026-12-01 06:46:59+00'::timestamptz,
       ends_at = '2027-01-01 06:46:59+00'::timestamptz
 where user_id = '609cb6af-017f-4b33-b93d-338b7d460f64'
   and membership_month = '2026-12-01'::date
   and checkout_session_id is null
   and starts_at = '2026-12-01 00:00:00+00'::timestamptz;

-- Lisa Mullineux: suscripción mensual activa (sub_1UXLAsC3eulgiYPcsvEtH5nc,
-- ciclo 02 dic 13:21:22 → 02 ene 13:21:22) sin fila de periodo en diciembre
-- porque su renovación no registró invoice.paid. Se crea con la misma
-- guarda de solape que usa el RPC.
insert into public.monthly_membership_periods (
  user_id, checkout_session_id, membership_month, starts_at, ends_at,
  max_classes_per_week, plan_type, purchased_at
)
select 'c5fea34a-4fef-415c-9adf-e4bed344d7c3', null, '2026-12-01'::date,
       '2026-12-02 13:21:22+00'::timestamptz, '2027-01-02 13:21:22+00'::timestamptz,
       2, 'bono_mensual', '2026-12-02 13:21:22+00'::timestamptz
where not exists (
  select 1 from public.monthly_membership_periods
   where user_id = 'c5fea34a-4fef-415c-9adf-e4bed344d7c3'
     and plan_type = 'bono_mensual'
     and starts_at < '2027-01-02 13:21:22+00'::timestamptz
     and ends_at > '2026-12-02 13:21:22+00'::timestamptz
     and extract(epoch from least(ends_at, '2027-01-02 13:21:22+00'::timestamptz)
                         - greatest(starts_at, '2026-12-02 13:21:22+00'::timestamptz))
       > extract(epoch from (interval '31 days')) / 2
);

-- D. Resincronizar perfiles (Eva, Lisa, Helena y los demás afectados).
select public.limpiar_meses_caducados();

commit;
