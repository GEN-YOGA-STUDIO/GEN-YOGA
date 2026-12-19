-- Migration: 202612150001_subscription_cancellation_v18_20.sql
-- v18.20: cancelación de suscripciones Stripe y concesión de acceso SOLO
-- después de un pago confirmado (invoice.paid).
--
-- Aplicar de forma dirigida en producción (no usar db push en bloque por la
-- divergencia histórica del historial de migraciones locales).

begin;

-- 1. Trazabilidad de suscripción/factura y plan en las tablas de periodos.
alter table public.monthly_membership_periods
  add column if not exists stripe_subscription_id text,
  add column if not exists stripe_invoice_id text;

alter table public.unlimited_membership_periods
  add column if not exists stripe_subscription_id text,
  add column if not exists stripe_invoice_id text;

alter table public.stripe_subscriptions
  add column if not exists plan_type text;

create unique index if not exists monthly_membership_periods_stripe_invoice_uidx
  on public.monthly_membership_periods (stripe_invoice_id)
  where stripe_invoice_id is not null;

create unique index if not exists unlimited_membership_periods_stripe_invoice_uidx
  on public.unlimited_membership_periods (stripe_invoice_id)
  where stripe_invoice_id is not null;

create index if not exists monthly_membership_periods_stripe_subscription_idx
  on public.monthly_membership_periods (stripe_subscription_id)
  where stripe_subscription_id is not null;

create index if not exists unlimited_membership_periods_stripe_subscription_idx
  on public.unlimited_membership_periods (stripe_subscription_id)
  where stripe_subscription_id is not null;

-- Backfill conservador de suscripciones históricas ya existentes.
update public.stripe_subscriptions s
   set plan_type = case
     when s.price_id = 'price_1UUizQC3eulgiYPcZJlXMotT' then 'bono_inicial'
     when s.price_id = 'price_1UUiyLC3eulgiYPcAB23SSpg' then 'bono_mensual'
     else s.plan_type
   end
 where s.plan_type is null;

update public.stripe_subscriptions s
   set plan_type = case
     when sp.purchase_type in ('bono_inicial', 'bono_mensual', 'bono_ilimitado')
       then sp.purchase_type
     else 'bono_mensual'
   end
  from public.stripe_purchases sp
 where sp.subscription_id = s.subscription_id
   and s.plan_type is null;

update public.stripe_subscriptions
   set plan_type = 'bono_mensual'
 where plan_type is null;

alter table public.stripe_subscriptions
  drop constraint if exists stripe_subscriptions_plan_type_check;
alter table public.stripe_subscriptions
  add constraint stripe_subscriptions_plan_type_check
  check (plan_type is null or plan_type in ('bono_inicial', 'bono_mensual', 'bono_ilimitado'));

-- 2. Sincronización de suscripción: solo metadatos/estado. NUNCA concede
--    acceso (bono_mensual_activo/fechas de entitlement quedan intactos).
drop function if exists public.stripe_sync_subscription(
  text, text, bigint, uuid, text, text, text, text,
  timestamp with time zone, timestamp with time zone, boolean, boolean, boolean
);

create or replace function public.stripe_sync_subscription(
  p_event_id text,
  p_event_type text,
  p_event_created bigint,
  p_user_id uuid,
  p_subscription_id text,
  p_customer_id text,
  p_price_id text,
  p_plan_type text,
  p_status text,
  p_period_start timestamp with time zone,
  p_period_end timestamp with time zone,
  p_cancel_at_period_end boolean,
  p_entitled boolean,
  p_livemode boolean
) returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_inserted integer;
  v_subscription_updated integer;
  v_profile_updated integer := 0;
  v_account_deletion_pending boolean := false;
begin
  if not coalesce(p_livemode, false) then
    raise exception 'Only LIVE Stripe events are accepted' using errcode = '22023';
  end if;
  if p_event_id is null or p_user_id is null or p_subscription_id is null
    or p_customer_id is null or p_price_id is null or p_status is null then
    raise exception 'Missing subscription identifiers' using errcode = '22023';
  end if;
  if p_plan_type is null or p_plan_type not in ('bono_inicial', 'bono_mensual', 'bono_ilimitado') then
    raise exception 'Unsupported subscription plan type' using errcode = '22023';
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

  insert into public.stripe_customers (user_id, customer_id)
  values (p_user_id, p_customer_id)
  on conflict (user_id) do update
    set customer_id = excluded.customer_id, updated_at = now();

  insert into public.stripe_subscriptions (
    subscription_id, user_id, customer_id, price_id, plan_type, status,
    current_period_start, current_period_end, cancel_at_period_end,
    last_event_created
  ) values (
    p_subscription_id, p_user_id, p_customer_id, p_price_id, p_plan_type, p_status,
    p_period_start, p_period_end, coalesce(p_cancel_at_period_end, false),
    coalesce(p_event_created, 0)
  )
  on conflict (subscription_id) do update
    set user_id = excluded.user_id,
        customer_id = excluded.customer_id,
        price_id = excluded.price_id,
        plan_type = excluded.plan_type,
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

  select coalesce(account_deletion_pending, false)
    into v_account_deletion_pending
    from public.profiles
   where id = p_user_id;
  if not found then
    raise exception 'Profile not found for subscription sync' using errcode = 'P0002';
  end if;

  if v_account_deletion_pending then
    return jsonb_build_object(
      'processed', true,
      'access_granted', false,
      'profile_synced', false,
      'reason', 'account_deletion_pending'
    );
  end if;

  update public.profiles
     set stripe_customer_id = p_customer_id,
         stripe_subscription_id = p_subscription_id,
         stripe_subscription_status = p_status,
         stripe_current_period_start = p_period_start,
         stripe_current_period_end = p_period_end,
         stripe_cancel_at_period_end = coalesce(p_cancel_at_period_end, false),
         stripe_subscription_event_created = coalesce(p_event_created, 0)
   where id = p_user_id
     and coalesce(stripe_subscription_event_created, 0) <= coalesce(p_event_created, 0);
  get diagnostics v_profile_updated = row_count;

  if v_profile_updated <> 1 then
    return jsonb_build_object('processed', false, 'reason', 'stale_profile_event');
  end if;

  return jsonb_build_object(
    'processed', true,
    'access_granted', false,
    'profile_synced', true,
    'plan_type', p_plan_type
  );
end;
$function$;

-- 3. Concesión idempotente de periodo por invoice.paid. Registra el evento,
--    sincroniza estado de suscripción sin tocar entitlement y crea/amplía el
--    periodo pagado (monthly/inicial o unlimited) una sola vez por factura.
create or replace function public.stripe_grant_subscription_invoice(
  p_event_id text,
  p_event_type text,
  p_event_created bigint,
  p_user_id uuid,
  p_subscription_id text,
  p_customer_id text,
  p_price_id text,
  p_plan_type text,
  p_invoice_id text,
  p_amount_paid bigint,
  p_currency text,
  p_period_start timestamp with time zone,
  p_period_end timestamp with time zone,
  p_subscription_status text,
  p_cancel_at_period_end boolean,
  p_livemode boolean
) returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_inserted integer := 0;
  v_profile_updated integer := 0;
  v_account_deletion_pending boolean := false;
  v_membership_month date;
  v_purchased_at timestamptz;
  v_period_id bigint;
  v_period_inserted integer := 0;
  v_period_merged boolean := false;
  v_existing_id bigint;
  v_row_inserted boolean := false;
begin
  if p_livemode is distinct from true then
    raise exception 'Only LIVE Stripe events are accepted' using errcode = '22023';
  end if;
  if p_event_type is distinct from 'invoice.paid' then
    raise exception 'Unsupported Stripe invoice event type' using errcode = '22023';
  end if;
  if nullif(trim(coalesce(p_event_id, '')), '') is null
     or p_user_id is null
     or nullif(trim(coalesce(p_subscription_id, '')), '') is null
     or nullif(trim(coalesce(p_customer_id, '')), '') is null
     or nullif(trim(coalesce(p_price_id, '')), '') is null
     or nullif(trim(coalesce(p_plan_type, '')), '') is null
     or nullif(trim(coalesce(p_invoice_id, '')), '') is null
     or nullif(trim(coalesce(p_subscription_status, '')), '') is null then
    raise exception 'Missing subscription invoice identifiers' using errcode = '22023';
  end if;
  if p_plan_type not in ('bono_inicial', 'bono_mensual', 'bono_ilimitado') then
    raise exception 'Unsupported subscription plan type' using errcode = '22023';
  end if;
  if p_invoice_id not like 'in_%' then
    raise exception 'Invalid Stripe invoice identifier' using errcode = '22023';
  end if;
  if p_amount_paid is null or p_amount_paid <= 0 then
    raise exception 'Subscription invoice is not paid' using errcode = '22023';
  end if;
  if lower(coalesce(p_currency, '')) is distinct from 'eur' then
    raise exception 'Subscription invoice is not EUR' using errcode = '22023';
  end if;
  if p_period_start is null or p_period_end is null
     or p_period_end <= p_period_start
     or p_period_end > p_period_start + interval '370 days' then
    raise exception 'Invalid subscription invoice period' using errcode = '22023';
  end if;

  insert into public.stripe_webhook_events (
    event_id, event_type, livemode, object_id
  ) values (
    p_event_id, p_event_type, true, p_invoice_id
  ) on conflict (event_id) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    return jsonb_build_object('processed', false, 'reason', 'duplicate_event');
  end if;

  select coalesce(account_deletion_pending, false)
    into v_account_deletion_pending
    from public.profiles
   where id = p_user_id;
  if not found then
    raise exception 'Profile not found for invoice grant' using errcode = 'P0002';
  end if;

  insert into public.stripe_customers (user_id, customer_id)
  values (p_user_id, p_customer_id)
  on conflict (user_id) do update
    set customer_id = excluded.customer_id, updated_at = now();

  insert into public.stripe_subscriptions (
    subscription_id, user_id, customer_id, price_id, plan_type, status,
    current_period_start, current_period_end, cancel_at_period_end,
    last_event_created
  ) values (
    p_subscription_id, p_user_id, p_customer_id, p_price_id, p_plan_type, p_subscription_status,
    p_period_start, p_period_end, coalesce(p_cancel_at_period_end, false),
    coalesce(p_event_created, 0)
  )
  on conflict (subscription_id) do update
    set user_id = excluded.user_id,
        customer_id = excluded.customer_id,
        price_id = excluded.price_id,
        plan_type = excluded.plan_type,
        status = excluded.status,
        current_period_start = excluded.current_period_start,
        current_period_end = excluded.current_period_end,
        cancel_at_period_end = excluded.cancel_at_period_end,
        last_event_created = excluded.last_event_created,
        updated_at = now()
    where public.stripe_subscriptions.last_event_created <= excluded.last_event_created;

  if v_account_deletion_pending then
    return jsonb_build_object(
      'processed', true,
      'granted', false,
      'reason', 'account_deletion_pending'
    );
  end if;

  update public.profiles
     set stripe_customer_id = p_customer_id,
         stripe_subscription_id = p_subscription_id,
         stripe_subscription_status = p_subscription_status,
         stripe_current_period_start = p_period_start,
         stripe_current_period_end = p_period_end,
         stripe_cancel_at_period_end = coalesce(p_cancel_at_period_end, false),
         stripe_subscription_event_created = coalesce(p_event_created, 0)
   where id = p_user_id
     and coalesce(stripe_subscription_event_created, 0) <= coalesce(p_event_created, 0);
  get diagnostics v_profile_updated = row_count;

  if exists (
    select 1 from public.monthly_membership_periods where stripe_invoice_id = p_invoice_id
  ) or exists (
    select 1 from public.unlimited_membership_periods where stripe_invoice_id = p_invoice_id
  ) then
    return jsonb_build_object(
      'processed', true,
      'granted', true,
      'already_granted', true,
      'plan_type', p_plan_type,
      'profile_updated', v_profile_updated > 0
    );
  end if;

  v_membership_month := date_trunc('month', p_period_start at time zone 'Europe/Madrid')::date;
  v_purchased_at := case
    when p_event_created is not null and p_event_created > 0 then to_timestamp(p_event_created)
    else timezone('utc', now())
  end;

  if p_plan_type = 'bono_ilimitado' then
    select id into v_existing_id
      from public.unlimited_membership_periods
     where user_id = p_user_id
       and membership_month = v_membership_month
     for update;

    if v_existing_id is not null then
      v_period_merged := true;
      v_period_inserted := 0;
      update public.unlimited_membership_periods
         set starts_at = least(starts_at, p_period_start),
             ends_at = greatest(ends_at, p_period_end),
             stripe_subscription_id = coalesce(stripe_subscription_id, p_subscription_id),
             stripe_invoice_id = coalesce(stripe_invoice_id, p_invoice_id),
             purchased_at = coalesce(purchased_at, v_purchased_at)
       where id = v_existing_id
       returning id into v_period_id;
    else
      insert into public.unlimited_membership_periods (
        user_id, checkout_session_id, membership_month, starts_at, ends_at,
        purchased_at, stripe_subscription_id, stripe_invoice_id
      ) values (
        p_user_id, null, v_membership_month, p_period_start, p_period_end,
        v_purchased_at, p_subscription_id, p_invoice_id
      )
      on conflict (user_id, membership_month) do update
        set starts_at = least(public.unlimited_membership_periods.starts_at, excluded.starts_at),
            ends_at = greatest(public.unlimited_membership_periods.ends_at, excluded.ends_at),
            stripe_subscription_id = coalesce(public.unlimited_membership_periods.stripe_subscription_id, excluded.stripe_subscription_id),
            stripe_invoice_id = coalesce(public.unlimited_membership_periods.stripe_invoice_id, excluded.stripe_invoice_id),
            purchased_at = coalesce(public.unlimited_membership_periods.purchased_at, excluded.purchased_at)
      returning id, (xmax = 0) into v_period_id, v_row_inserted;

      if v_row_inserted then
        v_period_inserted := 1;
        v_period_merged := false;
      else
        v_period_inserted := 0;
        v_period_merged := true;
      end if;
    end if;

    if v_period_inserted > 0 then
      insert into public.bonos_clases_especiales (
        user_id, mes, saldo, origen, checkout_session_id
      ) values (
        p_user_id, v_membership_month, 1, 'bono_ilimitado', null
      )
      on conflict (user_id, mes) do update
        set saldo = greatest(public.bonos_clases_especiales.saldo, 1),
            updated_at = timezone('utc', now());
    end if;

    -- Reconciliación oficial de bono_mensual_activo desde periodos ilimitados.
    perform public.limpiar_meses_caducados();
  else
    -- Periodos legacy ya pagados (p.ej. concedidos por checkout antes de
    -- v18.20) se conservan: si ya existe un periodo solapado del mismo plan,
    -- se vincula a la factura/suscripción en vez de duplicarlo.
    select id into v_existing_id
      from public.monthly_membership_periods
     where user_id = p_user_id
       and plan_type = p_plan_type
       and starts_at < p_period_end
       and ends_at > p_period_start
     order by starts_at desc
     limit 1
     for update;

    if v_existing_id is not null then
      update public.monthly_membership_periods
         set stripe_subscription_id = coalesce(stripe_subscription_id, p_subscription_id),
             stripe_invoice_id = coalesce(stripe_invoice_id, p_invoice_id),
             purchased_at = coalesce(purchased_at, v_purchased_at)
       where id = v_existing_id;
      return jsonb_build_object(
        'processed', true,
        'granted', true,
        'already_granted', true,
        'plan_type', p_plan_type,
        'period_id', v_existing_id,
        'profile_updated', v_profile_updated > 0
      );
    end if;

    insert into public.monthly_membership_periods (
      user_id, checkout_session_id, membership_month, starts_at, ends_at,
      max_classes_per_week, plan_type, purchased_at,
      stripe_subscription_id, stripe_invoice_id
    ) values (
      p_user_id, null, v_membership_month, p_period_start, p_period_end,
      case when p_plan_type = 'bono_inicial' then 1 else 2 end,
      p_plan_type, v_purchased_at, p_subscription_id, p_invoice_id
    )
    on conflict do nothing
    returning id into v_period_id;
    get diagnostics v_period_inserted = row_count;

    if v_period_inserted = 0 then
      if exists (
        select 1 from public.monthly_membership_periods where stripe_invoice_id = p_invoice_id
      ) then
        return jsonb_build_object(
          'processed', true,
          'granted', true,
          'already_granted', true,
          'plan_type', p_plan_type,
          'profile_updated', v_profile_updated > 0
        );
      end if;
      raise exception 'Could not grant monthly subscription period' using errcode = 'P0001';
    end if;
  end if;

  return jsonb_build_object(
    'processed', true,
    'granted', true,
    'already_granted', false,
    'plan_type', p_plan_type,
    'period_id', v_period_id,
    'period_inserted', v_period_inserted > 0,
    'period_merged', v_period_merged,
    'membership_month', v_membership_month,
    'starts_at', p_period_start,
    'ends_at', p_period_end,
    'profile_updated', v_profile_updated > 0
  );
end;
$function$;

-- 4. Registro atómico de cancelación programada desde la Edge Function.
create or replace function public.stripe_record_subscription_cancellation(
  p_user_id uuid,
  p_subscription_id text,
  p_customer_id text,
  p_price_id text,
  p_plan_type text,
  p_status text,
  p_period_start timestamp with time zone,
  p_period_end timestamp with time zone,
  p_cancel_at_period_end boolean
) returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_account_deletion_pending boolean := false;
  v_profile_updated integer := 0;
begin
  if p_user_id is null
     or nullif(trim(coalesce(p_subscription_id, '')), '') is null
     or nullif(trim(coalesce(p_customer_id, '')), '') is null
     or nullif(trim(coalesce(p_price_id, '')), '') is null
     or nullif(trim(coalesce(p_status, '')), '') is null then
    raise exception 'Missing subscription cancellation identifiers' using errcode = '22023';
  end if;
  if p_plan_type is null or p_plan_type not in ('bono_inicial', 'bono_mensual', 'bono_ilimitado') then
    raise exception 'Unsupported subscription plan type' using errcode = '22023';
  end if;

  insert into public.stripe_customers (user_id, customer_id)
  values (p_user_id, p_customer_id)
  on conflict (user_id) do update
    set customer_id = excluded.customer_id, updated_at = now();

  insert into public.stripe_subscriptions (
    subscription_id, user_id, customer_id, price_id, plan_type, status,
    current_period_start, current_period_end, cancel_at_period_end,
    last_event_created
  ) values (
    p_subscription_id, p_user_id, p_customer_id, p_price_id, p_plan_type, p_status,
    p_period_start, p_period_end, coalesce(p_cancel_at_period_end, false), 0
  )
  on conflict (subscription_id) do update
    set customer_id = excluded.customer_id,
        price_id = excluded.price_id,
        plan_type = excluded.plan_type,
        status = excluded.status,
        current_period_start = excluded.current_period_start,
        current_period_end = excluded.current_period_end,
        cancel_at_period_end = excluded.cancel_at_period_end,
        updated_at = now()
    where public.stripe_subscriptions.user_id = excluded.user_id;

  if not exists (
    select 1 from public.stripe_subscriptions
     where subscription_id = p_subscription_id and user_id = p_user_id
  ) then
    raise exception 'Subscription ownership mismatch' using errcode = '42501';
  end if;

  select coalesce(account_deletion_pending, false)
    into v_account_deletion_pending
    from public.profiles
   where id = p_user_id;
  if not found then
    raise exception 'Profile not found for subscription cancellation' using errcode = 'P0002';
  end if;

  if not v_account_deletion_pending then
    update public.profiles
       set stripe_customer_id = p_customer_id,
           stripe_subscription_id = p_subscription_id,
           stripe_subscription_status = p_status,
           stripe_current_period_start = p_period_start,
           stripe_current_period_end = p_period_end,
           stripe_cancel_at_period_end = coalesce(p_cancel_at_period_end, false)
     where id = p_user_id;
    get diagnostics v_profile_updated = row_count;
  end if;

  return jsonb_build_object(
    'ok', true,
    'profile_updated', v_profile_updated > 0,
    'account_deletion_pending', v_account_deletion_pending
  );
end;
$function$;

-- 5. Lectura segura para el perfil: solo la suscripción del usuario autenticado.
create or replace function public.get_my_subscription_status()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_profile_subscription_id text;
  v_subscription public.stripe_subscriptions%rowtype;
begin
  if v_user_id is null then
    return jsonb_build_object('has_subscription', false);
  end if;

  select stripe_subscription_id into v_profile_subscription_id
    from public.profiles
   where id = v_user_id;

  select * into v_subscription
    from public.stripe_subscriptions s
   where s.user_id = v_user_id
     and s.plan_type in ('bono_inicial', 'bono_mensual', 'bono_ilimitado')
   order by
     (s.subscription_id = coalesce(v_profile_subscription_id, '')) desc,
     (s.status in ('active', 'trialing')) desc,
     s.updated_at desc
   limit 1;

  if not found then
    return jsonb_build_object('has_subscription', false);
  end if;

  return jsonb_build_object(
    'has_subscription', true,
    'plan_type', v_subscription.plan_type,
    'status', v_subscription.status,
    'current_period_start', v_subscription.current_period_start,
    'current_period_end', v_subscription.current_period_end,
    'cancel_at_period_end', coalesce(v_subscription.cancel_at_period_end, false),
    'can_cancel', v_subscription.status in ('active', 'trialing')
      and not coalesce(v_subscription.cancel_at_period_end, false)
  );
end;
$function$;

-- 6. Ledger: las renovaciones por invoice.paid (checkout_session_id NULL) se
--    clasifican como compra y usan clave idempotente por factura.
create or replace function public.trg_ledger_monthly_periods_ai()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_res text;
  v_credits integer;
  v_mov text;
  v_key text;
  v_has_paid_reference boolean;
begin
  v_res := case when coalesce(new.plan_type, '') = 'bono_inicial' or coalesce(new.max_classes_per_week, 0) = 1
    then 'bono_inicial' else 'bono_mensual' end;
  v_credits := case when v_res = 'bono_inicial' then 4 else 8 end;
  v_has_paid_reference :=
    nullif(trim(coalesce(new.checkout_session_id, '')), '') is not null
    or nullif(trim(coalesce(new.stripe_invoice_id, '')), '') is not null
    or nullif(trim(coalesce(new.stripe_subscription_id, '')), '') is not null;
  v_mov := case when v_has_paid_reference then 'compra' else 'ajuste_admin' end;
  v_key := case
    when nullif(trim(coalesce(new.checkout_session_id, '')), '') is not null
      then 'monthly_grant:' || new.checkout_session_id
    when nullif(trim(coalesce(new.stripe_invoice_id, '')), '') is not null
      then 'monthly_grant:invoice:' || new.stripe_invoice_id
    when nullif(trim(coalesce(new.stripe_subscription_id, '')), '') is not null
      then 'monthly_grant:sub:' || new.stripe_subscription_id || ':' || new.starts_at::text
    else 'monthly_grant:row:' || new.id::text end;

  perform public.record_credit_ledger(
    new.user_id,
    v_mov,
    v_res,
    v_credits,
    v_credits,
    new.id::text,
    new.checkout_session_id,
    null,
    null,
    v_key,
    jsonb_build_object(
      'membership_month', new.membership_month,
      'starts_at', new.starts_at,
      'ends_at', new.ends_at,
      'stripe_subscription_id', new.stripe_subscription_id,
      'stripe_invoice_id', new.stripe_invoice_id
    )
  );
  return new;
end;
$function$;

create or replace function public.trg_ledger_unlimited_periods_ai()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_mov text;
  v_key text;
  v_has_paid_reference boolean;
begin
  v_has_paid_reference :=
    nullif(trim(coalesce(new.checkout_session_id, '')), '') is not null
    or nullif(trim(coalesce(new.stripe_invoice_id, '')), '') is not null
    or nullif(trim(coalesce(new.stripe_subscription_id, '')), '') is not null;
  v_mov := case when v_has_paid_reference then 'compra' else 'ajuste_admin' end;
  v_key := case
    when nullif(trim(coalesce(new.checkout_session_id, '')), '') is not null
      then 'unlimited_grant:' || new.checkout_session_id
    when nullif(trim(coalesce(new.stripe_invoice_id, '')), '') is not null
      then 'unlimited_grant:invoice:' || new.stripe_invoice_id
    when nullif(trim(coalesce(new.stripe_subscription_id, '')), '') is not null
      then 'unlimited_grant:sub:' || new.stripe_subscription_id || ':' || new.starts_at::text
    else 'unlimited_grant:row:' || new.id::text end;

  perform public.record_credit_ledger(
    new.user_id,
    v_mov,
    'bono_ilimitado',
    1,
    1,
    new.id::text,
    new.checkout_session_id,
    null,
    null,
    v_key,
    jsonb_build_object(
      'membership_month', new.membership_month,
      'starts_at', new.starts_at,
      'ends_at', new.ends_at,
      'stripe_subscription_id', new.stripe_subscription_id,
      'stripe_invoice_id', new.stripe_invoice_id
    )
  );
  return new;
end;
$function$;

-- 7. stripe_fulfill_checkout: checkout de SUSCRIPCION (bono_inicial/mensual/ilimitado
--    recurrente) solo registra la compra; el periodo se concede en invoice.paid
--    (stripe_grant_subscription_invoice). Los pagos unicos no cambian.
CREATE OR REPLACE FUNCTION public.stripe_fulfill_checkout(p_event_id text, p_event_type text, p_event_created bigint, p_checkout_session_id text, p_user_id uuid, p_is_guest boolean, p_purchase_type text, p_price_id text, p_payment_intent_id text, p_subscription_id text, p_customer_id text, p_amount_total bigint, p_currency text, p_payment_status text, p_membership_month text, p_period_start timestamp with time zone, p_period_end timestamp with time zone, p_subscription_status text, p_cancel_at_period_end boolean, p_livemode boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_type text;
  v_effective_type text;
  v_effective_event_id text;
  v_credits integer;
  v_pack_type text;
  v_purchased_at timestamptz;
  v_expires_at timestamptz;
  v_membership_month date;
  v_membership_start timestamptz;
  v_membership_end timestamptz;
  v_inserted integer := 0;
  v_pack_inserted integer := 0;
  v_period_inserted integer := 0;
  v_bonus_inserted integer := 0;
  v_ledger_inserted integer := 0;
  v_manual_linked integer := 0;
  v_existing public.stripe_purchases%ROWTYPE;
  v_account_deletion_pending boolean;
  v_consultation_type text;
  v_consultation_quantity integer := 1;
  v_target_month date;
  v_is_consultation boolean := false;
  v_is_group boolean := false;
  v_is_nutrition boolean := false;
  v_is_workshop boolean := false;
  v_is_dynamic boolean := false;
  v_is_subscription_checkout boolean := false;
  v_skip_entitlement boolean := false;
BEGIN
  IF p_livemode IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Only LIVE Stripe events are accepted' USING errcode = '22023';
  END IF;
  IF p_event_type IS DISTINCT FROM 'checkout.session.completed' THEN
    RAISE EXCEPTION 'Unsupported Stripe event type' USING errcode = '22023';
  END IF;
  IF nullif(trim(p_checkout_session_id), '') IS NULL
     OR nullif(trim(p_price_id), '') IS NULL THEN
    RAISE EXCEPTION 'Missing Stripe identifiers' USING errcode = '22023';
  END IF;
  IF p_payment_status IS DISTINCT FROM 'paid'
     OR lower(coalesce(p_currency, '')) IS DISTINCT FROM 'eur' THEN
    RAISE EXCEPTION 'Checkout is not a paid EUR session' USING errcode = '22023';
  END IF;

  v_effective_event_id := coalesce(nullif(trim(p_event_id), ''), 'evt_' || p_checkout_session_id);

  v_type := lower(trim(coalesce(p_purchase_type, '')));
  IF v_type IN ('promo_50', 'promo') THEN
    v_type := 'promo_50_clase';
  ELSIF v_type = 'prod_vvkt3c71eaujmt' THEN
    v_type := 'bono_mensual';
  ELSIF v_type = 'prod_vvku2penya08qe' THEN
    v_type := 'bono_inicial';
  ELSIF v_type = 'prod_vdmmlmsggmebt' THEN
    v_type := 'bono_grupal';
  END IF;

  v_credits := CASE
    WHEN v_type IN ('clase_suelta', 'promo_50_clase') THEN 1
    WHEN v_type = 'pack_4' THEN 4
    WHEN v_type = 'pack_6' THEN 6
    WHEN v_type = 'pack_10' THEN 10
    ELSE null
  END;

  v_pack_type := CASE WHEN v_type = 'promo_50_clase' THEN 'clase_suelta' ELSE v_type END;

  v_is_consultation := v_type IN (
    'miriam_psico_individual_1a', 'miriam_psico_individual_sig',
    'miriam_psico_pareja_1a', 'miriam_psico_pareja_sig',
    'silvia_ayurveda_1a', 'silvia_ayurveda_sig',
    'silvia_ayurveda_bono3', 'silvia_ayurveda_bono6',
    'isabel_pni_1a', 'isabel_pni_sig'
  );
  v_is_group := v_type IN (
    'miriam_psico_grupal', 'miriam_grupo_terapeutico', 'miriam_grupo_autoayuda',
    'bono_grupal', 'bonos_grupos'
  );
  v_is_nutrition := v_type LIKE 'silvia_ayurveda%';
  v_is_workshop := v_type IN ('taller_intro_power_vinyasa', 'taller_35', 'taller_25', 'taller')
    OR v_type LIKE '%taller%'
    OR v_type = 'prod_vcurmnswezmxrl'; -- Taller de formación (10 €)
  v_is_dynamic := v_type LIKE 'prod_%' OR v_type LIKE 'price_%';

  IF NOT (
    v_type IN (
      'clase_suelta', 'pack_4', 'pack_6', 'pack_10', 'promo_50_clase',
      'bono_ilimitado', 'bono_mensual', 'bono_inicial', 'clase_especial',
      'miriam_psico_individual_1a', 'miriam_psico_individual_sig',
      'miriam_psico_pareja_1a', 'miriam_psico_pareja_sig',
      'silvia_ayurveda_1a', 'silvia_ayurveda_sig',
      'silvia_ayurveda_bono3', 'silvia_ayurveda_bono6',
      'isabel_pni_1a', 'isabel_pni_sig'
    )
    OR v_is_group OR v_is_workshop OR v_is_dynamic
  ) THEN
    RAISE EXCEPTION 'Unsupported purchase type: %', v_type USING errcode = '22023';
  END IF;

  IF v_type = 'clase_suelta' AND p_amount_total IS DISTINCT FROM 1500 THEN
    RAISE EXCEPTION 'Invalid single-class amount' USING errcode = '22023';
  ELSIF v_type = 'promo_50_clase' AND p_amount_total IS DISTINCT FROM 750 THEN
    RAISE EXCEPTION 'Invalid promo single-class amount' USING errcode = '22023';
  ELSIF v_type = 'pack_4' AND p_amount_total IS DISTINCT FROM 5000 THEN
    RAISE EXCEPTION 'Invalid four-class pack amount' USING errcode = '22023';
  ELSIF v_type = 'pack_6' AND p_amount_total IS DISTINCT FROM 6500 THEN
    RAISE EXCEPTION 'Invalid six-class pack amount' USING errcode = '22023';
  ELSIF v_type = 'pack_10' AND p_amount_total IS DISTINCT FROM 9500 THEN
    RAISE EXCEPTION 'Invalid ten-class pack amount' USING errcode = '22023';
  ELSIF v_type = 'bono_ilimitado' AND p_amount_total IS DISTINCT FROM 9000 THEN
    RAISE EXCEPTION 'Invalid unlimited-membership amount' USING errcode = '22023';
  ELSIF v_type = 'bono_mensual' AND p_amount_total NOT IN (6500, 9000) THEN
    RAISE EXCEPTION 'Invalid monthly-membership amount: expected 65.00 or 90.00 EUR' USING errcode = '22023';
  ELSIF v_type = 'bono_inicial' AND p_amount_total IS DISTINCT FROM 4000 THEN
    RAISE EXCEPTION 'Invalid initial-membership amount: expected 40.00 EUR' USING errcode = '22023';
  ELSIF v_type = 'clase_especial' AND p_amount_total IS DISTINCT FROM 2000 THEN
    RAISE EXCEPTION 'Invalid special class amount: expected 20.00 EUR' USING errcode = '22023';
  ELSIF (v_is_consultation OR v_is_group OR v_is_workshop OR v_is_dynamic)
        AND (p_amount_total IS NULL OR p_amount_total <= 0) THEN
    RAISE EXCEPTION 'Invalid purchase amount' USING errcode = '22023';
  END IF;

  IF p_is_guest THEN
    IF p_user_id IS NOT NULL THEN
      RAISE EXCEPTION 'Guest purchases must not reference a user ID' USING errcode = '22023';
    END IF;
    IF NOT (
      v_type IN ('clase_suelta', 'promo_50_clase', 'clase_especial')
      OR v_is_consultation OR v_is_group OR v_is_workshop OR v_is_dynamic
    ) THEN
      RAISE EXCEPTION 'Guest purchases cannot receive membership balances' USING errcode = '22023';
    END IF;
  ELSE
    IF p_user_id IS NULL THEN
      RAISE EXCEPTION 'Non-guest purchases require a user ID' USING errcode = '22023';
    END IF;
    SELECT coalesce(account_deletion_requested_at IS NOT NULL, false)
      INTO v_account_deletion_pending
      FROM public.profiles WHERE id = p_user_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Profile not found' USING errcode = 'P0002';
    END IF;
    IF v_account_deletion_pending THEN
      -- Suscripcion recurrente: se registra la compra (trazabilidad) pero NO se
      -- concede periodo; invoice.paid tampoco concedera con eliminacion pendiente.
      IF v_type IN ('bono_ilimitado', 'bono_mensual', 'bono_inicial')
         AND nullif(trim(coalesce(p_subscription_id, '')), '') IS NOT NULL THEN
        v_skip_entitlement := true;
        v_is_subscription_checkout := true;
      ELSE
        RAISE EXCEPTION 'Cannot fulfill purchases for accounts pending deletion' USING errcode = '22023';
      END IF;
    END IF;
  END IF;

  -- Checkout de suscripcion Stripe (modo subscription): el acceso se concede
  -- SOLO tras invoice.paid. Aqui se registra stripe_purchases y nada mas.
  v_is_subscription_checkout := v_is_subscription_checkout
    OR (nullif(trim(coalesce(p_subscription_id, '')), '') IS NOT NULL
        AND v_type IN ('bono_ilimitado', 'bono_mensual', 'bono_inicial'));

  IF p_event_created IS NOT NULL AND p_event_created > 0 THEN
    v_purchased_at := to_timestamp(p_event_created);
  ELSE
    v_purchased_at := timezone('utc', now());
  END IF;

  IF v_type IN ('bono_ilimitado', 'bono_mensual', 'bono_inicial') THEN
    v_membership_month := date_trunc('month', v_purchased_at AT TIME ZONE 'Europe/Madrid')::date;
    v_membership_start := v_purchased_at;
    v_membership_end := v_purchased_at + interval '30 days';
  ELSIF v_type = 'clase_especial' THEN
    IF nullif(trim(coalesce(p_membership_month, '')), '') IS NOT NULL
       AND trim(p_membership_month) ~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
      v_membership_month := (trim(p_membership_month) || '-01')::date;
    ELSE
      v_membership_month := date_trunc('month', timezone('Europe/Madrid', now()))::date;
    END IF;
    v_membership_start := (v_membership_month::text || ' 00:00:00 Europe/Madrid')::timestamptz;
    v_membership_end := ((v_membership_month + interval '1 month')::date::text || ' 00:00:00 Europe/Madrid')::timestamptz;
  END IF;

  INSERT INTO public.stripe_webhook_events (
    event_id, event_type, livemode, checkout_session_id, object_id
  ) VALUES (
    v_effective_event_id, p_event_type, true, p_checkout_session_id,
    coalesce(p_subscription_id, p_payment_intent_id, p_checkout_session_id)
  )
  ON CONFLICT (event_id) DO NOTHING;

  INSERT INTO public.stripe_purchases (
    checkout_session_id, stripe_event_id, user_id, is_guest, purchase_type,
    price_id, payment_intent_id, subscription_id, customer_id,
    amount_total, currency, payment_status, membership_month,
    fulfilled_at, created_at, updated_at
  ) VALUES (
    p_checkout_session_id, v_effective_event_id, p_user_id, p_is_guest, v_type,
    p_price_id, p_payment_intent_id, p_subscription_id, p_customer_id,
    p_amount_total, lower(p_currency), p_payment_status, v_membership_month,
    timezone('utc', now()), timezone('utc', now()), timezone('utc', now())
  )
  ON CONFLICT (checkout_session_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  IF v_inserted = 0 THEN
    SELECT * INTO v_existing
      FROM public.stripe_purchases WHERE checkout_session_id = p_checkout_session_id;
    IF v_existing.checkout_session_id IS NULL THEN
      RAISE EXCEPTION 'Could not load existing purchase' USING errcode = 'P0001';
    END IF;
    v_purchased_at := coalesce(v_existing.fulfilled_at, v_existing.created_at, v_purchased_at);
  END IF;

  IF p_is_guest THEN
    NULL;
  ELSE
    IF v_credits IS NOT NULL THEN
      v_expires_at := v_purchased_at + interval '60 days';
      INSERT INTO public.class_credit_packs (
        user_id, checkout_session_id, pack_type, credits_total,
        credits_remaining, purchased_at, starts_at, expires_at
      ) VALUES (
        p_user_id, p_checkout_session_id, v_pack_type, v_credits,
        v_credits, v_purchased_at, v_purchased_at, v_expires_at
      )
      ON CONFLICT (checkout_session_id) DO NOTHING;
      GET DIAGNOSTICS v_pack_inserted = ROW_COUNT;

      IF v_pack_inserted > 0 THEN
        UPDATE public.profiles
           SET bonos = (
                 SELECT coalesce(sum(credits_remaining), 0)::integer
                   FROM public.class_credit_packs
                  WHERE user_id = p_user_id AND expires_at > timezone('utc', now())
               ),
               stripe_customer_id = coalesce(p_customer_id, stripe_customer_id),
               updated_at = timezone('utc', now())
         WHERE id = p_user_id;
      ELSE
        UPDATE public.profiles
           SET stripe_customer_id = coalesce(p_customer_id, stripe_customer_id),
               updated_at = timezone('utc', now())
         WHERE id = p_user_id;
      END IF;

    ELSIF v_is_subscription_checkout OR v_skip_entitlement THEN
      -- Diferido a invoice.paid (o suprimido por eliminacion pendiente):
      -- solo se persiste el cliente Stripe; sin periodo ni bono especial.
      UPDATE public.profiles
         SET stripe_customer_id = coalesce(p_customer_id, stripe_customer_id),
             updated_at = timezone('utc', now())
       WHERE id = p_user_id;

    ELSIF v_type = 'bono_ilimitado' THEN
      INSERT INTO public.unlimited_membership_periods (
        user_id, checkout_session_id, membership_month, starts_at, ends_at, purchased_at
      ) VALUES (
        p_user_id, p_checkout_session_id, v_membership_month,
        v_membership_start, v_membership_end, v_purchased_at
      )
      ON CONFLICT DO NOTHING;
      GET DIAGNOSTICS v_period_inserted = ROW_COUNT;

      IF v_period_inserted > 0 THEN
        UPDATE public.profiles
           SET bono_mensual_activo = true,
               bono_mensual_inicio = v_membership_start,
               bono_mensual_fin = v_membership_end,
               stripe_customer_id = coalesce(p_customer_id, stripe_customer_id),
               updated_at = timezone('utc', now())
         WHERE id = p_user_id
           AND (bono_mensual_fin IS NULL OR bono_mensual_fin < v_membership_end);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM public.bonos_clases_especiales
         WHERE checkout_session_id = p_checkout_session_id
      ) THEN
        INSERT INTO public.bonos_clases_especiales (
          user_id, mes, saldo, origen, checkout_session_id
        ) VALUES (
          p_user_id, v_membership_month, 1, 'bono_ilimitado', p_checkout_session_id
        )
        ON CONFLICT (user_id, mes) DO UPDATE
           SET saldo = GREATEST(public.bonos_clases_especiales.saldo, 1),
               checkout_session_id = coalesce(
                 public.bonos_clases_especiales.checkout_session_id, EXCLUDED.checkout_session_id
               ),
               updated_at = timezone('utc', now());
      END IF;

      UPDATE public.profiles
         SET stripe_customer_id = coalesce(p_customer_id, stripe_customer_id),
             updated_at = timezone('utc', now())
       WHERE id = p_user_id;

    ELSIF v_type IN ('bono_mensual', 'bono_inicial') THEN
      -- NUEVO: si el bono ya se asignó a mano hoy para este mismo cobro, vincular
      -- ese periodo en vez de crear uno duplicado.
      UPDATE public.monthly_membership_periods mp
         SET checkout_session_id = p_checkout_session_id,
             purchased_at = v_purchased_at,
             membership_month = v_membership_month
       WHERE mp.id = (
         SELECT mp2.id
           FROM public.monthly_membership_periods mp2
          WHERE mp2.user_id = p_user_id
            AND mp2.plan_type = v_type
            AND mp2.checkout_session_id IS NULL
            AND (mp2.starts_at AT TIME ZONE 'Europe/Madrid')::date
                = (v_purchased_at AT TIME ZONE 'Europe/Madrid')::date
            AND mp2.ends_at > timezone('utc', now())
          ORDER BY mp2.id
          LIMIT 1
       );
      GET DIAGNOSTICS v_manual_linked = ROW_COUNT;

      INSERT INTO public.monthly_membership_periods (
        user_id, checkout_session_id, membership_month, starts_at, ends_at,
        max_classes_per_week, plan_type, purchased_at
      ) VALUES (
        p_user_id, p_checkout_session_id, v_membership_month,
        v_membership_start, v_membership_end,
        CASE WHEN v_type = 'bono_inicial' THEN 1 ELSE 2 END,
        v_type, v_purchased_at
      )
      ON CONFLICT (checkout_session_id) DO NOTHING;
      GET DIAGNOSTICS v_period_inserted = ROW_COUNT;

      UPDATE public.profiles
         SET stripe_customer_id = coalesce(p_customer_id, stripe_customer_id),
             updated_at = timezone('utc', now())
       WHERE id = p_user_id;

    ELSIF v_type = 'clase_especial' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.bonos_clases_especiales
         WHERE checkout_session_id = p_checkout_session_id
      ) THEN
        INSERT INTO public.bonos_clases_especiales (
          user_id, mes, saldo, origen, checkout_session_id
        ) VALUES (
          p_user_id,
          coalesce(v_membership_month, date_trunc('month', timezone('Europe/Madrid', now()))::date),
          1, 'compra_stripe', p_checkout_session_id
        )
        ON CONFLICT (user_id, mes) DO UPDATE
           SET saldo = GREATEST(public.bonos_clases_especiales.saldo, 1) + 1,
               origen = CASE
                 WHEN public.bonos_clases_especiales.origen = 'bono_ilimitado'
                   THEN public.bonos_clases_especiales.origen
                 ELSE EXCLUDED.origen
               END,
               checkout_session_id = coalesce(
                 public.bonos_clases_especiales.checkout_session_id, EXCLUDED.checkout_session_id
               ),
               updated_at = timezone('utc', now());
      END IF;
      UPDATE public.profiles
         SET stripe_customer_id = coalesce(p_customer_id, stripe_customer_id),
             updated_at = timezone('utc', now())
       WHERE id = p_user_id;

    ELSIF v_is_consultation OR v_is_group THEN
      v_consultation_type := CASE
        WHEN v_is_group THEN 'grupal'
        WHEN v_is_nutrition THEN 'nutricion'
        ELSE 'psicologia'
      END;
      v_consultation_quantity := CASE
        WHEN v_type = 'silvia_ayurveda_bono3' THEN 3
        WHEN v_type = 'silvia_ayurveda_bono6' THEN 6
        ELSE 1
      END;

      INSERT INTO public.consultation_purchases (
        checkout_session_id, user_id, consultation_type, quantity,
        price_id, amount_total, currency, purchased_at, created_at
      ) VALUES (
        p_checkout_session_id, p_user_id, v_consultation_type,
        v_consultation_quantity, p_price_id, p_amount_total, lower(p_currency),
        v_purchased_at, timezone('utc', now())
      )
      ON CONFLICT (checkout_session_id) DO NOTHING;
      GET DIAGNOSTICS v_ledger_inserted = ROW_COUNT;

      IF v_ledger_inserted > 0 THEN
        IF v_is_group THEN
          UPDATE public.profiles
             SET saldo_grupal = coalesce(saldo_grupal, 0) + v_consultation_quantity,
                 stripe_customer_id = coalesce(p_customer_id, stripe_customer_id),
                 updated_at = timezone('utc', now())
           WHERE id = p_user_id;
        ELSIF v_is_nutrition THEN
          UPDATE public.profiles
             SET saldo_nutricion = coalesce(saldo_nutricion, 0) + v_consultation_quantity,
                 stripe_customer_id = coalesce(p_customer_id, stripe_customer_id),
                 updated_at = timezone('utc', now())
           WHERE id = p_user_id;
        ELSE
          UPDATE public.profiles
             SET saldo_psicologia = coalesce(saldo_psicologia, 0) + v_consultation_quantity,
                 stripe_customer_id = coalesce(p_customer_id, stripe_customer_id),
                 updated_at = timezone('utc', now())
           WHERE id = p_user_id;
        END IF;
      ELSE
        UPDATE public.profiles
           SET stripe_customer_id = coalesce(p_customer_id, stripe_customer_id),
               updated_at = timezone('utc', now())
         WHERE id = p_user_id;
      END IF;

    ELSIF v_is_workshop OR v_is_dynamic THEN
      UPDATE public.profiles
         SET stripe_customer_id = coalesce(p_customer_id, stripe_customer_id),
             updated_at = timezone('utc', now())
       WHERE id = p_user_id;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'status', CASE WHEN v_inserted = 0 THEN 'already_processed' ELSE 'fulfilled' END,
    'purchase_id', p_checkout_session_id,
    'user_id', p_user_id,
    'is_guest', p_is_guest,
    'purchase_type', v_type,
    'manual_period_linked', v_manual_linked > 0,
    'period_created', v_period_inserted > 0,
    'subscription_deferred', v_is_subscription_checkout,
    'access_granted', NOT (v_is_subscription_checkout OR v_skip_entitlement)
  );
END;
$function$

-- 8. Permisos: RPCs privilegiadas solo service_role; lectura de estado solo authenticated.
revoke all on function public.stripe_sync_subscription(text, text, bigint, uuid, text, text, text, text, timestamp with time zone, timestamp with time zone, boolean, boolean, boolean) from public, anon, authenticated;
grant execute on function public.stripe_sync_subscription(text, text, bigint, uuid, text, text, text, text, timestamp with time zone, timestamp with time zone, boolean, boolean, boolean) to service_role;

revoke all on function public.stripe_grant_subscription_invoice(text, text, bigint, uuid, text, text, text, text, text, bigint, text, timestamp with time zone, timestamp with time zone, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.stripe_grant_subscription_invoice(text, text, bigint, uuid, text, text, text, text, text, bigint, text, timestamp with time zone, timestamp with time zone, text, boolean, boolean) to service_role;

revoke all on function public.stripe_record_subscription_cancellation(uuid, text, text, text, text, text, timestamp with time zone, timestamp with time zone, boolean) from public, anon, authenticated;
grant execute on function public.stripe_record_subscription_cancellation(uuid, text, text, text, text, text, timestamp with time zone, timestamp with time zone, boolean) to service_role;

revoke all on function public.stripe_fulfill_checkout(text, text, bigint, text, uuid, boolean, text, text, text, text, text, bigint, text, text, text, timestamp with time zone, timestamp with time zone, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.stripe_fulfill_checkout(text, text, bigint, text, uuid, boolean, text, text, text, text, text, bigint, text, text, text, timestamp with time zone, timestamp with time zone, text, boolean, boolean) to service_role;

revoke all on function public.get_my_subscription_status() from public, anon;
grant execute on function public.get_my_subscription_status() to authenticated;

commit;
