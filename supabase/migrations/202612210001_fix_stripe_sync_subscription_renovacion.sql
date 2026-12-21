-- Migration: 202612210001_fix_stripe_sync_subscription_renovacion.sql
-- Fecha: 21 dic 2026 — incidencia renovaciones Bono Inicial 18 dic (Irene Piqueras / Olga Ortiz)
--
-- Diagnóstico:
-- 1. La migración 20261217124537 (fix_bonos_ilimitados_duplicados_20261217)
--    recreó public.stripe_sync_subscription volviendo a exigir únicamente
--    p_event_type = 'invoice.paid' para crear periodos en renovación.
-- 2. El webhook de Stripe del proyecto no registra eventos invoice.paid en
--    renovaciones, solo customer.subscription.updated al avanzar el ciclo.
-- 3. El 18 dic 2026 renovaron automáticamente las suscripciones legacy de
--    Bono Inicial de Irene Piqueras García (sub_1Ud4KeC3eulgiYPcl1pGVD1r) y
--    Olga Ortiz Paños (sub_1UdCXiC3eulgiYPcQtnIk7oY): Stripe cobró 40 € y
--    actualizó stripe_subscriptions, pero no se creó ningún registro en
--    monthly_membership_periods, dejando sus clases inactivas en la web.
--
-- Arreglo:
-- A. Restaurar la creación de periodos ante customer.subscription.updated con
--    derecho (active/trialing) y renovación activa (cancel_at_period_end=false),
--    conservando intactas las protecciones de 20261217124537 (bono_mensual_activo
--    gobernado únicamente por unlimited_membership_periods y mapeo estricto de
--    price_id a bono_inicial / bono_mensual).
-- B. Regularizar de forma idempotente cualquier suscripción activa vigente sin
--    periodo en monthly_membership_periods (Irene Piqueras y Olga Ortiz).

CREATE OR REPLACE FUNCTION public.stripe_sync_subscription(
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
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inserted integer;
  v_subscription_updated integer;
  v_profile_updated integer;
  v_period_created boolean := false;
  v_month date;
  v_unlimited_updated integer;
  v_effective_type text;
  v_has_real_unlimited boolean := false;
  v_real_unlim_start timestamptz;
  v_real_unlim_end timestamptz;
BEGIN
  IF p_livemode IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Only LIVE Stripe events are accepted' USING errcode = '22023';
  END IF;
  IF nullif(trim(p_event_id), '') IS NULL OR p_user_id IS NULL
    OR nullif(trim(p_subscription_id), '') IS NULL
    OR nullif(trim(p_customer_id), '') IS NULL
    OR nullif(trim(p_price_id), '') IS NULL
    OR nullif(trim(p_status), '') IS NULL
    OR p_event_created IS NULL OR p_event_created <= 0
    OR p_period_start IS NULL OR p_period_end IS NULL
    OR p_period_end <= p_period_start
    OR p_entitled IS NULL
    OR coalesce(p_purchase_type, '') NOT IN ('bono_inicial', 'bono_mensual', 'bono_ilimitado')
    OR p_event_type IS NULL OR p_event_type NOT IN (
      'invoice.paid',
      'invoice.payment_failed',
      'customer.subscription.updated',
      'customer.subscription.deleted'
    ) THEN
    RAISE EXCEPTION 'Missing subscription identifiers' USING errcode = '22023';
  END IF;

  v_effective_type := CASE
    WHEN p_price_id = 'price_1UUizQC3eulgiYPcZJlXMotT' THEN 'bono_inicial'
    WHEN p_price_id = 'price_1UUiyLC3eulgiYPcAB23SSpg' THEN 'bono_mensual'
    ELSE p_purchase_type
  END;

  INSERT INTO public.stripe_webhook_events (
    event_id, event_type, livemode, object_id
  ) VALUES (
    p_event_id, p_event_type, true, p_subscription_id
  ) ON CONFLICT (event_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN
    RETURN jsonb_build_object('processed', false, 'reason', 'duplicate_event');
  END IF;

  INSERT INTO public.stripe_subscriptions (
    subscription_id, user_id, customer_id, price_id, status,
    current_period_start, current_period_end, cancel_at_period_end,
    last_event_created
  ) VALUES (
    p_subscription_id, p_user_id, p_customer_id, p_price_id, p_status,
    p_period_start, p_period_end, coalesce(p_cancel_at_period_end, false),
    p_event_created
  )
  ON CONFLICT (subscription_id) DO UPDATE
    SET user_id = EXCLUDED.user_id,
        customer_id = EXCLUDED.customer_id,
        price_id = EXCLUDED.price_id,
        status = EXCLUDED.status,
        current_period_start = EXCLUDED.current_period_start,
        current_period_end = EXCLUDED.current_period_end,
        cancel_at_period_end = EXCLUDED.cancel_at_period_end,
        last_event_created = EXCLUDED.last_event_created,
        updated_at = now()
    WHERE public.stripe_subscriptions.last_event_created <= EXCLUDED.last_event_created;
  GET DIAGNOSTICS v_subscription_updated = ROW_COUNT;

  IF v_subscription_updated = 0 THEN
    RETURN jsonb_build_object('processed', false, 'reason', 'stale_event');
  END IF;

  INSERT INTO public.stripe_customers (user_id, customer_id)
  VALUES (p_user_id, p_customer_id)
  ON CONFLICT (user_id) DO UPDATE
    SET customer_id = EXCLUDED.customer_id, updated_at = now();

  -- Renovación pagada: el webhook de Stripe en este proyecto registra
  -- customer.subscription.updated (no invoice.paid) en las renovaciones.
  -- Solo creamos periodo si tiene derecho (active/trialing) y o bien es
  -- invoice.paid o bien es subscription.updated con renovación activa
  -- (cancel_at_period_end = false), protegido por solape >50%.
  IF p_entitled
     AND (
       p_event_type = 'invoice.paid'
       OR (
         p_event_type = 'customer.subscription.updated'
         AND coalesce(p_cancel_at_period_end, false) = false
       )
     ) THEN
    IF v_effective_type IN ('bono_mensual', 'bono_inicial') THEN
      IF NOT EXISTS (
        SELECT 1
          FROM public.monthly_membership_periods
         WHERE user_id = p_user_id
           AND plan_type = v_effective_type
           AND starts_at < p_period_end
           AND ends_at > p_period_start
           AND extract(epoch FROM least(ends_at, p_period_end) - greatest(starts_at, p_period_start))
             > extract(epoch FROM (p_period_end - p_period_start)) / 2
      ) THEN
        INSERT INTO public.monthly_membership_periods (
          user_id, checkout_session_id, membership_month, starts_at, ends_at,
          max_classes_per_week, plan_type, purchased_at
        ) VALUES (
          p_user_id, NULL,
          date_trunc('month', p_period_start AT TIME ZONE 'Europe/Madrid')::date,
          p_period_start, p_period_end,
          CASE WHEN v_effective_type = 'bono_inicial' THEN 1 ELSE 2 END,
          v_effective_type, to_timestamp(p_event_created)
        );
        v_period_created := true;
      END IF;
    ELSIF v_effective_type = 'bono_ilimitado' THEN
      v_month := date_trunc('month', p_period_start AT TIME ZONE 'Europe/Madrid')::date;
      INSERT INTO public.unlimited_membership_periods (
        user_id, checkout_session_id, membership_month, starts_at, ends_at, purchased_at
      ) VALUES (
        p_user_id, NULL, v_month, p_period_start, p_period_end, to_timestamp(p_event_created)
      )
      ON CONFLICT (user_id, membership_month) DO UPDATE
        SET starts_at = least(public.unlimited_membership_periods.starts_at, EXCLUDED.starts_at),
            ends_at = greatest(public.unlimited_membership_periods.ends_at, EXCLUDED.ends_at),
            purchased_at = coalesce(public.unlimited_membership_periods.purchased_at, EXCLUDED.purchased_at);
      GET DIAGNOSTICS v_unlimited_updated = ROW_COUNT;
      v_period_created := v_unlimited_updated > 0;

      INSERT INTO public.bonos_clases_especiales (
        user_id, mes, saldo, origen, checkout_session_id
      ) VALUES (
        p_user_id, v_month, 1, 'bono_ilimitado', NULL
      )
      ON CONFLICT (user_id, mes) DO UPDATE
        SET saldo = greatest(public.bonos_clases_especiales.saldo, 1),
            origen = 'bono_ilimitado',
            updated_at = now();
    END IF;
  END IF;

  SELECT count(*) > 0, min(starts_at), max(ends_at)
    INTO v_has_real_unlimited, v_real_unlim_start, v_real_unlim_end
    FROM public.unlimited_membership_periods
   WHERE user_id = p_user_id
     AND ends_at > now();

  UPDATE public.profiles
     SET bono_mensual_activo = v_has_real_unlimited,
         bono_mensual_inicio = CASE WHEN v_has_real_unlimited THEN v_real_unlim_start ELSE NULL END,
         bono_mensual_fin = CASE WHEN v_has_real_unlimited THEN v_real_unlim_end ELSE NULL END,
         stripe_customer_id = p_customer_id,
         stripe_subscription_id = p_subscription_id,
         stripe_subscription_status = p_status,
         stripe_current_period_start = p_period_start,
         stripe_current_period_end = p_period_end,
         stripe_cancel_at_period_end = coalesce(p_cancel_at_period_end, false),
         stripe_subscription_event_created = p_event_created
   WHERE id = p_user_id
     AND coalesce(stripe_subscription_event_created, 0) <= p_event_created;
  GET DIAGNOSTICS v_profile_updated = ROW_COUNT;

  IF v_profile_updated <> 1 THEN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
      RAISE EXCEPTION 'Profile not found for subscription sync' USING errcode = 'P0002';
    END IF;
    RETURN jsonb_build_object(
      'processed', false,
      'reason', 'stale_profile_event',
      'purchase_type', v_effective_type,
      'period_created', v_period_created
    );
  END IF;

  RETURN jsonb_build_object(
    'processed', true,
    'entitled', p_entitled,
    'purchase_type', v_effective_type,
    'period_created', v_period_created
  );
END;
$$;

REVOKE ALL ON FUNCTION public.stripe_sync_subscription(
  text, text, bigint, uuid, text, text, text, text,
  timestamptz, timestamptz, boolean, text, boolean, boolean
) FROM public, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.stripe_sync_subscription(
  text, text, bigint, uuid, text, text, text, text,
  timestamptz, timestamptz, boolean, text, boolean, boolean
) TO service_role;

-- Regularización idempotente: crear periodo vigente para suscripciones
-- activas de Bono Inicial / Bono Mensual cobradas sin fila de periodo
-- (Irene Piqueras García y Olga Ortiz Paños, renovadas el 18 dic 2026).
INSERT INTO public.monthly_membership_periods (
  user_id, checkout_session_id, membership_month, starts_at, ends_at,
  max_classes_per_week, plan_type, purchased_at
)
SELECT
  s.user_id,
  NULL,
  date_trunc('month', s.current_period_start AT TIME ZONE 'Europe/Madrid')::date,
  s.current_period_start,
  s.current_period_end,
  CASE WHEN s.price_id = 'price_1UUizQC3eulgiYPcZJlXMotT' THEN 1 ELSE 2 END,
  CASE WHEN s.price_id = 'price_1UUizQC3eulgiYPcZJlXMotT' THEN 'bono_inicial' ELSE 'bono_mensual' END,
  s.current_period_start
FROM public.stripe_subscriptions s
WHERE s.status IN ('active', 'trialing')
  AND s.current_period_end > now()
  AND s.price_id IN ('price_1UUizQC3eulgiYPcZJlXMotT', 'price_1UUiyLC3eulgiYPcAB23SSpg')
  AND NOT EXISTS (
    SELECT 1
      FROM public.monthly_membership_periods m
     WHERE m.user_id = s.user_id
       AND m.plan_type = (CASE WHEN s.price_id = 'price_1UUizQC3eulgiYPcZJlXMotT' THEN 'bono_inicial' ELSE 'bono_mensual' END)
       AND m.starts_at < s.current_period_end
       AND m.ends_at > s.current_period_start
       AND extract(epoch FROM least(m.ends_at, s.current_period_end) - greatest(m.starts_at, s.current_period_start))
         > extract(epoch FROM (s.current_period_end - s.current_period_start)) / 2
  );
