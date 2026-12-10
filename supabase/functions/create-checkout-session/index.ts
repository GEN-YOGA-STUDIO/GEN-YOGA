import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import Stripe from "https://esm.sh/stripe@14.22.0?target=deno"
import {
  CONSULTATION_CATALOG,
  WORKSHOP_CATALOG,
  PURCHASE_TYPES,
  PACK_PRODUCT_IDS,
  MONTHLY_PRODUCT_IDS,
  PROMO_PRODUCT_IDS,
  MIRIAM_PRODUCT_IDS,
  ISABEL_PRODUCT_IDS,
  WORKSHOP_PRODUCT_IDS,
  HttpError,
  assertAllowedOrigin,
  assertPaymentOrigin,
  corsHeaders,
  createAdminClient,
  createStripeClient,
  getAuthenticatedUser,
  getConsultationDetails,
  getWorkshopDetails,
  getValidatedCatalog,
  handleOptions,
  isUuid,
  jsonResponse,
  readCorsConfig,
  readProductionConfig,
  requirePost,
  resolveConsultationPrice,
  resolveWorkshopPrice,
  resolveDynamicStripePrice,
  resolveReturnBaseUrl,
  safeErrorResponse,
  isSingleConsultation,
  isWorkshopPurchase,
  isPromoPurchase,
  normalizePromoPurchaseType,
} from "../_shared/stripe-production.ts"

const APP_RELEASE = '18.12'
const MADRID_TIME_ZONE = 'Europe/Madrid'
const MEMBERSHIP_MONTHS_AHEAD = 11

function madridYearMonth(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: MADRID_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date)
  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  if (!year || !month) throw new Error('No se pudo determinar el mes natural en Madrid.')
  return `${year}-${month}`
}

function addMonths(yearMonth: string, amount: number): string {
  const [year, month] = yearMonth.split('-').map(Number)
  const shifted = new Date(Date.UTC(year, month - 1 + amount, 1))
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`
}

function validateMembershipMonth(value: unknown): string {
  const membershipMonth = String(value || '').trim()
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(membershipMonth)) {
    throw new HttpError(400, 'Selecciona un mes natural válido para el bono.')
  }
  const currentMonth = madridYearMonth()
  const lastAllowedMonth = addMonths(currentMonth, MEMBERSHIP_MONTHS_AHEAD)
  if (membershipMonth < currentMonth || membershipMonth > lastAllowedMonth) {
    throw new HttpError(400, 'El mes elegido debe estar entre el mes actual y los próximos 11 meses.')
  }
  return membershipMonth
}

async function expireCreatedCheckoutSession(
  stripe: ReturnType<typeof createStripeClient>,
  sessionId: string,
): Promise<void> {
  try {
    await stripe.checkout.sessions.expire(sessionId)
  } catch {
    const currentSession = await stripe.checkout.sessions.retrieve(sessionId)
    if (currentSession.status !== 'expired') {
      throw new Error('No se pudo cerrar la sesión de pago creada durante la eliminación de la cuenta.')
    }
  }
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

    const rawLookupKey = String(body.lookup_key || '').trim()
    let lookupKey = normalizePromoPurchaseType(rawLookupKey)
    // Promoción del 50% (código GENYOGA) retirada en octubre: los alias se
    // normalizan primero para responder 410 explícito en lugar de 400 genérico.
    if (isPromoPurchase(lookupKey)) {
      throw new HttpError(410, 'La promoción del 50% de la primera clase ha finalizado. Consulta las tarifas actuales.')
    }
    if (lookupKey === PURCHASE_TYPES.PACK_6 || lookupKey === 'prod_V0IUpyuvd7uX00') {
      throw new HttpError(410, 'El pack de 6 clases ha sido sustituido por el Bono Mensual (65 € · 2 clases/semana). Consulta las nuevas tarifas.')
    }
    if (lookupKey === 'prod_VVkT3C71EAUJmt') {
      lookupKey = PURCHASE_TYPES.BONO_MENSUAL
    }
    if (lookupKey === 'prod_VVkU2penYA08Qe') {
      lookupKey = PURCHASE_TYPES.BONO_INICIAL
    }
    const allowedPurchaseTypes = new Set<string>([
      PURCHASE_TYPES.CLASE_SUELTA,
      PURCHASE_TYPES.PACK_4,
      PURCHASE_TYPES.PACK_10,
      PURCHASE_TYPES.BONO_ILIMITADO,
      PURCHASE_TYPES.BONO_INICIAL,
      PURCHASE_TYPES.BONO_MENSUAL,
      ...Object.keys(CONSULTATION_CATALOG),
      ...Object.keys(WORKSHOP_CATALOG),
    ])
    const isDynamicStripe = lookupKey.startsWith('prod_') || lookupKey.startsWith('price_')
    if (!allowedPurchaseTypes.has(lookupKey) && !isDynamicStripe) {
      throw new HttpError(400, 'Producto no permitido.')
    }
    const membershipMonth = (lookupKey === PURCHASE_TYPES.BONO_ILIMITADO || lookupKey === PURCHASE_TYPES.BONO_MENSUAL || lookupKey === PURCHASE_TYPES.BONO_INICIAL || lookupKey === PURCHASE_TYPES.CLASE_ESPECIAL)
      ? (body.membership_month ? validateMembershipMonth(body.membership_month) : madridYearMonth())
      : null

    const requestedUserId = String(body.user_id || '').trim()
    const isGuest = requestedUserId === 'guest'
    const isConsultationSingle = isSingleConsultation(lookupKey)
    const isWorkshop = isWorkshopPurchase(lookupKey)

    if (isGuest && (lookupKey !== PURCHASE_TYPES.CLASE_SUELTA && !isConsultationSingle && (!isWorkshop || lookupKey === PURCHASE_TYPES.CLASE_ESPECIAL) && !isDynamicStripe)) {
      throw new HttpError(400, 'Los invitados solo pueden adquirir una clase suelta, consulta individual o taller.')
    }
    const requestedAttemptId = String(body.checkout_attempt_id || '').trim()
    if (requestedAttemptId && !isUuid(requestedAttemptId)) {
      throw new HttpError(400, 'El identificador del intento de pago no es válido.')
    }
    const checkoutAttemptId = requestedAttemptId || crypto.randomUUID()

    // BUG-1: la clase del taller viaja en metadatos para que el fulfillment
    // pueda reservar la plaza en el servidor (acepta clase_id o target_class_id).
    const rawClaseId = body.clase_id ?? body.target_class_id ?? null
    const claseIdNum = typeof rawClaseId === 'number'
      ? rawClaseId
      : (/^\d+$/.test(String(rawClaseId || '').trim()) ? parseInt(String(rawClaseId).trim(), 10) : NaN)
    const claseIdMeta = Number.isInteger(claseIdNum) && (claseIdNum as number) > 0 ? String(claseIdNum) : null

    const stripe = createStripeClient(config)
    const supabase = createAdminClient(config)

    const user = isGuest ? null : await getAuthenticatedUser(req, supabase, true)
    if (!isGuest && requestedUserId && requestedUserId !== user?.id) {
      throw new HttpError(403, 'El usuario de la compra no coincide con la sesión autenticada.')
    }

    let stripeCustomerId: string | null = null
    if (user) {
      const { data: profile, error } = await supabase
        .from('profiles')
        .select('stripe_customer_id, account_deletion_pending')
        .eq('id', user.id)
        .single()

      if (error || !profile) throw new Error('No se pudo cargar el perfil del comprador.')
      if (profile.account_deletion_pending) {
        throw new HttpError(409, 'La cuenta se está eliminando y no puede iniciar nuevos pagos.')
      }

      const isMonthlyPlanPurchase = lookupKey === PURCHASE_TYPES.BONO_ILIMITADO || lookupKey === PURCHASE_TYPES.BONO_MENSUAL || lookupKey === PURCHASE_TYPES.BONO_INICIAL
      if (membershipMonth && lookupKey === PURCHASE_TYPES.BONO_ILIMITADO) {
        // Comprobar si ya tiene Bono Ilimitado activo para ese periodo (no duplicar ilimitados vigentes)
        const { data: existingUnl, error: existingUnlError } = await supabase
          .from('unlimited_membership_periods')
          .select('id, ends_at')
          .eq('user_id', user.id)
          .eq('membership_month', `${membershipMonth}-01`)
          .gt('ends_at', new Date().toISOString())
          .maybeSingle()
        if (existingUnlError && !/does not exist/i.test(existingUnlError.message)) throw new Error('No se pudo comprobar el mes elegido.')
        if (existingUnl) {
          throw new HttpError(409, `Ya tienes contratado un Bono Ilimitado activo para ${membershipMonth}. Te otorga acceso ilimitado a todas las clases regulares.`)
        }
      } else if (membershipMonth && (lookupKey === PURCHASE_TYPES.BONO_MENSUAL || lookupKey === PURCHASE_TYPES.BONO_INICIAL)) {
        // Si ya tiene Bono Ilimitado activo para ese periodo, no necesita adquirir bonos adicionales
        const { data: existingUnl, error: existingUnlError } = await supabase
          .from('unlimited_membership_periods')
          .select('id, ends_at')
          .eq('user_id', user.id)
          .eq('membership_month', `${membershipMonth}-01`)
          .gt('ends_at', new Date().toISOString())
          .maybeSingle()
        if (existingUnlError && !/does not exist/i.test(existingUnlError.message)) throw new Error('No se pudo comprobar el mes elegido.')
        if (existingUnl) {
          throw new HttpError(409, `Ya dispones de un Bono Ilimitado activo para ${membershipMonth}, que incluye clases regulares ilimitadas. No necesitas adquirir bonos adicionales.`)
        }
      }
      if (profile.stripe_customer_id && !String(profile.stripe_customer_id).startsWith('cus_')) {
        throw new Error('El identificador Stripe del perfil no es válido.')
      }
      stripeCustomerId = profile.stripe_customer_id || null
    }

    // Los bonos mensuales dependen de una tabla y una función de fulfillment
    // nuevas. Si la migración no está aplicada, se aborta ANTES de crear la
    // sesión de Stripe para no cobrar sin poder entregar el bono.
    if (lookupKey === PURCHASE_TYPES.BONO_MENSUAL || lookupKey === PURCHASE_TYPES.BONO_INICIAL) {
      const { data: bonoReady, error: bonoReadyError } = await supabase.rpc('bono_checkout_ready')
      if (bonoReadyError || bonoReady !== true) {
        console.error('Preflight bono no disponible:', bonoReadyError?.message || bonoReady)
        throw new HttpError(
          503,
          'La compra de bonos mensuales no está disponible en este momento. No se ha realizado ningún cargo. Inténtalo más tarde o contacta con el estudio.',
        )
      }
    }

    const catalog = await getValidatedCatalog(stripe, config)
    const purchaseType = lookupKey
    const priceByPurchaseType: Record<string, Stripe.Price> = {
      [PURCHASE_TYPES.CLASE_SUELTA]: catalog.claseSuelta,
      [PURCHASE_TYPES.PACK_4]: catalog.pack4,
      [PURCHASE_TYPES.PACK_10]: catalog.pack10,
      [PURCHASE_TYPES.BONO_ILIMITADO]: catalog.bonoIlimitado,
    }
    const price = priceByPurchaseType[purchaseType]
    let isSubscription = false
    const appUserId = isGuest ? 'guest' : user!.id
    const source = body.from === 'profile'
      ? 'profile'
      : (body.from === 'native_app' ? 'native_app' : 'tarifas')
    const metadata: Stripe.MetadataParam = {
      app: 'gen_yoga',
      environment: 'production',
      app_version: APP_RELEASE,
      purchase_type: purchaseType,
      app_user_id: appUserId,
      source,
      checkout_attempt_id: checkoutAttemptId,
    }
    if (membershipMonth) metadata.membership_month = membershipMonth
    if (claseIdMeta) metadata.clase_id = claseIdMeta
    if (body.starts_at) metadata.starts_at = String(body.starts_at)
    if (body.ends_at) metadata.ends_at = String(body.ends_at)

    const returnBaseUrl = resolveReturnBaseUrl(req, config)

    let lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = []

    if (price) {
      lineItems = [{ price: price.id, quantity: 1 }]
    } else if (purchaseType === PURCHASE_TYPES.BONO_INICIAL) {
      // Bono de pago ÚNICO (4 clases / 30 días). El producto de Stripe tiene un
      // Price recurrente legacy de 40 €/mes: NUNCA se admite como fallback, o el
      // checkout se crea como suscripción, el webhook lo rechaza (400) y la
      // clienta queda cobrada cada mes sin recibir el bono (incidencia 23-nov-2026).
      let resolvedPriceId: string | null = null
      try {
        const prices = await stripe.prices.list({
          product: 'prod_VVkU2penYA08Qe',
          active: true,
          currency: 'eur',
          limit: 10,
        })
        const matching = prices.data.find(
          (p: Stripe.Price) => p.unit_amount === 4000 && p.type === 'one_time' && !p.recurring,
        )
        if (matching) resolvedPriceId = matching.id
      } catch (err) {
        console.warn('No se pudo listar precios para prod_VVkU2penYA08Qe:', err)
      }

      if (resolvedPriceId) {
        lineItems = [{ price: resolvedPriceId, quantity: 1 }]
      } else {
        // Sin Price one-time activo: Price efímero de pago único sobre el producto canónico.
        lineItems = [
          {
            price_data: {
              currency: 'eur',
              unit_amount: 4000,
              product: 'prod_VVkU2penYA08Qe',
            },
            quantity: 1,
          },
        ]
      }
    } else if (purchaseType === PURCHASE_TYPES.BONO_MENSUAL) {
      // Misma regla que el Bono Inicial: 65 € de pago único, jamás recurrente.
      let resolvedPriceId: string | null = null
      try {
        const prices = await stripe.prices.list({
          product: 'prod_VVkT3C71EAUJmt',
          active: true,
          currency: 'eur',
          limit: 10,
        })
        const matching = prices.data.find(
          (p: Stripe.Price) => p.unit_amount === 6500 && p.type === 'one_time' && !p.recurring,
        )
        if (matching) resolvedPriceId = matching.id
      } catch (err) {
        console.warn('No se pudo listar precios para prod_VVkT3C71EAUJmt:', err)
      }

      if (resolvedPriceId) {
        lineItems = [{ price: resolvedPriceId, quantity: 1 }]
      } else {
        lineItems = [
          {
            price_data: {
              currency: 'eur',
              unit_amount: 6500,
              product: 'prod_VVkT3C71EAUJmt',
            },
            quantity: 1,
          },
        ]
      }
    } else if (getConsultationDetails(purchaseType)) {
      const details = getConsultationDetails(purchaseType)!
      const consultationPrice = await resolveConsultationPrice(stripe, purchaseType)

      if (consultationPrice) {
        lineItems = [{ price: consultationPrice.id, quantity: 1 }]
      } else {
        // Products canónicos: nunca se genera un producto/precio efímero; si no
        // existe Price activo, se aborta para corregir el catálogo en Stripe.
        if (details.productId) {
          throw new Error(`No se pudo resolver el Price del producto ${details.productId}.`)
        }
        lineItems = [
          {
            price_data: {
              currency: 'eur',
              unit_amount: details.amount,
              product_data: {
                name: details.name,
                metadata: { lookup_key: lookupKey },
              },
            },
            quantity: 1,
          },
        ]
      }
    } else if (getWorkshopDetails(purchaseType)) {
      const details = getWorkshopDetails(purchaseType)!
      let workshopPrice: Stripe.Price | null = null
      try {
        workshopPrice = await resolveWorkshopPrice(stripe, purchaseType)
      } catch (err) {
        console.warn('resolveWorkshopPrice warning:', err)
      }

      if (workshopPrice) {
        lineItems = [{ price: workshopPrice.id, quantity: 1 }]
      } else {
        lineItems = [
          {
            price_data: {
              currency: 'eur',
              unit_amount: details.amount || 2000,
              product: details.productId,
            },
            quantity: 1,
          },
        ]
      }
    } else if (isDynamicStripe) {
      const dynamicResolved = await resolveDynamicStripePrice(stripe, purchaseType)
      if (!dynamicResolved) {
        throw new HttpError(400, 'No se pudo resolver el precio activo en Stripe para el producto seleccionado.')
      }
      // M8: un id dinámico que resuelve a un producto/precio FIJO debe usar su
      // flujo (si no, el pago quedaría sin entrega por desajuste de metadatos).
      // Solo los productos genuinamente ad-hoc (eventos) siguen por aquí.
      // (SESION_GRUPAL excluida a propósito: pendiente decisión de precio BUG-37.)
      const dynPriceId = dynamicResolved.price.id
      const dynProd = dynamicResolved.product as Stripe.Product | string
      const dynProductId = typeof dynProd === 'string' ? dynProd : dynProd.id
      const fixedPriceIds = new Set([
        catalog.claseSuelta.id, catalog.pack4.id, catalog.pack6.id,
        catalog.pack10.id, catalog.bonoIlimitado.id, catalog.bonoMensual.id,
      ])
      const fixedProductIds = new Set<string>([
        ...Object.values(PACK_PRODUCT_IDS),
        ...Object.values(MONTHLY_PRODUCT_IDS),
        PROMO_PRODUCT_IDS.PROMO_50_CLASE,
        MIRIAM_PRODUCT_IDS.INDIVIDUAL_1A, MIRIAM_PRODUCT_IDS.INDIVIDUAL_SIG,
        MIRIAM_PRODUCT_IDS.PAREJA_1A, MIRIAM_PRODUCT_IDS.PAREJA_SIG,
        ISABEL_PRODUCT_IDS.PNI_1A, ISABEL_PRODUCT_IDS.PNI_SIG,
        WORKSHOP_PRODUCT_IDS.CLASE_ESPECIAL,
        WORKSHOP_PRODUCT_IDS.TALLER_INTRO_POWER_VINYASA,
        WORKSHOP_PRODUCT_IDS.TALLER_25,
        WORKSHOP_PRODUCT_IDS.TALLER_FORMACION,
      ])
      if (fixedPriceIds.has(dynPriceId) || fixedProductIds.has(dynProductId)) {
        throw new HttpError(400, 'Ese producto debe comprarse por su flujo habitual.')
      }
      lineItems = [{ price: dynamicResolved.price.id, quantity: 1 }]
    } else {
      throw new HttpError(400, 'Precio no configurado para el producto seleccionado.')
    }

    const sessionParams: Stripe.Checkout.SessionCreateParams = {
      line_items: lineItems,
      mode: isSubscription ? 'subscription' : 'payment',
      client_reference_id: appUserId,
      success_url: `${returnBaseUrl}/success.html?session_id={CHECKOUT_SESSION_ID}${isGuest ? '&guest=true' : ''}&from=${source}`,
      cancel_url: `${returnBaseUrl}/cancel.html?from=${source}&purchase_type=${encodeURIComponent(purchaseType)}`,
      metadata,
    }

    if (stripeCustomerId) {
      sessionParams.customer = stripeCustomerId
    } else if (user?.email) {
      sessionParams.customer_email = user.email
    }

    if (isGuest || isConsultationSingle || isWorkshop || isDynamicStripe) {
      sessionParams.phone_number_collection = { enabled: true }
    }

    if (!isSubscription) {
      if (!stripeCustomerId) sessionParams.customer_creation = 'always'
      sessionParams.payment_intent_data = { metadata }
    } else {
      sessionParams.subscription_data = { metadata }
    }

    // Retries of the same UI action reuse one Checkout Session. A later purchase
    // or a different class slot gets a distinct key so purchases never collide.
    const idempotencyKey = [
      'genyoga',
      'production',
      'checkout',
      purchaseType,
      appUserId,
      membershipMonth || 'no_month',
      claseIdMeta || 'no_clase',
      checkoutAttemptId,
    ].join(':')
    const session = await stripe.checkout.sessions.create(sessionParams, { idempotencyKey })
    if (!session.livemode) {
      throw new Error('Stripe no devolvió una sesión LIVE válida.')
    }

    if (user) {
      const { data: deletionState, error: deletionStateError } = await supabase
        .from('profiles')
        .select('account_deletion_pending')
        .eq('id', user.id)
        .maybeSingle()
      if (deletionStateError || !deletionState || deletionState.account_deletion_pending) {
        await expireCreatedCheckoutSession(stripe, session.id)
        if (deletionStateError) throw new Error('No se pudo volver a comprobar el estado de la cuenta.')
        throw new HttpError(409, 'La cuenta se está eliminando y la sesión de pago se ha cerrado.')
      }
    }

    if (!session.url) throw new Error('Stripe no devolvió una URL de Checkout válida.')

    return jsonResponse({ url: session.url, sessionId: session.id }, 200, headers)
  } catch (error) {
    return safeErrorResponse(error, headers)
  }
})
