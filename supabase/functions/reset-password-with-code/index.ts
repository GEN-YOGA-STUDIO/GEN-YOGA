import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0"
import {
  assertAllowedOrigin,
  corsHeaders,
  handleOptions,
  readCorsConfig,
} from "../_shared/stripe-production.ts"

// Verifica el código de un solo uso y fija la nueva contraseña.
// Todos los fallos devuelven el MISMO mensaje genérico (anti-enumeración).
// verify_jwt = false: lo llaman usuarios deslogueados.

const GENERIC_FAIL = 'Código incorrecto o caducado. Pide uno nuevo e inténtalo de nuevo.'
const MAX_ATTEMPTS = 5
const MIN_PASSWORD_LEN = 8

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function escapeLike(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
}

function recoveryCorsHeaders(req: Request, allowedOrigins: ReadonlySet<string>): { headers: Record<string, string>; allowed: boolean } {
  const origin = req.headers.get('origin') || ''
  const isLoopback = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)
  const allowed = !origin || allowedOrigins.has(origin) || isLoopback
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
  if (origin && allowed) headers['Access-Control-Allow-Origin'] = origin
  return { headers, allowed }
}

serve(async (req: Request) => {
  const corsConfig = readCorsConfig()
  const { headers, allowed } = recoveryCorsHeaders(req, corsConfig.allowedOrigins)
  if (req.method === 'OPTIONS') {
    if (!allowed) return new Response(JSON.stringify({ ok: false, error: 'Origen no permitido.' }), { status: 403, headers: { ...headers, 'Content-Type': 'application/json' } })
    return new Response('ok', { status: 200, headers })
  }
  if (!allowed) {
    return new Response(JSON.stringify({ ok: false, error: 'Origen no permitido.' }), { status: 403, headers: { ...headers, 'Content-Type': 'application/json' } })
  }
  const deny = () => new Response(JSON.stringify({ ok: false, error: GENERIC_FAIL }), { status: 400, headers: { ...headers, 'Content-Type': 'application/json' } })
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'method' }), { status: 405, headers: { ...headers, 'Content-Type': 'application/json' } })
  }

  try {
    const body = await req.json().catch(() => ({}))
    const rawId = String(body.identifier || '').trim().slice(0, 254)
    const code = String(body.code || '').trim()
    const pwd = String(body.newPassword || '')
    if (!rawId || !/^\d{6}$/.test(code) || pwd.length < MIN_PASSWORD_LEN || pwd.length > 72) return deny()

    const admin = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '')
    const clean = rawId.toLowerCase()
    const digits = clean.replace(/\D/g, '')
    let userId: string | null = null
    if (!clean.includes('@') && digits.length >= 9) {
      const phone9 = digits.slice(-9)
      const { data } = await admin.from('profiles')
        .select('id')
        .or(`telefono.ilike.%${phone9},email.in.(movil.${phone9}@genyoga.studio,telefono.${phone9}@genyoga.studio)`)
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (data) userId = data.id
    } else if (clean.includes('@')) {
      const { data } = await admin.from('profiles')
        .select('id').ilike('email', escapeLike(clean))
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (data) userId = data.id
      if (!userId) {
        const { data: listed } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 })
        userId = (listed?.users || []).find((u) => (u.email || '').toLowerCase() === clean)?.id || null
      }
    }
    if (!userId) return deny()

    // Verificación atómica (anti-TOCTOU): bloquea la fila, incrementa intentos y
    // valida el hash en una única transacción en Postgres.
    const codeHash = await sha256Hex(`gen-rec:${userId}:${code}`)
    const { data: verifyStatus, error: verifyErr } = await admin.rpc('consumir_intento_recuperacion_codigo', {
      p_user_id: userId,
      p_code_hash: codeHash,
      p_max_attempts: MAX_ATTEMPTS,
    })
    if (verifyErr || verifyStatus !== 'ok') return deny()

    const { error: updErr } = await admin.auth.admin.updateUserById(userId, { password: pwd })
    if (updErr) {
      console.error('reset-password-with-code update:', updErr.message)
      return deny()
    }
    return new Response(JSON.stringify({ ok: true }), { headers: { ...headers, 'Content-Type': 'application/json' } })
  } catch (e) {
    console.error('reset-password-with-code:', (e as Error).message)
    return new Response(JSON.stringify({ ok: false, error: GENERIC_FAIL }), { status: 400, headers: { ...headers, 'Content-Type': 'application/json' } })
  }
})
