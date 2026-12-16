-- Migration: 202612160002_sincronizar_renovacion_ilimitado.sql
-- Fecha: 16 dic 2026 — v18.20.1 (renovación recurrente cobrada en Stripe)
--
-- Complementa a 202612160001. Cuando Stripe cobra la renovación automática
-- de una suscripción (invoice.paid: la "actualización de suscripción" del
-- dashboard), GenYoga debe entregar el bono del nuevo ciclo del MISMO plan:
--   * bono_mensual / bono_inicial: periodo en monthly_membership_periods
--     (ya en 0001), ahora con guarda de solape >50% para no duplicar el
--     periodo que el checkout ya creó para el primer ciclo.
--   * bono_ilimitado: periodo en unlimited_membership_periods (checkout
--     NULL: la renovación no nace de una Checkout Session) + la clase
--     especial del mes en bonos_clases_especiales. Sin este INSERT, el
--     motor de reservas (que exige fila en unlimited_membership_periods)
--     dejaba sin acceso a un Ilimitado recurrente aunque Stripe hubiera
--     cobrado; solo vivía del flag legacy de profiles.
--
-- Cancelación: con cancel_at_period_end Stripe no genera invoice.paid del
-- ciclo siguiente (al llegar el fin del periodo emite
-- customer.subscription.deleted), así que no se crea ningún bono nuevo; el
-- periodo ya pagado se conserva intacto hasta su ends_at. Un impago
-- (invoice.payment_failed / past_due / unpaid) tampoco crea periodo.
--
-- La firma no cambia respecto a 202612160001 (14 argumentos): basta
-- CREATE OR REPLACE, sin ventana sin función.

begin;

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

  -- Do not let an out-of-order event rewrite the canonical customer mapping.
  -- The subscription timestamp gate above is the ordering authority.
  insert into public.stripe_customers (user_id, customer_id)
  values (p_user_id, p_customer_id)
  on conflict (user_id) do update
    set customer_id = excluded.customer_id, updated_at = now();

  -- Renovación PAGADA (invoice.paid de la actualización de suscripción en
  -- Stripe): se entrega el bono del nuevo ciclo del mismo plan. Sin este
  -- bloque, Stripe cobraba el mes y GenYoga no daba el periodo. Si la
  -- suscripción está cancelada al final del periodo, Stripe no emite este
  -- invoice.paid y no se crea ningún bono nuevo.
  if p_event_type = 'invoice.paid' and p_entitled then
    if p_purchase_type in ('bono_mensual', 'bono_inicial') then
      -- Guarda de solape: el checkout ya creó el periodo del primer ciclo
      -- (purchase..+30d) y la primera factura de la suscripción llega con el
      -- mismo ciclo; no duplicar. En renovaciones reales el periodo
      -- anterior termina justo donde empieza el nuevo (solape 0) y se crea.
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
      -- El motor de reservas exige fila en unlimited_membership_periods: el
      -- flag legacy de profiles (abajo) no basta. La renovación no nace de
      -- una Checkout Session, así que checkout_session_id va a NULL (la
      -- columna ya es nullable). ON CONFLICT por (user, mes): si el ciclo
      -- ya existía del checkout, se fusionan las fechas sin duplicar.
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

      -- Clase especial del mes del nuevo ciclo, como en el checkout.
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

  if p_purchase_type = 'bono_ilimitado' then
    -- Flag legacy del Ilimitado: activo solo con derecho reconocido por
    -- Stripe Y periodo pagado aún vigente. Al cancelarse al final del
    -- periodo, subscription.deleted llega con p_entitled=false y el flag
    -- se apaga; nunca se prorroga sin un invoice.paid nuevo.
    update public.profiles
       set bono_mensual_activo = (p_entitled and p_period_end > now()),
           bono_mensual_inicio = p_period_start,
           bono_mensual_fin = p_period_end,
           stripe_customer_id = p_customer_id,
           stripe_subscription_id = p_subscription_id,
           stripe_subscription_status = p_status,
           stripe_current_period_start = p_period_start,
           stripe_current_period_end = p_period_end,
           stripe_cancel_at_period_end = coalesce(p_cancel_at_period_end, false),
           stripe_subscription_event_created = p_event_created
     where id = p_user_id
       and coalesce(stripe_subscription_event_created, 0) <= p_event_created;
  else
    -- Bono Mensual / Bono Inicial: la elegibilidad ya quedó resuelta arriba
    -- (periodo solo si hubo invoice.paid). No tocar el flag del Ilimitado.
    update public.profiles
       set stripe_customer_id = p_customer_id,
           stripe_subscription_id = p_subscription_id,
           stripe_subscription_status = p_status,
           stripe_current_period_start = p_period_start,
           stripe_current_period_end = p_period_end,
           stripe_cancel_at_period_end = coalesce(p_cancel_at_period_end, false),
           stripe_subscription_event_created = p_event_created
     where id = p_user_id
       and coalesce(stripe_subscription_event_created, 0) <= p_event_created;
  end if;
  get diagnostics v_profile_updated = row_count;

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

commit;
