-- Migration: 202612010001_financial_ledger_and_hardening.sql
-- Blindaje financiero total (additive & idempotent, 100% compatible con producción):
--   1) Libro mayor auditable de movimientos de créditos (public.credit_ledger) + RLS estricto
--   2) Triggers atómicos para registrar +compra, -reserva, +devolucion_cancelacion,
--      +reembolso, +bienvenida y +ajuste_admin en la misma transacción DB
--   3) Guard DB estricto: la 1ª clase gratuita jamás aplica a talleres, masterclasses,
--      intensivos ni clases especiales, y se registra su canje único en ofertas_canjeadas
--   4) Capping de seguridad en class_credit_packs (0 <= credits_remaining <= credits_total)
--   5) RPC stripe_revoke_refund para anular créditos/periodos en reembolsos Stripe de cualquier producto
--   6) Metadatos de auditoría en stripe_purchases y ledger en reservar_consulta_atomica / cancelar_consulta_atomica

-- ---------------------------------------------------------------------------
-- 1. Extensiones seguras en stripe_purchases (estado y trazabilidad de fallo/reembolso)
-- ---------------------------------------------------------------------------
ALTER TABLE public.stripe_purchases
  ADD COLUMN IF NOT EXISTS refunded_at timestamptz,
  ADD COLUMN IF NOT EXISTS refund_id text,
  ADD COLUMN IF NOT EXISTS failure_reason text,
  ADD COLUMN IF NOT EXISTS payment_state text;

-- ---------------------------------------------------------------------------
-- 2. Tabla auditable: public.credit_ledger
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.credit_ledger (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  movement_type text NOT NULL CHECK (
    movement_type IN (
      'compra',
      'reserva',
      'devolucion_cancelacion',
      'reembolso',
      'bienvenida',
      'ajuste_admin',
      'expiracion'
    )
  ),
  resource_type text NOT NULL CHECK (
    resource_type IN (
      'pack',
      'bono_mensual',
      'bono_inicial',
      'bono_ilimitado',
      'clase_especial',
      'bienvenida',
      'consulta_psico',
      'consulta_nutricion',
      'consulta_grupal',
      'taller'
    )
  ),
  delta integer NOT NULL,
  balance_after integer,
  reference_id text,
  checkout_session_id text,
  clase_id text,
  reserva_id text,
  idempotency_key text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_ledger_idempotency
  ON public.credit_ledger (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_credit_ledger_user_created
  ON public.credit_ledger (user_id, created_at DESC);

ALTER TABLE public.credit_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "credit_ledger_select_own_or_staff" ON public.credit_ledger;
CREATE POLICY "credit_ledger_select_own_or_staff"
  ON public.credit_ledger
  FOR SELECT
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND lower(trim(coalesce(p.rol, ''))) IN ('admin', 'trabajador', 'profesor', 'profesional')
    )
  );

REVOKE INSERT, UPDATE, DELETE ON public.credit_ledger FROM anon, authenticated;
GRANT SELECT ON public.credit_ledger TO authenticated, service_role;
GRANT ALL ON public.credit_ledger TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Helper idempotente para insertar en el libro mayor
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_credit_ledger(
  p_user_id uuid,
  p_movement_type text,
  p_resource_type text,
  p_delta integer,
  p_balance_after integer DEFAULT NULL,
  p_reference_id text DEFAULT NULL,
  p_checkout_session_id text DEFAULT NULL,
  p_clase_id text DEFAULT NULL,
  p_reserva_id text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_id bigint;
BEGIN
  IF p_user_id IS NULL OR p_delta IS NULL OR p_delta = 0 THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.credit_ledger (
    user_id,
    movement_type,
    resource_type,
    delta,
    balance_after,
    reference_id,
    checkout_session_id,
    clase_id,
    reserva_id,
    idempotency_key,
    metadata
  ) VALUES (
    p_user_id,
    p_movement_type,
    p_resource_type,
    p_delta,
    p_balance_after,
    nullif(trim(coalesce(p_reference_id, '')), ''),
    nullif(trim(coalesce(p_checkout_session_id, '')), ''),
    nullif(trim(coalesce(p_clase_id, '')), ''),
    nullif(trim(coalesce(p_reserva_id, '')), ''),
    nullif(trim(coalesce(p_idempotency_key, '')), ''),
    coalesce(p_metadata, '{}'::jsonb)
  )
  ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_credit_ledger(uuid, text, text, integer, integer, text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_credit_ledger(uuid, text, text, integer, integer, text, text, text, text, text, jsonb) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Guard de seguridad en class_credit_packs + Trigger ledger de compras/ajustes
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_guard_class_credit_packs_bounds()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.credits_total IS NOT NULL THEN
    NEW.credits_remaining := least(NEW.credits_total, greatest(0, coalesce(NEW.credits_remaining, 0)));
  ELSE
    NEW.credits_remaining := greatest(0, coalesce(NEW.credits_remaining, 0));
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_class_credit_packs_bounds ON public.class_credit_packs;
CREATE TRIGGER trg_guard_class_credit_packs_bounds
  BEFORE INSERT OR UPDATE OF credits_remaining ON public.class_credit_packs
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_guard_class_credit_packs_bounds();

CREATE OR REPLACE FUNCTION public.trg_ledger_class_credit_packs_ai()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_mov text;
  v_key text;
  v_total integer;
BEGIN
  v_mov := CASE
    WHEN nullif(trim(coalesce(NEW.checkout_session_id, '')), '') IS NOT NULL THEN 'compra'
    ELSE 'ajuste_admin'
  END;
  v_key := CASE
    WHEN nullif(trim(coalesce(NEW.checkout_session_id, '')), '') IS NOT NULL
      THEN 'pack_grant:' || NEW.checkout_session_id
    ELSE 'pack_grant:row:' || NEW.id::text
  END;

  SELECT coalesce(sum(credits_remaining), 0)::integer
    INTO v_total
    FROM public.class_credit_packs
   WHERE user_id = NEW.user_id
     AND credits_remaining > 0
     AND (expires_at IS NULL OR expires_at > now());

  PERFORM public.record_credit_ledger(
    NEW.user_id,
    v_mov,
    'pack',
    greatest(1, coalesce(NEW.credits_total, NEW.credits_remaining, 1)),
    v_total,
    NEW.id::text,
    NEW.checkout_session_id,
    NULL,
    NULL,
    v_key,
    jsonb_build_object(
      'pack_type', NEW.pack_type,
      'expires_at', NEW.expires_at
    )
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_ledger_class_credit_packs_ai ON public.class_credit_packs;
CREATE TRIGGER trg_ledger_class_credit_packs_ai
  AFTER INSERT ON public.class_credit_packs
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_ledger_class_credit_packs_ai();

-- ---------------------------------------------------------------------------
-- 5. Triggers ledger en periodos mensuales, ilimitados, especiales y reprogramación
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_ledger_monthly_periods_ai()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_res text;
  v_credits integer;
  v_mov text;
  v_key text;
BEGIN
  v_res := CASE WHEN coalesce(NEW.plan_type, '') = 'bono_inicial' OR coalesce(NEW.max_classes_per_week, 0) = 1
    THEN 'bono_inicial' ELSE 'bono_mensual' END;
  v_credits := CASE WHEN v_res = 'bono_inicial' THEN 4 ELSE 8 END;
  v_mov := CASE WHEN nullif(trim(coalesce(NEW.checkout_session_id, '')), '') IS NOT NULL THEN 'compra' ELSE 'ajuste_admin' END;
  v_key := CASE WHEN nullif(trim(coalesce(NEW.checkout_session_id, '')), '') IS NOT NULL
    THEN 'monthly_grant:' || NEW.checkout_session_id
    ELSE 'monthly_grant:row:' || NEW.id::text END;

  PERFORM public.record_credit_ledger(
    NEW.user_id,
    v_mov,
    v_res,
    v_credits,
    v_credits,
    NEW.id::text,
    NEW.checkout_session_id,
    NULL,
    NULL,
    v_key,
    jsonb_build_object('membership_month', NEW.membership_month, 'starts_at', NEW.starts_at, 'ends_at', NEW.ends_at)
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_ledger_monthly_periods_ai ON public.monthly_membership_periods;
CREATE TRIGGER trg_ledger_monthly_periods_ai
  AFTER INSERT ON public.monthly_membership_periods
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_ledger_monthly_periods_ai();

CREATE OR REPLACE FUNCTION public.trg_ledger_unlimited_periods_ai()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_mov text;
  v_key text;
BEGIN
  v_mov := CASE WHEN nullif(trim(coalesce(NEW.checkout_session_id, '')), '') IS NOT NULL THEN 'compra' ELSE 'ajuste_admin' END;
  v_key := CASE WHEN nullif(trim(coalesce(NEW.checkout_session_id, '')), '') IS NOT NULL
    THEN 'unlimited_grant:' || NEW.checkout_session_id
    ELSE 'unlimited_grant:row:' || NEW.id::text END;

  PERFORM public.record_credit_ledger(
    NEW.user_id,
    v_mov,
    'bono_ilimitado',
    1,
    1,
    NEW.id::text,
    NEW.checkout_session_id,
    NULL,
    NULL,
    v_key,
    jsonb_build_object('membership_month', NEW.membership_month, 'starts_at', NEW.starts_at, 'ends_at', NEW.ends_at)
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_ledger_unlimited_periods_ai ON public.unlimited_membership_periods;
CREATE TRIGGER trg_ledger_unlimited_periods_ai
  AFTER INSERT ON public.unlimited_membership_periods
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_ledger_unlimited_periods_ai();

CREATE OR REPLACE FUNCTION public.trg_ledger_bonos_especiales_aiu()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_delta integer;
  v_mov text;
  v_key text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF coalesce(NEW.saldo, 0) <= 0 THEN RETURN NEW; END IF;
    v_delta := NEW.saldo;
    v_mov := CASE WHEN NEW.origen = 'bono_ilimitado' OR nullif(trim(coalesce(NEW.checkout_session_id, '')), '') IS NOT NULL
      THEN 'compra' ELSE 'ajuste_admin' END;
    v_key := CASE WHEN nullif(trim(coalesce(NEW.checkout_session_id, '')), '') IS NOT NULL
      THEN 'special_grant:' || NEW.checkout_session_id || ':' || NEW.user_id::text || ':' || coalesce(NEW.mes::text, '')
      ELSE 'special_grant:row:' || NEW.id::text END;
    PERFORM public.record_credit_ledger(
      NEW.user_id, v_mov, 'clase_especial', v_delta, NEW.saldo,
      NEW.id::text, NEW.checkout_session_id, NULL, NULL, v_key,
      jsonb_build_object('mes', NEW.mes, 'origen', NEW.origen)
    );
  ELSIF TG_OP = 'UPDATE' THEN
    v_delta := coalesce(NEW.saldo, 0) - coalesce(OLD.saldo, 0);
    IF v_delta > 0 AND NEW.checkout_session_id IS DISTINCT FROM OLD.checkout_session_id AND nullif(trim(coalesce(NEW.checkout_session_id, '')), '') IS NOT NULL THEN
      PERFORM public.record_credit_ledger(
        NEW.user_id, 'compra', 'clase_especial', v_delta, NEW.saldo,
        NEW.id::text, NEW.checkout_session_id, NULL, NULL,
        'special_grant:' || NEW.checkout_session_id,
        jsonb_build_object('mes', NEW.mes, 'origen', NEW.origen)
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_ledger_bonos_especiales_aiu ON public.bonos_clases_especiales;
CREATE TRIGGER trg_ledger_bonos_especiales_aiu
  AFTER INSERT OR UPDATE ON public.bonos_clases_especiales
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_ledger_bonos_especiales_aiu();

-- ---------------------------------------------------------------------------
-- 6. Guard estricto de 1ª clase gratuita + Trigger ledger de reservas Yoga
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_guard_reservas_yoga_bi()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_tipo text;
  v_nombre text;
  v_especial boolean;
BEGIN
  IF NEW.estado = 'confirmada' AND (
    coalesce(NEW.saldo_gratis_descontado, false)
    OR coalesce(NEW.tipo_reserva, '') = 'bienvenida'
  ) THEN
    SELECT lower(trim(coalesce(tipo_clase, 'yoga'))),
           lower(trim(coalesce(nombre, ''))),
           coalesce(es_especial, false)
      INTO v_tipo, v_nombre, v_especial
      FROM public.clases
     WHERE id = NEW.clase_id;

    IF v_especial
      OR v_tipo IN ('taller', 'especial', 'clase_especial', 'psicologia', 'nutricion', 'consulta_grupal')
      OR v_nombre ~* '(taller|masterclass|especial|intensivo)' THEN
      RAISE EXCEPTION 'La primera clase gratuita no aplica a talleres intensivos, masterclasses ni sesiones especiales.'
        USING errcode = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_reservas_yoga_bi ON public.reservas_yoga;
CREATE TRIGGER trg_guard_reservas_yoga_bi
  BEFORE INSERT ON public.reservas_yoga
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_guard_reservas_yoga_bi();

CREATE OR REPLACE FUNCTION public.trg_ledger_reservas_yoga_aiud()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_rec public.reservas_yoga%ROWTYPE;
  v_res text;
  v_units integer;
  v_has_credit boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_rec := NEW;
    IF v_rec.estado <> 'confirmada' THEN RETURN NEW; END IF;
    v_units := greatest(1, coalesce(v_rec.num_plazas, 1));
    v_has_credit := coalesce(v_rec.bono_descontado, false)
      OR coalesce(v_rec.usado_bono_mensual, false)
      OR coalesce(v_rec.saldo_gratis_descontado, false)
      OR coalesce(v_rec.tipo_reserva, '') IN ('bienvenida', 'clase_especial', 'bono_inicial', 'bono_mensual', 'ilimitado', 'pack_normal', 'reprogramacion_taller');
    IF NOT v_has_credit THEN RETURN NEW; END IF;

    v_res := CASE
      WHEN v_rec.saldo_gratis_descontado OR v_rec.tipo_reserva = 'bienvenida' THEN 'bienvenida'
      WHEN v_rec.tipo_reserva = 'clase_especial' THEN 'clase_especial'
      WHEN v_rec.tipo_reserva = 'bono_inicial' THEN 'bono_inicial'
      WHEN v_rec.tipo_reserva = 'bono_mensual' THEN 'bono_mensual'
      WHEN v_rec.usado_bono_mensual OR v_rec.tipo_reserva = 'ilimitado' THEN 'bono_ilimitado'
      WHEN v_rec.tipo_reserva = 'reprogramacion_taller' THEN 'taller'
      ELSE 'pack'
    END;

    PERFORM public.record_credit_ledger(
      v_rec.user_id,
      'reserva',
      v_res,
      -v_units,
      NULL,
      v_rec.id::text,
      NULL,
      v_rec.clase_id::text,
      v_rec.id::text,
      'reserva_yoga:debit:' || v_rec.id::text,
      jsonb_build_object('tipo_reserva', v_rec.tipo_reserva)
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN
    v_rec := OLD;
    IF v_rec.estado <> 'confirmada' THEN
      RETURN COALESCE(NEW, OLD);
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.estado = 'confirmada' THEN
      RETURN NEW;
    END IF;

    v_units := greatest(1, coalesce(v_rec.num_plazas, 1));
    v_has_credit := coalesce(v_rec.bono_descontado, false)
      OR coalesce(v_rec.usado_bono_mensual, false)
      OR coalesce(v_rec.saldo_gratis_descontado, false)
      OR coalesce(v_rec.tipo_reserva, '') IN ('bienvenida', 'clase_especial', 'bono_inicial', 'bono_mensual', 'ilimitado', 'pack_normal', 'reprogramacion_taller');
    IF NOT v_has_credit THEN
      RETURN COALESCE(NEW, OLD);
    END IF;

    v_res := CASE
      WHEN v_rec.saldo_gratis_descontado OR v_rec.tipo_reserva = 'bienvenida' THEN 'bienvenida'
      WHEN v_rec.tipo_reserva = 'clase_especial' THEN 'clase_especial'
      WHEN v_rec.tipo_reserva = 'bono_inicial' THEN 'bono_inicial'
      WHEN v_rec.tipo_reserva = 'bono_mensual' THEN 'bono_mensual'
      WHEN v_rec.usado_bono_mensual OR v_rec.tipo_reserva = 'ilimitado' THEN 'bono_ilimitado'
      WHEN v_rec.tipo_reserva = 'reprogramacion_taller' THEN 'taller'
      ELSE 'pack'
    END;

    PERFORM public.record_credit_ledger(
      v_rec.user_id,
      'devolucion_cancelacion',
      v_res,
      v_units,
      NULL,
      v_rec.id::text,
      NULL,
      v_rec.clase_id::text,
      v_rec.id::text,
      'reserva_yoga:refund:' || v_rec.id::text,
      jsonb_build_object('tipo_reserva', v_rec.tipo_reserva, 'op', TG_OP)
    );
    RETURN COALESCE(NEW, OLD);
  END IF;

  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS trg_ledger_reservas_yoga_aiud ON public.reservas_yoga;
CREATE TRIGGER trg_ledger_reservas_yoga_aiud
  AFTER INSERT OR UPDATE OR DELETE ON public.reservas_yoga
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_ledger_reservas_yoga_aiud();

-- ---------------------------------------------------------------------------
-- 7. Trigger de bienvenida única en alta de usuario + auditoría de ofertas_canjeadas
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_profiles_welcome_ledger_ai()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF coalesce(NEW.saldo_clases_gratis, 0) > 0 AND coalesce(lower(trim(NEW.rol)), '') <> 'cliente_temporal' THEN
    INSERT INTO public.ofertas_canjeadas (user_id, tipo_oferta)
    VALUES (NEW.id, 'bienvenida')
    ON CONFLICT DO NOTHING;

    PERFORM public.record_credit_ledger(
      NEW.id,
      'bienvenida',
      'bienvenida',
      NEW.saldo_clases_gratis,
      NEW.saldo_clases_gratis,
      NEW.id::text,
      NULL,
      NULL,
      NULL,
      'welcome_grant:' || NEW.id::text,
      jsonb_build_object('source', 'signup_profile')
    );
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_profiles_welcome_ledger_ai ON public.profiles;
CREATE TRIGGER trg_profiles_welcome_ledger_ai
  AFTER INSERT ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_profiles_welcome_ledger_ai();

-- ---------------------------------------------------------------------------
-- 8. Registrar movimientos de consultas en reservar_consulta_atomica y cancelar_consulta_atomica
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_ledger_reservas_consulta_aiud()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_res text;
  v_has_credit boolean;
  v_tbl text := TG_TABLE_NAME;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.estado <> 'confirmada' THEN RETURN NEW; END IF;
    v_has_credit := coalesce(NEW.saldo_descontado, false) OR coalesce(NEW.saldo_gratis_descontado, false);
    IF NOT v_has_credit THEN RETURN NEW; END IF;
    v_res := CASE
      WHEN v_tbl = 'reservas_psicologia' THEN 'consulta_psico'
      ELSE 'consulta_nutricion'
    END;
    PERFORM public.record_credit_ledger(
      NEW.user_id, 'reserva', v_res, -1, NULL,
      NEW.id::text, NULL, NEW.clase_id::text, NEW.id::text,
      v_tbl || ':debit:' || NEW.id::text,
      jsonb_build_object('producto', NEW.producto_contratado)
    );
    RETURN NEW;
  END IF;

  IF (TG_OP = 'UPDATE' AND OLD.estado = 'confirmada' AND NEW.estado <> 'confirmada')
     OR (TG_OP = 'DELETE' AND OLD.estado = 'confirmada') THEN
    v_has_credit := coalesce(OLD.saldo_descontado, false) OR coalesce(OLD.saldo_gratis_descontado, false);
    IF NOT v_has_credit THEN RETURN COALESCE(NEW, OLD); END IF;
    v_res := CASE
      WHEN v_tbl = 'reservas_psicologia' THEN 'consulta_psico'
      ELSE 'consulta_nutricion'
    END;
    PERFORM public.record_credit_ledger(
      OLD.user_id, 'devolucion_cancelacion', v_res, 1, NULL,
      OLD.id::text, NULL, OLD.clase_id::text, OLD.id::text,
      v_tbl || ':refund:' || OLD.id::text,
      jsonb_build_object('producto', OLD.producto_contratado, 'op', TG_OP)
    );
    RETURN COALESCE(NEW, OLD);
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

DROP TRIGGER IF EXISTS trg_ledger_reservas_psicologia_aiud ON public.reservas_psicologia;
CREATE TRIGGER trg_ledger_reservas_psicologia_aiud
  AFTER INSERT OR UPDATE OR DELETE ON public.reservas_psicologia
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_ledger_reservas_consulta_aiud();

DROP TRIGGER IF EXISTS trg_ledger_reservas_nutricion_aiud ON public.reservas_nutricion;
CREATE TRIGGER trg_ledger_reservas_nutricion_aiud
  AFTER INSERT OR UPDATE OR DELETE ON public.reservas_nutricion
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_ledger_reservas_consulta_aiud();

-- ---------------------------------------------------------------------------
-- 9. Revocación idempotente de reembolsos Stripe para TODOS los productos
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.stripe_revoke_refund(
  p_checkout_session_id text,
  p_payment_intent_id text DEFAULT NULL,
  p_refund_id text DEFAULT NULL,
  p_reason text DEFAULT 'charge.refunded'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_purchase record;
  v_revoked_pack_credits integer := 0;
  v_remaining_bonos integer := 0;
  v_deleted_rows integer := 0;
  v_res_type text := 'pack';
  v_delta integer := 0;
BEGIN
  IF nullif(trim(coalesce(p_checkout_session_id, '')), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'missing_session_id');
  END IF;

  SELECT id, user_id, purchase_type, refunded_at
    INTO v_purchase
    FROM public.stripe_purchases
   WHERE checkout_session_id = p_checkout_session_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'already_absent', true);
  END IF;

  IF v_purchase.refunded_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'idempotent', true, 'purchase_type', v_purchase.purchase_type);
  END IF;

  IF v_purchase.user_id IS NOT NULL THEN
    -- 1) Packs y clase suelta
    WITH removed AS (
      DELETE FROM public.class_credit_packs
       WHERE checkout_session_id = p_checkout_session_id
      RETURNING credits_remaining
    )
    SELECT coalesce(sum(credits_remaining), 0)::integer INTO v_revoked_pack_credits FROM removed;

    IF v_revoked_pack_credits > 0 THEN
      SELECT coalesce(sum(credits_remaining), 0)::integer
        INTO v_remaining_bonos
        FROM public.class_credit_packs
       WHERE user_id = v_purchase.user_id
         AND credits_remaining > 0
         AND (expires_at IS NULL OR expires_at > now());

      UPDATE public.profiles
         SET bonos = greatest(0, v_remaining_bonos)
       WHERE id = v_purchase.user_id;

      PERFORM public.record_credit_ledger(
        v_purchase.user_id, 'reembolso', 'pack', -v_revoked_pack_credits,
        v_remaining_bonos, p_refund_id, p_checkout_session_id, NULL, NULL,
        'refund:pack:' || p_checkout_session_id,
        jsonb_build_object('reason', p_reason, 'purchase_type', v_purchase.purchase_type)
      );
    END IF;

    -- 2) Periodos Bono Mensual / Bono Inicial
    DELETE FROM public.monthly_membership_periods
     WHERE checkout_session_id = p_checkout_session_id;
    GET DIAGNOSTICS v_deleted_rows = ROW_COUNT;
    IF v_deleted_rows > 0 THEN
      v_res_type := CASE WHEN v_purchase.purchase_type = 'bono_inicial' THEN 'bono_inicial' ELSE 'bono_mensual' END;
      v_delta := CASE WHEN v_res_type = 'bono_inicial' THEN -4 ELSE -8 END;
      PERFORM public.record_credit_ledger(
        v_purchase.user_id, 'reembolso', v_res_type, v_delta, NULL,
        p_refund_id, p_checkout_session_id, NULL, NULL,
        'refund:monthly:' || p_checkout_session_id,
        jsonb_build_object('reason', p_reason, 'purchase_type', v_purchase.purchase_type)
      );
    END IF;

    -- 3) Periodos Bono Ilimitado y pase especial asociado
    DELETE FROM public.unlimited_membership_periods
     WHERE checkout_session_id = p_checkout_session_id;
    GET DIAGNOSTICS v_deleted_rows = ROW_COUNT;
    IF v_deleted_rows > 0 THEN
      DELETE FROM public.bonos_clases_especiales
       WHERE checkout_session_id = p_checkout_session_id AND origen = 'bono_ilimitado';

      IF NOT EXISTS (
        SELECT 1 FROM public.unlimited_membership_periods
         WHERE user_id = v_purchase.user_id AND ends_at > now()
      ) THEN
        UPDATE public.profiles
           SET bono_mensual_activo = false
         WHERE id = v_purchase.user_id;
      END IF;

      PERFORM public.record_credit_ledger(
        v_purchase.user_id, 'reembolso', 'bono_ilimitado', -1, 0,
        p_refund_id, p_checkout_session_id, NULL, NULL,
        'refund:unlimited:' || p_checkout_session_id,
        jsonb_build_object('reason', p_reason, 'purchase_type', v_purchase.purchase_type)
      );
    END IF;

    -- 4) Bono Clase Especial individual
    UPDATE public.bonos_clases_especiales
       SET saldo = greatest(0, saldo - 1), updated_at = now()
     WHERE checkout_session_id = p_checkout_session_id
       AND origen <> 'bono_ilimitado'
       AND saldo > 0;
    GET DIAGNOSTICS v_deleted_rows = ROW_COUNT;
    IF v_deleted_rows > 0 THEN
      DELETE FROM public.bonos_clases_especiales
       WHERE checkout_session_id = p_checkout_session_id AND saldo <= 0;
      PERFORM public.record_credit_ledger(
        v_purchase.user_id, 'reembolso', 'clase_especial', -1, NULL,
        p_refund_id, p_checkout_session_id, NULL, NULL,
        'refund:special:' || p_checkout_session_id,
        jsonb_build_object('reason', p_reason)
      );
    END IF;

    -- 5) Consultas (Psicología / Nutrición / Grupal) y Talleres
    IF coalesce(v_purchase.purchase_type, '') ~* 'grupal' THEN
      UPDATE public.profiles SET saldo_grupal = greatest(0, coalesce(saldo_grupal, 0) - 1) WHERE id = v_purchase.user_id;
      PERFORM public.record_credit_ledger(v_purchase.user_id, 'reembolso', 'consulta_grupal', -1, NULL, p_refund_id, p_checkout_session_id, NULL, NULL, 'refund:grupal:' || p_checkout_session_id, jsonb_build_object('reason', p_reason));
    ELSIF coalesce(v_purchase.purchase_type, '') ~* '(miriam|psico)' THEN
      UPDATE public.profiles SET saldo_psicologia = greatest(0, coalesce(saldo_psicologia, 0) - 1) WHERE id = v_purchase.user_id;
      PERFORM public.record_credit_ledger(v_purchase.user_id, 'reembolso', 'consulta_psico', -1, NULL, p_refund_id, p_checkout_session_id, NULL, NULL, 'refund:psico:' || p_checkout_session_id, jsonb_build_object('reason', p_reason));
    ELSIF coalesce(v_purchase.purchase_type, '') ~* '(isabel|silvia|nutri|pni)' THEN
      UPDATE public.profiles SET saldo_nutricion = greatest(0, coalesce(saldo_nutricion, 0) - 1) WHERE id = v_purchase.user_id;
      PERFORM public.record_credit_ledger(v_purchase.user_id, 'reembolso', 'consulta_nutricion', -1, NULL, p_refund_id, p_checkout_session_id, NULL, NULL, 'refund:nutri:' || p_checkout_session_id, jsonb_build_object('reason', p_reason));
    ELSIF coalesce(v_purchase.purchase_type, '') ~* 'taller' THEN
      PERFORM public.record_credit_ledger(v_purchase.user_id, 'reembolso', 'taller', -1, NULL, p_refund_id, p_checkout_session_id, NULL, NULL, 'refund:taller:' || p_checkout_session_id, jsonb_build_object('reason', p_reason));
    END IF;
  END IF;

  UPDATE public.stripe_purchases
     SET refunded_at = now(),
         refund_id = coalesce(nullif(trim(coalesce(p_refund_id, '')), ''), refund_id),
         failure_reason = coalesce(nullif(trim(coalesce(p_reason, '')), ''), failure_reason),
         payment_state = 'refunded',
         status = 'refunded'
   WHERE id = v_purchase.id;

  RETURN jsonb_build_object(
    'ok', true,
    'purchase_type', v_purchase.purchase_type,
    'revoked_pack_credits', v_revoked_pack_credits
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.stripe_revoke_refund(text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stripe_revoke_refund(text, text, text, text) TO service_role;
