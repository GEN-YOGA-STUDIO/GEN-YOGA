import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import {
  PURCHASE_TYPES,
  HttpError,
  assertAllowedOrigin,
  assertPaymentOrigin,
  bookPaidTallerClass,
  corsHeaders,
  createAdminClient,
  createStripeClient,
  getAuthenticatedUser,
  getValidatedCatalog,
  handleOptions,
  isSingleConsultation,
  isWorkshopPurchase,
  jsonResponse,
  metadataClaseId,
  readCorsConfig,
  readProductionConfig,
  requirePost,
  safeErrorResponse,
  stripeObjectId,
  validateCheckoutPurchase,
} from "../_shared/stripe-production.ts"

serve(async (req) => {
  let headers: Record<string, string> = {}
  try {
    const corsConfig = readCorsConfig()
    headers = corsHeaders(req, corsConfig)
    const preflight = handleOptions(req, corsConfig)
    if (preflight) return preflight

    assertAllowedOrigin(req, corsConfig)
    requirePost(req)
    const config = readProductionConfig()
    assertPaymentOrigin(req, config)

    let body: Record<string, unknown>
    try {
      body = await req.json()
    } catch {
      throw new HttpError(400, 'El cuerpo de la solicitud no es válido.')
    }
    const sessionId = String(body.session_id || '').trim()
    const supportsGuestConsultationUi = body.supports_guest_consultation_ui === true
    if (!sessionId.startsWith('cs_live_')) throw new HttpError(400, 'La sesión LIVE no es válida.')

    const stripe = createStripeClient(config)
    const supabase = createAdminClient(config)
    const catalog = await getValidatedCatalog(stripe, config)

    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ['line_items', 'payment_intent'],
    })
    if (!session.livemode) throw new HttpError(400, 'La sesión no pertenece al entorno LIVE.')

    const metadata = session.metadata || {}
    const metaAppUserId = metadata.app_user_id || session.client_reference_id || ''
    const metaPurchaseType = String(metadata.purchase_type || '')
    const metaMembershipMonth = metadata.membership_month?.trim() || null
    const fromSource = metadata.source || null

    if (metadata.app && metadata.app !== 'gen_yoga') {
      throw new HttpError(400, 'La sesión no pertenece a GEN Yoga.')
    }
    if (metadata.environment && metadata.environment !== 'production') {
      throw new HttpError(400, 'La sesión no pertenece al entorno LIVE.')
    }

    const isMetaGuest = metaAppUserId === 'guest'
    if (!isMetaGuest && metaAppUserId) {
      const user = await getAuthenticatedUser(req, supabase, false)
      if (user && user.id !== metaAppUserId) {
        throw new HttpError(403, 'La sesión de pago pertenece a otro usuario.')
      }
    }

    const paymentIntent =
      session.payment_intent && typeof session.payment_intent === 'object'
        ? (session.payment_intent as Stripe.PaymentIntent)
        : null
    const piStatus = paymentIntent?.status || null
    const lastPaymentErrorMsg = paymentIntent?.last_payment_error?.message || null

    // Estado 2: Checkout cancelado o expirado antes de completar el pago.
    if (session.status === 'expired' || (piStatus === 'canceled' && session.payment_status !== 'paid')) {
      return jsonResponse({
        paymentState: 'cancelled',
        paymentStatus: session.payment_status || 'unpaid',
        sessionStatus: session.status,
        paymentIntentStatus: piStatus,
        purchaseType: metaPurchaseType,
        membershipMonth: metaMembershipMonth,
        claseId: metadataClaseId(metadata),
        fromSource,
        failureMessage: lastPaymentErrorMsg || null,
      }, 200, headers)
    }

    // Estado 4: Error de tarjeta o intento fallido confirmado en PaymentIntent.
    if (
      session.payment_status !== 'paid' &&
      (lastPaymentErrorMsg || piStatus === 'requires_payment_method') &&
      session.status !== 'open'
    ) {
      return jsonResponse({
        paymentState: 'failed',
        paymentStatus: session.payment_status || 'unpaid',
        sessionStatus: session.status,
        paymentIntentStatus: piStatus,
        purchaseType: metaPurchaseType,
        membershipMonth: metaMembershipMonth,
        claseId: metadataClaseId(metadata),
        fromSource,
        failureMessage: lastPaymentErrorMsg || 'El pago con tarjeta fue rechazado o no pudo completarse.',
        retryUrl: session.url || null,
      }, 200, headers)
    }

    // Estado 3: Pago pendiente / 3DS / confirmación asíncrona en curso.
    if (session.payment_status !== 'paid' || session.status !== 'complete') {
      const hasCardFailure = Boolean(lastPaymentErrorMsg && piStatus === 'requires_payment_method')
      return jsonResponse({
        paymentState: hasCardFailure ? 'failed' : 'pending_3ds',
        paymentStatus: session.payment_status || 'unpaid',
        sessionStatus: session.status,
        paymentIntentStatus: piStatus,
        requiresAction: piStatus === 'requires_action' || piStatus === 'requires_confirmation',
        nextActionUrl: paymentIntent?.next_action?.redirect_to_url?.url || session.url || null,
        purchaseType: metaPurchaseType,
        membershipMonth: metaMembershipMonth,
        claseId: metadataClaseId(metadata),
        fromSource,
        failureMessage: hasCardFailure ? lastPaymentErrorMsg : null,
      }, 200, headers)
    }

    // Estado 1: Pagado y completado -> validación estricta de catálogo + importes LIVE + fulfillment idempotente.
    const purchase = validateCheckoutPurchase(session, catalog)
    const isGuest = purchase.appUserId === 'guest'
    const isGuestConsultation = isGuest && isSingleConsultation(purchase.purchaseType)
    const isGuestWorkshop = isGuest && isWorkshopPurchase(purchase.purchaseType)

    if (isGuest) {
      if (
        purchase.purchaseType !== PURCHASE_TYPES.CLASE_SUELTA &&
        !isGuestConsultation &&
        !isGuestWorkshop
      ) {
        throw new HttpError(403, 'La compra de invitado no es válida.')
      }
    } else {
      const user = await getAuthenticatedUser(req, supabase, false)
      if (user && user.id !== purchase.appUserId) {
        throw new HttpError(403, 'La sesión de pago pertenece a otro usuario.')
      }
    }

    // Every authenticated one-off purchase and every guest consultation or
    // workshop must be recorded before success.html renders. The Checkout Session
    // remains the idempotency boundary shared with the webhook. Guest regular
    // yoga classes keep their existing redemption flow and are fulfilled on class pick.
    const shouldFulfillOnReturn = (!isGuest || isGuestConsultation || isGuestWorkshop)
    let tallerBooked: 'booked' | 'skipped' | 'failed' = 'skipped'
    if (shouldFulfillOnReturn) {
      const { error: fulfillError } = await supabase.rpc('stripe_fulfill_checkout', {
        p_event_id: `checkout_return:${session.id}`,
        p_event_type: 'checkout.session.completed',
        p_event_created: session.created,
        p_checkout_session_id: session.id,
        p_user_id: isGuest ? null : purchase.appUserId,
        p_is_guest: isGuest,
        p_purchase_type: purchase.purchaseType,
        p_price_id: purchase.price.id,
        p_payment_intent_id: stripeObjectId(session.payment_intent),
        p_subscription_id: stripeObjectId(session.subscription),
        p_customer_id: stripeObjectId(session.customer),
        p_amount_total: session.amount_total,
        p_currency: session.currency,
        p_payment_status: session.payment_status,
        p_membership_month: purchase.membershipMonth,
        p_period_start: null,
        p_period_end: null,
        p_subscription_status: null,
        p_cancel_at_period_end: false,
        p_livemode: session.livemode,
      })
      if (fulfillError) {
        throw new Error(`No se pudo consolidar la compra verificada: ${fulfillError.message}`)
      }
      // BUG-1: reserva servidora del taller (idempotente; nunca falla la entrega).
      try {
        tallerBooked = await bookPaidTallerClass(supabase, {
          userId: isGuest ? null : purchase.appUserId,
          purchaseType: purchase.purchaseType,
          paymentStatus: session.payment_status,
          claseId: metadataClaseId(session.metadata),
        })
      } catch (bookErr) {
        console.warn('Error en bookPaidTallerClass al retorno:', bookErr instanceof Error ? bookErr.message : String(bookErr), session.id)
      }
    }

    let alreadyRedeemed = false
    if (isGuest && purchase.purchaseType === PURCHASE_TYPES.CLASE_SUELTA) {
      const { data, error } = await supabase
        .from('stripe_purchases')
        .select('guest_redeemed_at')
        .eq('checkout_session_id', session.id)
        .maybeSingle()
      if (error) throw new Error('No se pudo comprobar el canje de invitado.')
      alreadyRedeemed = !!data?.guest_redeemed_at
    }

    const rawName = isGuest ? (session.customer_details?.name || '').trim() : ''
    const nameParts = rawName.split(/\s+/).filter(Boolean)
    // Limitar la ventana de devolución de PII de invitados sin sesión JWT:
    // 2h tras el pago para consultas/talleres (solo pantalla inmediata de retorno)
    // y 24h para clase suelta pendiente de canje. Evita que un session_id antiguo
    // en historial o logs exponga email/teléfono indefinidamente.
    const nowEpochSec = Math.floor(Date.now() / 1000)
    const sessionAgeSec = Math.max(0, nowEpochSec - (Number(session.created) || 0))
    const piiWindowSec = (isGuestConsultation || isGuestWorkshop) ? 2 * 3600 : 24 * 3600
    const allowGuestPii = isGuest && !alreadyRedeemed && sessionAgeSec <= piiWindowSec

    // The production v6.17 success page treats every `isGuest` purchase as a
    // yoga class. Keep that page on its generic success state until the v6.18+
    // consultation UI declares support explicitly.
    const uiIsGuest = isGuest && (!isGuestConsultation && !isGuestWorkshop || supportsGuestConsultationUi)

    return jsonResponse({
      paymentState: 'paid',
      isGuest: uiIsGuest,
      purchaseIsGuest: isGuest,
      isGuestConsultation,
      isGuestWorkshop,
      purchaseType: purchase.purchaseType,
      membershipMonth: purchase.membershipMonth,
      claseId: metadataClaseId(session.metadata),
      tallerBooked,
      fromSource,
      email: allowGuestPii ? (session.customer_details?.email || '') : '',
      phone: allowGuestPii ? (session.customer_details?.phone || '') : '',
      nombre: allowGuestPii ? (nameParts[0] || '') : '',
      apellidos: allowGuestPii ? nameParts.slice(1).join(' ') : '',
      alreadyRedeemed,
      paymentStatus: 'paid',
      sessionStatus: session.status,
      paymentIntentStatus: piStatus,
    }, 200, headers)
  } catch (error) {
    return safeErrorResponse(error, headers)
  }
})
