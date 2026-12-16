-- Migration: 202612160001_stripe_sync_subscription_por_plan.sql
-- Fecha: 16 dic 2026 — v18.20 (cancelación de la renovación desde el perfil)
--
-- La versión anterior de stripe_sync_subscription no distinguía el plan:
--   * marcaba profiles.bono_mensual_activo (el flag legacy del Ilimitado)
--     para cualquier suscripción, y
--   * nunca creaba el periodo de membresía de una renovación pagada, así que
--     un Bono Mensual/Inicial recurrente pagaba el mes siguiente sin que
--     GenYoga le diera ese periodo.
--
-- Esta migración sustituye la RPC por una versión consciente del plan
-- (nuevo parámetro p_purchase_type):
--   * bono_ilimitado: mantiene el flag bono_mensual_activo/inicio/fin como
--     antes, pero solo mientras el periodo pagado siga vigente.
--   * bono_mensual / bono_inicial: NO toca el flag del Ilimitado. La
--     elegibilidad vive en monthly_membership_periods.
--   * SOLO un evento invoice.paid con entitled=true crea el periodo del
--     nuevo ciclo (period_start..period_end de Stripe). Un impago
--     (invoice.payment_failed / past_due / unpaid) nunca crea periodo: el
--     acceso caduca en ends_at del último periodo pagado.
--   * customer.subscription.updated con cancel_at_period_end=true conserva
--     la elegibilidad hasta current_period_end (el periodo ya pagado no se
--     toca) y deja de renovar al llegar esa fecha; el posterior
--     customer.subscription.deleted apaga el flag si era Ilimitado.
--
-- Idempotente: la deduplicación por evento y el gate last_event_created se
-- conservan de 202607200001. Ejecutar ANTES de desplegar el nuevo
-- stripe-webhook (pasa p_purchase_type).

begin;

-- Firma anterior (13 argumentos): se elimina para que no pueda llamarse a
-- la versión que no distingue el plan.
drop function if exists public.stripe_sync_subscription(
  text, text, bigint, uuid, text, text, text, text,
  timestamptz, timestamptz, boolean, boolean, boolean
);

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

  -- Renovación PAGADA: se crea el periodo del nuevo ciclo para los bonos
  -- cuya elegibilidad vive en monthly_membership_periods. Sin este INSERT,
  -- invoice.paid renovaba el cobro en Stripe pero GenYoga no daba el mes.
  -- El Ilimitado no se crea aquí: su elegibilidad ya vive en
  -- unlimited_membership_periods desde el checkout de pago único y el flag
  -- bono_mensual_* de profiles (abajo).
  if p_event_type = 'invoice.paid'
     and p_entitled
     and p_purchase_type in ('bono_mensual', 'bono_inicial') then
    if not exists (
      select 1
        from public.monthly_membership_periods
       where user_id = p_user_id
         and plan_type = p_purchase_type
         and starts_at = p_period_start
         and ends_at = p_period_end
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
