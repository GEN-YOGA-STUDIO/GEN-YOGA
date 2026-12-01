import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import Stripe from "https://esm.sh/stripe@14.22.0?target=deno"
import {
  HttpError,
  assertAllowedOrigin,
  corsHeaders,
  handleOptions,
  readCorsConfig,
  safeErrorResponse,
} from "../_shared/stripe-production.ts"

serve(async (req: Request) => {
  let headers: Record<string, string> = {}
  try {
    const corsConfig = readCorsConfig()
    headers = {
      ...corsHeaders(req, corsConfig),
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS, HEAD',
    }
    const preflight = handleOptions(req, corsConfig)
    if (preflight) return preflight

    assertAllowedOrigin(req, corsConfig)
    if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'HEAD') {
      throw new HttpError(405, 'Método no permitido.')
    }

    const stripeKey = Deno.env.get('STRIPE_SECRET_KEY')?.trim()
    if (!stripeKey) {
      throw new HttpError(500, 'STRIPE_SECRET_KEY no está configurada en Supabase.')
    }

    const stripe = new Stripe(stripeKey, {
      apiVersion: '2023-10-16',
      httpClient: Stripe.createFetchHttpClient(),
    })

    // Consultar productos y precios activos en tiempo real desde Stripe (solo lectura)
    const [productsRes, pricesRes] = await Promise.all([
      stripe.products.list({ active: true, limit: 100 }),
      stripe.prices.list({ active: true, limit: 100 }),
    ])

    const pricesByProduct: Record<string, Stripe.Price[]> = {}
    for (const pr of pricesRes.data) {
      const prodId = typeof pr.product === 'string' ? pr.product : pr.product?.id
      if (prodId) {
        if (!pricesByProduct[prodId]) pricesByProduct[prodId] = []
        pricesByProduct[prodId].push(pr)
      }
    }

    const items = productsRes.data.map((prod) => {
      const prodPrices = pricesByProduct[prod.id] || []
      let mainPrice: Stripe.Price | null = null
      if (prod.default_price) {
        const defId = typeof prod.default_price === 'string' ? prod.default_price : prod.default_price.id
        mainPrice = prodPrices.find((p) => p.id === defId) || null
      }
      if (!mainPrice && prodPrices.length > 0) {
        mainPrice = prodPrices[0]
      }

      const amountCents = mainPrice?.unit_amount || 0
      const formatted = prodPrices.length > 1
        ? `${prodPrices.length} precios`
        : `${(amountCents / 100).toFixed(2).replace('.', ',')} €`

      return {
        id: prod.id,
        name: prod.name,
        description: prod.description || '',
        active: prod.active,
        price_id: mainPrice?.id || null,
        unit_amount: amountCents,
        currency: mainPrice?.currency || 'eur',
        formatted_price: formatted,
        price: {
          id: mainPrice?.id || null,
          unit_amount: amountCents,
          currency: mainPrice?.currency || 'eur',
          formatted,
        },
        prices_count: prodPrices.length,
        recurring: !!mainPrice?.recurring,
        lookup_key: mainPrice?.lookup_key || prod.id,
        metadata: prod.metadata || {},
      }
    })

    items.sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }))

    return new Response(JSON.stringify({
      ok: true,
      count: items.length,
      products: items,
    }), {
      status: 200,
      headers: { ...headers, 'Content-Type': 'application/json' },
    })
  } catch (error) {
    return safeErrorResponse(error, headers)
  }
})
