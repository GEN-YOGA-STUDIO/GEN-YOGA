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
  subscriptionPeriodBounds,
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
const REACTIVATABLE_STATUSES = new Set(['active', 'trialing'])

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
    if (
      action !== 'cancel_at_period_end' &&
      action !== 'reactivate' &&
      action !== 'status' &&
      action !== 'sync'
    ) {
      throw new HttpError(400, 'Acción no válida.')
    }
    // v18.23: 'status' es solo lectura: descubre suscripciones recurrentes
    // reales aunque el perfil no las tenga sincronizadas todavía.
    // v18.30.1: 'sync' consulta Stripe en vivo (al llegar al día 30 o cuando
    // falta periodo activo) y sincroniza renovaciones pagadas o cancelaciones
    // reales en BD vía stripe_sync_subscription (idempotente).
    const soloConsulta = action === 'status'
    const esSync = action === 'sync'
    const desiredCancelAtPeriodEnd = action === 'cancel_at_period_end'

    // Idempotencia por gesto del usuario (el cliente manda un UUID nuevo en
    // cada pulsación; si no viene, se genera uno aquí).
    const requestedNonce = String(body.idempotency_key || '').trim()
    const idempotencyNonce = isUuid(requestedNonce) ? requestedNonce : crypto.randomUUID()

    const stripe = createStripeClient(config)
    const supabase = createAdminClient(config)
    // La identidad del actor sale SOLO del JWT. Un administrador activo puede
    // indicar target_user_id para gestionar la renovación de otro cliente.
    const user = await getAuthenticatedUser(req, supabase, true)

    const requestedTargetUserId = String(body.target_user_id || '').trim()
    let targetUserId = user!.id
    let actorIsAdmin = false

    if (requestedTargetUserId && requestedTargetUserId !== user!.id) {
      if (!isUuid(requestedTargetUserId)) {
        throw new HttpError(400, 'El identificador del usuario objetivo no es válido.')
      }
      const { data: actorProfile, error: actorError } = await supabase
        .from('profiles')
        .select('rol, activo, account_deletion_pending')
        .eq('id', user!.id)
        .maybeSingle()
      const actorRole = String(actorProfile?.rol || '').trim().toLowerCase()
      if (
        actorError ||
        !actorProfile ||
        actorRole !== 'admin' ||
        actorProfile.activo === false ||
        actorProfile.account_deletion_pending === true
      ) {
        throw new HttpError(403, 'Solo un administrador activo puede gestionar la renovación de otro usuario.')
      }
      actorIsAdmin = true
      targetUserId = requestedTargetUserId
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('stripe_customer_id, stripe_subscription_id, account_deletion_pending')
      .eq('id', targetUserId)
      .single()

    if (profileError || !profile) {
      throw new HttpError(404, 'No se pudo cargar el perfil de facturación del usuario.')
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
      query: `metadata['app_user_id']:'${targetUserId}'`,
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
    const allOwned = [...candidates.values()].filter((subscription) =>
      isOwnedMembershipSubscription(subscription, targetUserId),
    )
    const owned = allOwned.filter((subscription) =>
      !TERMINATED_STATUSES.has(subscription.status),
    )

    if (esSync) {
      const nowSeconds = Math.floor(Date.now() / 1000)
      // Ordenar de la más antigua/terminada a la más reciente/activa para que
      // en profiles.stripe_subscription_* prevalezca siempre la suscripción vigente.
      const ordered = [...allOwned].sort((a, b) => {
        const aTerm = TERMINATED_STATUSES.has(a.status) ? 0 : 1
        const bTerm = TERMINATED_STATUSES.has(b.status) ? 0 : 1
        if (aTerm !== bTerm) return aTerm - bTerm
        return (subscriptionPeriodBounds(a).end || 0) - (subscriptionPeriodBounds(b).end || 0)
      })

      let periodCreated = false
      let syncedCount = 0

      for (let idx = 0; idx < ordered.length; idx++) {
        const sub = ordered[idx]
        const priceId = sub.items?.data?.[0]?.price?.id || null
        const purchaseType = (sub.metadata || {}).purchase_type || null
        const subCustomerId = stripeObjectId(sub.customer)
        const bounds = subscriptionPeriodBounds(sub)
        if (
          !priceId ||
          !purchaseType ||
          !subCustomerId ||
          !bounds.start ||
          !bounds.end ||
          bounds.end <= bounds.start
        ) {
          continue
        }

        let syncEventType: 'invoice.paid' | 'invoice.payment_failed' | 'customer.subscription.deleted'
        let syncEntitled = false

        if (sub.status === 'active' || sub.status === 'trialing') {
          let latestInvoicePaid = sub.status === 'trialing'
          if (!latestInvoicePaid && sub.latest_invoice) {
            try {
              const inv = typeof sub.latest_invoice === 'string'
                ? await stripe.invoices.retrieve(sub.latest_invoice)
                : sub.latest_invoice
              latestInvoicePaid = !!(inv && (inv.paid === true || inv.status === 'paid'))
            } catch (invErr) {
              console.warn('No se pudo consultar latest_invoice en sync:', sub.id, invErr instanceof Error ? invErr.message : String(invErr))
            }
          }
          if (latestInvoicePaid) {
            syncEventType = 'invoice.paid'
            syncEntitled = true
          } else {
            syncEventType = 'invoice.payment_failed'
            syncEntitled = false
          }
        } else if (TERMINATED_STATUSES.has(sub.status)) {
          syncEventType = 'customer.subscription.deleted'
          syncEntitled = false
        } else {
          syncEventType = 'invoice.payment_failed'
          syncEntitled = false
        }

        const eventId = [
          'live_sync',
          sub.id,
          sub.status,
          bounds.start,
          bounds.end,
          sub.cancel_at_period_end ? '1' : '0',
          syncEntitled ? '1' : '0',
        ].join(':')

        const { data: rpcData, error: rpcErr } = await supabase.rpc('stripe_sync_subscription', {
          p_event_id: eventId,
          p_event_type: syncEventType,
          p_event_created: Math.max(nowSeconds, bounds.start) + idx,
          p_user_id: targetUserId,
          p_subscription_id: sub.id,
          p_customer_id: subCustomerId,
          p_price_id: priceId,
          p_status: sub.status,
          p_period_start: unixSecondsToIso(bounds.start),
          p_period_end: unixSecondsToIso(bounds.end),
          p_cancel_at_period_end: sub.cancel_at_period_end,
          p_purchase_type: purchaseType,
          p_entitled: syncEntitled,
          p_livemode: true,
        })
        if (rpcErr) {
          console.warn('Error en stripe_sync_subscription desde sync:', sub.id, rpcErr.message)
          continue
        }
        const parsed = rpcData as { processed?: boolean; period_created?: boolean } | null
        if (parsed?.processed) syncedCount++
        if (parsed?.period_created) periodCreated = true
      }

      const subscriptions = owned.map((current) => ({
        subscription_id: current.id,
        purchase_type: (current.metadata || {}).purchase_type || null,
        status: current.status,
        cancel_at_period_end: current.cancel_at_period_end,
        current_period_end: unixSecondsToIso(subscriptionPeriodBounds(current).end),
      }))
      const accessUntil = subscriptions
        .map((s) => s.current_period_end)
        .filter((value): value is string => !!value)
        .sort()
        .pop() || null

      return jsonResponse({
        ok: true,
        action,
        target_user_id: targetUserId,
        managed_by_admin: actorIsAdmin,
        hasRecurringSubscription: owned.length > 0,
        changed: syncedCount > 0,
        period_created: periodCreated,
        synced_count: syncedCount,
        subscriptions,
        access_until: accessUntil,
      }, 200, headers)
    }

    // Sin suscripción recurrente: nada que cancelar. Es el caso normal de
    // quien compró un bono de pago único (no habrá más cargos al caducar).
    if (owned.length === 0) {
      if (!soloConsulta && allOwned.length > 0) {
        const latestTerminated = [...allOwned].sort(
          (a, b) => (subscriptionPeriodBounds(b).end || 0) - (subscriptionPeriodBounds(a).end || 0),
        )[0]
        if (latestTerminated) {
          try {
            await supabase
              .from('profiles')
              .update({
                stripe_subscription_status: latestTerminated.status,
                stripe_cancel_at_period_end: false,
              })
              .eq('id', targetUserId)
          } catch (_) { /* limpieza optimista */ }
        }
      }
      return jsonResponse({
        ok: true,
        action,
        target_user_id: targetUserId,
        managed_by_admin: actorIsAdmin,
        hasRecurringSubscription: false,
        changed: false,
        subscriptions: [],
      }, 200, headers)
    }

    const nowSeconds = Math.floor(Date.now() / 1000)
    const changed: Stripe.Subscription[] = []
    const results = await Promise.all(
      owned.map(async (subscription) => {
        const subBounds = subscriptionPeriodBounds(subscription)
        const actionable = !soloConsulta && (desiredCancelAtPeriodEnd
          ? CANCELLABLE_STATUSES.has(subscription.status) && !subscription.cancel_at_period_end
          : REACTIVATABLE_STATUSES.has(subscription.status) &&
            subscription.cancel_at_period_end &&
            (subBounds.end || 0) > nowSeconds)

        let current = subscription
        if (actionable) {
          current = await stripe.subscriptions.update(
            subscription.id,
            { cancel_at_period_end: desiredCancelAtPeriodEnd },
            {
              idempotencyKey: `genyoga-subscription-${action}:${targetUserId}:${subscription.id}:${idempotencyNonce}`,
            },
          )
          changed.push(current)
        }

        const currentBounds = subscriptionPeriodBounds(current)
        return {
          current,
          bounds: currentBounds,
          summary: {
            subscription_id: current.id,
            purchase_type: (current.metadata || {}).purchase_type || null,
            status: current.status,
            cancel_at_period_end: current.cancel_at_period_end,
            current_period_end: unixSecondsToIso(currentBounds.end),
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

    // Foto optimista del perfil y stripe_subscriptions; el webhook
    // (customer.subscription.updated) es la fuente autoritativa y refleja
    // lo mismo segundos después. Si aquí falla, no se rompe la respuesta.
    const primaryEntry =
      results.find((result) => result.current.id === savedSubscriptionId) ||
      [...results].sort((a, b) => (b.bounds.end || 0) - (a.bounds.end || 0))[0]
    const primary = primaryEntry?.current
    if (primary && !soloConsulta) {
      const startIso = unixSecondsToIso(primaryEntry.bounds.start)
      const endIso = unixSecondsToIso(primaryEntry.bounds.end)
      try {
        const { error: syncError } = await supabase
          .from('profiles')
          .update({
            stripe_subscription_id: primary.id,
            stripe_subscription_status: primary.status,
            stripe_current_period_start: startIso,
            stripe_current_period_end: endIso,
            stripe_cancel_at_period_end: primary.cancel_at_period_end,
          })
          .eq('id', targetUserId)
        if (syncError) {
          console.warn('Foto de perfil tras gestionar la renovación no aplicada (lo cerrará el webhook):', syncError.message)
        }
        await supabase
          .from('stripe_subscriptions')
          .update({
            status: primary.status,
            current_period_start: startIso,
            current_period_end: endIso,
            cancel_at_period_end: primary.cancel_at_period_end,
            updated_at: new Date().toISOString(),
          })
          .eq('subscription_id', primary.id)
      } catch (syncErr) {
        console.warn('Foto de perfil tras gestionar la renovación no aplicada (lo cerrará el webhook):', syncErr instanceof Error ? syncErr.message : String(syncErr))
      }
    }

    return jsonResponse({
      ok: true,
      action,
      target_user_id: targetUserId,
      managed_by_admin: actorIsAdmin,
      hasRecurringSubscription: true,
      changed: changed.length > 0,
      subscriptions,
      access_until: accessUntil,
    }, 200, headers)
  } catch (error) {
    return safeErrorResponse(error, headers)
  }
})
