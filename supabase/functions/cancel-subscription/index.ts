import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import Stripe from "https://esm.sh/stripe@14.22.0?target=deno"
import {
  HttpError,
  assertAllowedOrigin,
  assertPaymentOrigin,
  corsHeaders,
  createAdminClient,
  createStripeClient,
  getAuthenticatedUser,
  handleOptions,
  isUuid,
  jsonResponse,
  readCorsConfig,
  readProductionConfig,
  requirePost,
  safeErrorResponse,
  stripeObjectId,
  unixSecondsToIso,
} from "../_shared/stripe-production.ts"

// v18.20: cancelar (o reactivar) la RENOVACIÓN AUTOMÁTICA de la suscripción
// de Stripe desde el perfil del propio usuario.
//
// Modelo de producto (sin cambios): el Bono Inicial, el Mensual y el
// Ilimitado se compran como pago único de 30 días; al caducar no hay ningún
// cargo automático. Lo único recurrente que puede existir son suscripciones
// legacy en Stripe. Para esas:
//   * "cancel_at_period_end" NO cancela de inmediato: Stripe deja de cobrar
//     al final del periodo ya pagado y el usuario conserva el acceso hasta
//     current_period_end (después caduca, nadie lo renueva sin pago).
//   * "reactivate" deshace lo anterior mientras el periodo siga vigente.
// La sincronización con GenYoga la cierra el webhook
// (customer.subscription.updated / invoice.paid / invoice.payment_failed);
// aquí solo se actualiza la foto del perfil de forma optimista. Si el
// usuario no tiene ninguna suscripción recurrente, se responde
// hasRecurringSubscription=false y no se toca nada: su bono de pago único
// ya está pagado hasta su fecha de caducidad y no habrá cargos futuros.

const MEMBERSHIP_PURCHASE_TYPES = new Set(['bono_inicial', 'bono_mensual', 'bono_ilimitado'])
const CANCELLABLE_STATUSES = new Set(['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused'])
const REACTIVATABLE_STATUSES = new Set(['active', 'trialing', 'past_due'])

function isOwnedMembershipSubscription(subscription: Stripe.Subscription, userId: string): boolean {
  if (!subscription.livemode) return false
  const metadata = subscription.metadata || {}
  return (
    metadata.app === 'gen_yoga' &&
    metadata.environment === 'production' &&
    metadata.app_user_id === userId &&
    MEMBERSHIP_PURCHASE_TYPES.has(metadata.purchase_type || '')
  )
}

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

    const action = String(body.action || 'cancel_at_period_end').trim()
    if (action !== 'cancel_at_period_end' && action !== 'reactivate' && action !== 'status') {
      throw new HttpError(400, 'Acción no válida.')
    }
    // v18.23: 'status' es solo lectura: descubre suscripciones recurrentes
    // reales aunque el perfil no las tenga sincronizadas todavía.
    const soloConsulta = action === 'status'
    const desiredCancelAtPeriodEnd = action === 'cancel_at_period_end'

    // Idempotencia por gesto del usuario (el cliente manda un UUID nuevo en
    // cada pulsación; si no viene, se genera uno aquí).
    const requestedNonce = String(body.idempotency_key || '').trim()
    const idempotencyNonce = isUuid(requestedNonce) ? requestedNonce : crypto.randomUUID()

    const stripe = createStripeClient(config)
    const supabase = createAdminClient(config)
    // La identidad sale SOLO del JWT: nunca de un user_id del cuerpo.
    const user = await getAuthenticatedUser(req, supabase, true)

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('stripe_customer_id, stripe_subscription_id, account_deletion_pending')
      .eq('id', user!.id)
      .single()

    if (profileError || !profile) {
      throw new Error('No se pudo cargar el perfil de facturación.')
    }
    if (profile.account_deletion_pending) {
      throw new HttpError(409, 'La cuenta se está eliminando y ya no se pueden gestionar suscripciones.')
    }

    const customerId = stripeObjectId(profile.stripe_customer_id)
    if (customerId && !/^cus_[A-Za-z0-9]+$/.test(customerId)) {
      throw new Error('El cliente Stripe guardado en el perfil no es válido.')
    }

    // Recoger las suscripciones del usuario por tres vías (como
    // delete-account): metadata (cubre webhooks aún no aplicados), el
    // Customer de Stripe y el id guardado en el perfil.
    const candidates = new Map<string, Stripe.Subscription>()
    const collect = (subscription: Stripe.Subscription) => {
      if (subscription?.id) candidates.set(subscription.id, subscription)
    }

    const byMetadata = await stripe.subscriptions.search({
      query: `metadata['app_user_id']:'${user!.id}'`,
      limit: 100,
    })
    if (byMetadata.has_more) {
      throw new HttpError(409, 'Hay demasiadas suscripciones asociadas. Requiere revisión manual del estudio.')
    }
    byMetadata.data.forEach(collect)

    if (customerId) {
      const byCustomer = await stripe.subscriptions.list({
        customer: customerId,
        status: 'all',
        limit: 100,
      })
      if (byCustomer.has_more) {
        throw new HttpError(409, 'Hay demasiadas suscripciones asociadas. Requiere revisión manual del estudio.')
      }
      byCustomer.data.forEach(collect)
    }

    const savedSubscriptionId = stripeObjectId(profile.stripe_subscription_id)
    if (savedSubscriptionId && /^sub_[A-Za-z0-9]+$/.test(savedSubscriptionId) && !candidates.has(savedSubscriptionId)) {
      // Un id obsoleto guardado en el perfil no debe romper la consulta.
      try {
        collect(await stripe.subscriptions.retrieve(savedSubscriptionId))
      } catch (_) {
        console.warn('Suscripción guardada en el perfil no encontrada en Stripe:', savedSubscriptionId)
      }
    }

    // Solo suscripciones vivas: una ya cancelada o expirada no es una
    // renovación activa y no debe ofrecerse como «cancelable».
    const TERMINATED_STATUSES = new Set(['canceled', 'incomplete_expired'])
    const owned = [...candidates.values()].filter((subscription) =>
      isOwnedMembershipSubscription(subscription, user!.id) &&
      !TERMINATED_STATUSES.has(subscription.status),
    )

    // Sin suscripción recurrente: nada que cancelar. Es el caso normal de
    // quien compró un bono de pago único (no habrá más cargos al caducar).
    if (owned.length === 0) {
      return jsonResponse({
        ok: true,
        action,
        hasRecurringSubscription: false,
        changed: false,
        subscriptions: [],
      }, 200, headers)
    }

    const nowSeconds = Math.floor(Date.now() / 1000)
    const changed: Stripe.Subscription[] = []
    const results = await Promise.all(
      owned.map(async (subscription) => {
        const actionable = !soloConsulta && (desiredCancelAtPeriodEnd
          ? CANCELLABLE_STATUSES.has(subscription.status) && !subscription.cancel_at_period_end
          : REACTIVATABLE_STATUSES.has(subscription.status) &&
            subscription.cancel_at_period_end &&
            (subscription.current_period_end || 0) > nowSeconds)

        let current = subscription
        if (actionable) {
          current = await stripe.subscriptions.update(
            subscription.id,
            { cancel_at_period_end: desiredCancelAtPeriodEnd },
            {
              idempotencyKey: `genyoga-subscription-${action}:${user!.id}:${subscription.id}:${idempotencyNonce}`,
            },
          )
          changed.push(current)
        }

        return {
          current,
          summary: {
            subscription_id: current.id,
            purchase_type: (current.metadata || {}).purchase_type || null,
            status: current.status,
            cancel_at_period_end: current.cancel_at_period_end,
            current_period_end: unixSecondsToIso(current.current_period_end),
          },
        }
      }),
    )

    const subscriptions = results.map((result) => result.summary)
    const accessUntil = subscriptions
      .map((subscription) => subscription.current_period_end)
      .filter((value): value is string => !!value)
      .sort()
      .pop() || null

    // Foto optimista del perfil; el webhook
    // (customer.subscription.updated) es la fuente autoritativa y refleja
    // lo mismo segundos después. Si aquí falla, no se rompe la respuesta.
    const primary =
      results.find((result) => result.current.id === savedSubscriptionId)?.current ||
      results
        .map((result) => result.current)
        .sort((a, b) => (b.current_period_end || 0) - (a.current_period_end || 0))[0]
    if (primary && !soloConsulta) {
      try {
        const { error: syncError } = await supabase
          .from('profiles')
          .update({
            stripe_subscription_id: primary.id,
            stripe_subscription_status: primary.status,
            stripe_current_period_start: unixSecondsToIso(primary.current_period_start),
            stripe_current_period_end: unixSecondsToIso(primary.current_period_end),
            stripe_cancel_at_period_end: primary.cancel_at_period_end,
          })
          .eq('id', user!.id)
        if (syncError) {
          console.warn('Foto de perfil tras gestionar la renovación no aplicada (lo cerrará el webhook):', syncError.message)
        }
      } catch (syncErr) {
        console.warn('Foto de perfil tras gestionar la renovación no aplicada (lo cerrará el webhook):', syncErr instanceof Error ? syncErr.message : String(syncErr))
      }
    }

    return jsonResponse({
      ok: true,
      action,
      hasRecurringSubscription: true,
      changed: changed.length > 0,
      subscriptions,
      access_until: accessUntil,
    }, 200, headers)
  } catch (error) {
    return safeErrorResponse(error, headers)
  }
})
