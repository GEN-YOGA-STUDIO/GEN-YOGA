import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import Stripe from "https://esm.sh/stripe@14.22.0?target=deno"
import {
  PURCHASE_TYPES,
  HttpError,
  bookPaidTallerClass,
  createAdminClient,
  createStripeClient,
  getValidatedCatalog,
  jsonResponse,
  metadataClaseId,
  readProductionConfig,
  stripeObjectId,
  subscriptionIsEntitled,
  subscriptionPeriodBounds,
  unixSecondsToIso,
  validateCheckoutPurchase,
  validateMonthlySubscription,
  type ValidatedCatalog,
} from "../_shared/stripe-production.ts"

type InvoiceWithBasilParent = Stripe.Invoice & {
  parent?: {
    subscription_details?: {
      subscription?: string | Stripe.Subscription | null
    } | null
  } | null
  lines?: {
    data?: Array<{
      subscription?: string | Stripe.Subscription | null
      parent?: {
        subscription_item_details?: {
          subscription?: string | Stripe.Subscription | null
        } | null
      } | null
    }>
  } | null
}

function extractInvoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const modernInvoice = invoice as InvoiceWithBasilParent
  const firstLine = modernInvoice.lines?.data?.[0]
  return (
    stripeObjectId(invoice.subscription) ||
    stripeObjectId(modernInvoice.parent?.subscription_details?.subscription) ||
    stripeObjectId(firstLine?.subscription) ||
    stripeObjectId(firstLine?.parent?.subscription_item_details?.subscription)
  )
}

serve(async (req) => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Método no permitido.' }, 405)
  }

  try {
    const config = readProductionConfig({ requireWebhookSecret: true })
    const signature = req.headers.get('stripe-signature')
    if (!signature) throw new HttpError(400, 'Falta la firma de Stripe.')

    const stripe = createStripeClient(config)
    const supabase = createAdminClient(config)

    // M10: la firma se verifica ANTES de gastar cuota de la API de Stripe.
    let event: Stripe.Event
    try {
      event = await stripe.webhooks.constructEventAsync(
        await req.text(),
        signature,
        config.webhookSecret!,
      )
    } catch (error) {
      console.warn('Firma Stripe rechazada:', error instanceof Error ? error.message : 'firma inválida')
      throw new HttpError(400, 'Firma de Stripe no válida.')
    }

    if (!event.livemode) throw new HttpError(400, 'Solo se aceptan eventos LIVE.')

    const catalog = await getValidatedCatalog(stripe, config)

    // Los métodos de pago asíncronos (SEPA/transferencia) confirman primero
    // `checkout.session.completed` con unpaid y después `async_payment_succeeded`.
    // Ambos deben entregar el mismo fulfillment; el RPC exige el tipo canónico.
    if (
      event.type === 'checkout.session.completed' ||
      event.type === 'checkout.session.async_payment_succeeded'
    ) {
      const eventSession = event.data.object as Stripe.Checkout.Session
      const session = await stripe.checkout.sessions.retrieve(eventSession.id, {
        expand: ['line_items'],
      })
      if (session.payment_status !== 'paid') {
        const { error: pendErr } = await supabase.from('stripe_webhook_events').insert({
          event_id: event.id,
          event_type: event.type,
          livemode: true,
          checkout_session_id: session.id,
          object_id: stripeObjectId(session.payment_intent) || session.id,
        })
        if (pendErr && pendErr.code !== '23505') {
          console.warn('Error registrando checkout pendiente en stripe_webhook_events:', pendErr.message)
        }
        return jsonResponse({ received: true, pending: true }, 200)
      }
      const purchase = validateCheckoutPurchase(session, catalog)

      let subscription: Stripe.Subscription | null = null
      const subscriptionId = stripeObjectId(session.subscription)
      const isSubscriptionPlan =
        purchase.purchaseType === PURCHASE_TYPES.BONO_INICIAL ||
        purchase.purchaseType === PURCHASE_TYPES.BONO_MENSUAL ||
        purchase.purchaseType === PURCHASE_TYPES.BONO_ILIMITADO
      if (subscriptionId && isSubscriptionPlan) {
        subscription = await stripe.subscriptions.retrieve(subscriptionId)
        const validatedSubscription = validateMonthlySubscription(subscription, catalog)
        if (validatedSubscription.appUserId !== purchase.appUserId) {
          throw new HttpError(400, 'La suscripción no pertenece al comprador.')
        }
      } else if (subscriptionId) {
        // Un bono de pago único comprado con un Price recurrente legacy no debe
        // bloquear la entrega: se registra y se avisa para cancelar la suscripción
        // en Stripe (incidencia 23-nov-2026). Antes devolvía 400 para siempre.
        console.warn(
          'Checkout de pago único con suscripción adjunta:',
          session.id, subscriptionId, purchase.purchaseType,
        )
      }

      const { error } = await supabase.rpc('stripe_fulfill_checkout', {
        p_event_id: event.id,
        p_event_type: 'checkout.session.completed',
        p_event_created: event.created,
        p_checkout_session_id: session.id,
        p_user_id: purchase.appUserId === 'guest' ? null : purchase.appUserId,
        p_is_guest: purchase.appUserId === 'guest',
        p_purchase_type: purchase.purchaseType,
        p_price_id: purchase.price.id,
        p_payment_intent_id: stripeObjectId(session.payment_intent),
        p_subscription_id: stripeObjectId(session.subscription),
        p_customer_id: stripeObjectId(session.customer),
        p_amount_total: session.amount_total,
        p_currency: session.currency,
        p_payment_status: session.payment_status,
        p_membership_month: purchase.membershipMonth,
        p_period_start: subscription ? unixSecondsToIso(subscriptionPeriodBounds(subscription).start) : null,
        p_period_end: subscription ? unixSecondsToIso(subscriptionPeriodBounds(subscription).end) : null,
        p_subscription_status: subscription?.status || null,
        p_cancel_at_period_end: subscription?.cancel_at_period_end || false,
        p_livemode: true,
      })
      if (error) throw new Error(`Fallo de fulfillment transaccional: ${error.message}`)

      // Si la compra es de un bono recurrente (Inicial/Mensual/Ilimitado) y el
      // cliente conserva alguna suscripción de Stripe con renovación activa, se
      // desactiva esa renovación para que no se le cobre dos veces. El bono
      // nuevo queda como referencia de acceso hasta su caducidad y el aviso de
      // "bono agotado" invita a renovar. Nunca falla el pago por esto.
      const esBonoRecurrente =
        purchase.purchaseType === PURCHASE_TYPES.BONO_INICIAL ||
        purchase.purchaseType === PURCHASE_TYPES.BONO_MENSUAL ||
        purchase.purchaseType === PURCHASE_TYPES.BONO_ILIMITADO
      if (esBonoRecurrente && purchase.appUserId !== 'guest') {
        try {
          const nuevoBonoEndMs = Date.parse(String(session.metadata?.ends_at || ''));
          await desactivarRenovacionBonosAnteriores(
            stripe,
            supabase,
            purchase.appUserId,
            Number.isFinite(nuevoBonoEndMs) ? nuevoBonoEndMs : null,
          )
        } catch (renewErr) {
          console.error(
            'Error desactivando la renovación del bono anterior:',
            renewErr instanceof Error ? renewErr.message : String(renewErr),
          )
        }
      }

      // BUG-1: si el taller trae clase, reservar la plaza en el servidor
      // (el cliente puede no volver en el mismo navegador). Nunca falla el pago.
      try {
        const booked = await bookPaidTallerClass(supabase, {
          userId: purchase.appUserId === 'guest' ? null : purchase.appUserId,
          purchaseType: purchase.purchaseType,
          paymentStatus: session.payment_status,
          claseId: metadataClaseId(session.metadata),
        })
        if (booked !== 'skipped') console.log('bookPaidTallerClass:', booked, session.id)
      } catch (bookErr) {
        console.error('Error en bookPaidTallerClass desde webhook:', bookErr instanceof Error ? bookErr.message : String(bookErr), session.id)
      }
    } else if (
      event.type === 'checkout.session.async_payment_failed' ||
      event.type === 'checkout.session.expired'
    ) {
      const failedSession = event.data.object as Stripe.Checkout.Session
      const nextState = event.type === 'checkout.session.expired' ? 'cancelled' : 'failed'
      const { error: evErr } = await supabase.from('stripe_webhook_events').insert({
        event_id: event.id,
        event_type: event.type,
        livemode: true,
        checkout_session_id: failedSession.id,
        object_id: stripeObjectId(failedSession.payment_intent) || failedSession.id,
      })
      if (evErr && evErr.code !== '23505') {
        console.warn('Error registrando fallo/expiración Checkout:', evErr.message)
      }
      await supabase
        .from('stripe_purchases')
        .update({
          payment_state: nextState,
          failure_reason: event.type,
        })
        .eq('checkout_session_id', failedSession.id)
    } else if (event.type === 'payment_intent.payment_failed') {
      const failedPi = event.data.object as Stripe.PaymentIntent
      const { error: piEvErr } = await supabase.from('stripe_webhook_events').insert({
        event_id: event.id,
        event_type: event.type,
        livemode: true,
        checkout_session_id: null,
        object_id: failedPi.id,
      })
      if (piEvErr && piEvErr.code !== '23505') {
        console.warn('Error registrando payment_intent.payment_failed:', piEvErr.message)
      }
    } else if (
      event.type === 'invoice.paid' ||
      event.type === 'invoice.payment_succeeded' ||
      event.type === 'invoice.payment_failed'
    ) {
      const invoice = event.data.object as Stripe.Invoice
      if (!invoice.livemode || invoice.currency.toLowerCase() !== 'eur') {
        throw new HttpError(400, 'La factura no es una factura LIVE en EUR.')
      }
      const isPaidEvent = event.type === 'invoice.paid' || event.type === 'invoice.payment_succeeded'
      const invoiceIsPaid = invoice.paid === true || invoice.status === 'paid'
      if (isPaidEvent && !invoiceIsPaid) {
        throw new HttpError(400, 'La factura todavía no está pagada.')
      }

      // Basil (2025-03-31) moved this relationship under
      // invoice.parent.subscription_details.subscription (o lines[].parent).
      const subscriptionId = extractInvoiceSubscriptionId(invoice)
      if (!subscriptionId) throw new HttpError(400, 'La factura no está vinculada a una suscripción.')
      const subscription = await stripe.subscriptions.retrieve(subscriptionId)
      const canonicalEventType = isPaidEvent ? 'invoice.paid' : 'invoice.payment_failed'
      await syncSubscriptionEvent(
        supabase,
        event,
        subscription,
        catalog,
        isPaidEvent && subscriptionIsEntitled(subscription.status),
        canonicalEventType,
      )
    } else if (
      event.type === 'customer.subscription.updated' ||
      event.type === 'customer.subscription.deleted'
    ) {
      const eventSubscription = event.data.object as Stripe.Subscription
      // Always retrieve through the client pinned to 2023-10-16. This normalises
      // period fields even when the incoming webhook uses a newer Stripe shape.
      const subscription = await stripe.subscriptions.retrieve(eventSubscription.id)
      let isEntitledUpdate =
        event.type !== 'customer.subscription.deleted' &&
        subscriptionIsEntitled(subscription.status)
      // Evitar otorgar un periodo gratis si Stripe emite customer.subscription.updated
      // al abrir el nuevo ciclo antes de cobrar la factura (incidencia 23-dic-2026:
      // la tarjeta falló una hora después en invoice.payment_failed).
      if (isEntitledUpdate && subscription.status === 'active' && subscription.latest_invoice) {
        try {
          const latestInv = typeof subscription.latest_invoice === 'string'
            ? await stripe.invoices.retrieve(subscription.latest_invoice)
            : subscription.latest_invoice
          if (latestInv && !(latestInv.paid === true || latestInv.status === 'paid')) {
            isEntitledUpdate = false
          }
        } catch (invErr) {
          console.warn('No se pudo verificar latest_invoice en subscription.updated:', subscription.id, invErr instanceof Error ? invErr.message : String(invErr))
        }
      }
      await syncSubscriptionEvent(
        supabase,
        event,
        subscription,
        catalog,
        isEntitledUpdate,
      )
    } else if (event.type === 'charge.refunded') {
      // S1: un reembolso en Stripe anula automáticamente los créditos que
      // entregó esa compra (antes se quedaban vivos para siempre).
      await applyChargeRefund(supabase, event)
    } else if (
      event.type === 'charge.dispute.created' ||
      event.type === 'charge.dispute.closed' ||
      event.type === 'charge.dispute.funds_withdrawn'
    ) {
      // Disputas: solo se registran (decide una persona; ver S1).
      const dispute = event.data.object as Stripe.Dispute
      console.warn('Disputa Stripe:', event.type, dispute.id, dispute.amount, dispute.currency)
      const { error: disputeEvErr } = await supabase.from('stripe_webhook_events').insert({
        event_id: event.id,
        event_type: event.type,
        livemode: true,
        checkout_session_id: null,
        object_id: dispute.id,
      })
      if (disputeEvErr && disputeEvErr.code !== '23505') {
        console.warn('Error registrando disputa Stripe:', disputeEvErr.message)
      }
    }

    return jsonResponse({ received: true }, 200)
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonResponse({ error: error.message }, error.status)
    }
    console.error('Error procesando webhook Stripe:', error)
    return jsonResponse({ error: 'No se pudo procesar el evento Stripe.' }, 500)
  }
})

async function applyChargeRefund(
  supabase: ReturnType<typeof createAdminClient>,
  event: Stripe.Event,
): Promise<void> {
  const charge = event.data.object as Stripe.Charge
  const pi = stripeObjectId(charge.payment_intent)
  const refundId =
    (charge as unknown as { refunds?: { data?: Array<{ id?: string }> } }).refunds?.data?.[0]?.id || charge.id
  const refunded = charge.amount_refunded || 0

  const { data: purchases } = await supabase
    .from('stripe_purchases')
    .select('checkout_session_id,amount_total,user_id,payment_status')
    .eq('payment_intent_id', pi || 'pi_none_')
    .eq('payment_status', 'paid')
  for (const p of purchases || []) {
    await supabase
      .from('stripe_purchases')
      .update({ refunded_at: new Date().toISOString(), refund_id: refundId })
      .eq('checkout_session_id', p.checkout_session_id)
    // Reembolso total: revocar transaccionalmente vía RPC (packs, bonos mensuales,
    // ilimitado, clase especial, consultas y asiento en credit_ledger), con fallback seguro.
    if ((p.amount_total || 0) > 0 && refunded >= (p.amount_total || 0)) {
      const { error: rpcErr } = await supabase.rpc('stripe_revoke_refund', {
        p_checkout_session_id: p.checkout_session_id,
        p_payment_intent_id: pi,
        p_refund_id: refundId,
        p_reason: event.type,
      })
      if (rpcErr) {
        console.warn('Fallback refund cleanup (stripe_revoke_refund):', rpcErr.message)
        const { data: packs } = await supabase
          .from('class_credit_packs')
          .select('id,credits_remaining,user_id')
          .eq('checkout_session_id', p.checkout_session_id)
        let voided = 0
        for (const pack of packs || []) {
          voided += Number(pack.credits_remaining) || 0
        }
        if (voided > 0) {
          await supabase
            .from('class_credit_packs')
            .update({ credits_remaining: 0 })
            .eq('checkout_session_id', p.checkout_session_id)
        }
        if (voided > 0 && p.user_id) {
          const { data: prof } = await supabase
            .from('profiles')
            .select('bonos')
            .eq('id', p.user_id)
            .maybeSingle()
          if (prof) {
            await supabase
              .from('profiles')
              .update({ bonos: Math.max(0, (Number(prof.bonos) || 0) - voided) })
              .eq('id', p.user_id)
          }
        }
        await supabase.from('monthly_membership_periods').delete().eq('checkout_session_id', p.checkout_session_id)
        await supabase.from('unlimited_membership_periods').delete().eq('checkout_session_id', p.checkout_session_id)
      }
    } else {
      console.warn('Reembolso parcial, revisión humana:', refundId, refunded, p.checkout_session_id)
    }
    const { error: refEvErr } = await supabase.from('stripe_webhook_events').insert({
      event_id: `${event.id}:${p.checkout_session_id}`,
      event_type: event.type,
      livemode: true,
      checkout_session_id: p.checkout_session_id,
      object_id: charge.id,
    })
    if (refEvErr && refEvErr.code !== '23505') {
      console.warn('Error registrando evento de reembolso:', refEvErr.message)
    }
  }
  if (!purchases || purchases.length === 0) {
    console.warn('Reembolso sin compra registrada:', refundId, pi)
    const { error: missRefErr } = await supabase.from('stripe_webhook_events').insert({
      event_id: event.id,
      event_type: event.type,
      livemode: true,
      checkout_session_id: null,
      object_id: charge.id,
    })
    if (missRefErr && missRefErr.code !== '23505') {
      console.warn('Error registrando evento de reembolso huérfano:', missRefErr.message)
    }
  }
}

async function syncSubscriptionEvent(
  supabase: ReturnType<typeof createAdminClient>,
  event: Stripe.Event,
  subscription: Stripe.Subscription,
  catalog: ValidatedCatalog,
  entitled: boolean,
  eventTypeOverride?: string,
): Promise<void> {
  const validated = validateMonthlySubscription(subscription, catalog)
  const customerId = stripeObjectId(subscription.customer)
  if (!customerId) throw new HttpError(400, 'La suscripción no contiene cliente.')

  const bounds = subscriptionPeriodBounds(subscription)
  const { error } = await supabase.rpc('stripe_sync_subscription', {
    p_event_id: event.id,
    p_event_type: eventTypeOverride || event.type,
    p_event_created: event.created,
    p_user_id: validated.appUserId,
    p_subscription_id: subscription.id,
    p_customer_id: customerId,
    p_price_id: validated.priceId,
    p_status: subscription.status,
    p_period_start: unixSecondsToIso(bounds.start),
    p_period_end: unixSecondsToIso(bounds.end),
    p_cancel_at_period_end: subscription.cancel_at_period_end,
    p_purchase_type: validated.purchaseType,
    p_entitled: entitled,
    p_livemode: true,
  })
  if (error) throw new Error(`Fallo al sincronizar suscripción: ${error.message}`)
}

const MEMBERSHIP_PURCHASE_TYPES = new Set(['bono_inicial', 'bono_mensual', 'bono_ilimitado'])
const TERMINATED_SUBSCRIPTION_STATUSES = new Set(['canceled', 'incomplete_expired'])

// Desactiva la renovación automática (cancel_at_period_end) de las
// suscripciones de bono del usuario tras comprar un bono nuevo, pero solo las
// que se cobrarían antes de que caduque el bono recién comprado (doble cobro).
// Si la renovación cae después, se mantiene: sigue siendo la referencia. El
// acceso ya pagado se conserva hasta current_period_end.
// Devuelve cuántas suscripciones se han actualizado.
async function desactivarRenovacionBonosAnteriores(
  stripe: ReturnType<typeof createStripeClient>,
  supabase: ReturnType<typeof createAdminClient>,
  userId: string,
  nuevoBonoEndMs: number | null,
): Promise<number> {
  const candidates = new Map<string, Stripe.Subscription>()

  try {
    const byMetadata = await stripe.subscriptions.search({
      query: `metadata['app_user_id']:'${userId}'`,
      limit: 100,
    })
    byMetadata.data.forEach((sub) => candidates.set(sub.id, sub))
  } catch (searchErr) {
    console.warn('Búsqueda de suscripciones por metadata fallida:', searchErr instanceof Error ? searchErr.message : String(searchErr))
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('stripe_customer_id')
    .eq('id', userId)
    .maybeSingle()
  const customerId = stripeObjectId(profile?.stripe_customer_id)
  if (customerId && /^cus_[A-Za-z0-9]+$/.test(customerId)) {
    try {
      const byCustomer = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 })
      byCustomer.data.forEach((sub) => candidates.set(sub.id, sub))
    } catch (listErr) {
      console.warn('Listado de suscripciones del cliente fallido:', listErr instanceof Error ? listErr.message : String(listErr))
    }
  }

  let deactivated = 0
  for (const sub of candidates.values()) {
    const metadata = sub.metadata || {}
    const isOwnedMembership =
      metadata.app === 'gen_yoga' &&
      metadata.app_user_id === userId &&
      MEMBERSHIP_PURCHASE_TYPES.has(metadata.purchase_type || '')
    if (!isOwnedMembership) continue
    if (TERMINATED_SUBSCRIPTION_STATUSES.has(sub.status) || sub.cancel_at_period_end) continue

    // Solo se toca la renovación si su próximo cobro caería antes de que
    // termine el bono nuevo (solape = doble cobro). Si renueva después,
    // se conserva tal cual como referencia de renovación.
    if (Number.isFinite(nuevoBonoEndMs) && nuevoBonoEndMs! > 0) {
      const subEndMs = (subscriptionPeriodBounds(sub).end || 0) * 1000
      if (subEndMs > nuevoBonoEndMs!) continue
    }

    try {
      const updated = await stripe.subscriptions.update(
        sub.id,
        { cancel_at_period_end: true },
        {
          idempotencyKey: `genyoga-renewal-off-${sub.id}-${subscriptionPeriodBounds(sub).end || sub.status}`,
        },
      )
      deactivated++
      // Foto optimista; customer.subscription.updated sigue siendo la fuente
      // autoritativa y sobrescribe estos campos segundos después.
      await supabase
        .from('stripe_subscriptions')
        .update({ cancel_at_period_end: true, updated_at: new Date().toISOString() })
        .eq('subscription_id', updated.id)
      await supabase
        .from('profiles')
        .update({ stripe_cancel_at_period_end: true })
        .eq('id', userId)
        .eq('stripe_subscription_id', updated.id)
    } catch (updateErr) {
      console.warn(
        'No se pudo desactivar la renovación de la suscripción',
        sub.id,
        updateErr instanceof Error ? updateErr.message : String(updateErr),
      )
    }
  }

  if (deactivated > 0) {
    console.log(`Renovación automática desactivada tras la compra: ${deactivated} suscripción(es) de ${userId}`)
  }
  return deactivated
}
