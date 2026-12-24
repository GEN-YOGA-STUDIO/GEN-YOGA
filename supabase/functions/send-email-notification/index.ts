import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0"
import {
  assertAllowedOrigin,
  corsHeaders as strictCorsHeaders,
  handleOptions,
  readCorsConfig,
} from "../_shared/stripe-production.ts"

const ALLOWED_CLIENT_EVENTS = new Set(['reserva_consulta', 'reserva_multiple', 'cancelacion_consulta'])
const MAX_CLIENT_EMAILS_PER_HOUR = 6

interface NotificationPayload {
  profesional_id?: number
  evento: string
  destinatario: string
  remitente?: string
  asunto?: string
  cuerpo_html?: string
  datos?: {
    profesor_nombre?: string
    cliente_nombre?: string
    cliente_email?: string
    clase_nombre?: string
    tipo_clase?: string
    fecha?: string
    hora?: string
    duracion?: number
    notas?: string
    es_multiple?: boolean
    slot1_info?: string
    slot2_info?: string
    repeticiones?: number
    fechas_resumen?: string
    capacidad_max?: number
    ubicacion?: string
    creado_por?: string
  }
}

function escapeLike(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
}

function escapeHtml(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function generarHtmlNotificacion(payload: NotificationPayload): { asunto: string; html: string } {
  const remitenteOficial = 'hola@genyoga.studio'
  const profNombre = payload.datos?.profesor_nombre || 'Profesional'
  const cliNombre = payload.datos?.cliente_nombre || 'Alumno/a de GEN Yoga'
  const cliEmail = payload.datos?.cliente_email || 'No especificado'
  const claseNombre = payload.datos?.clase_nombre || 'Clase / Sesión'
  const fecha = payload.datos?.fecha || ''
  const hora = payload.datos?.hora || ''
  const duracion = payload.datos?.duracion ? `${payload.datos.duracion} min` : '60 min'
  const notas = payload.datos?.notas ? `<p style="margin: 8px 0; color: #5a4b41; font-style: italic;"><strong>Notas/Observaciones:</strong> ${payload.datos.notas}</p>` : ''
  const esMultiple = !!payload.datos?.es_multiple

  let asunto = payload.asunto || ''
  let tituloHeader = ''
  let bannerTexto = ''
  let detallesEspecificos = ''

  if (payload.evento === 'prueba') {
    asunto = asunto || `[Prueba] Notificaciones configuradas con éxito - GEN Yoga`
    tituloHeader = `Verificación de Notificaciones`
    bannerTexto = `Este es un correo de prueba enviado desde <strong>${remitenteOficial}</strong> para comprobar que tu canal de alertas está activo.`
    detallesEspecificos = `
      <div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 12px; padding: 16px; margin: 16px 0;">
        <p style="margin: 0; color: #166534; font-weight: bold;">✓ Canal de comunicación activo y verificado</p>
        <p style="margin: 6px 0 0 0; color: #15803d; font-size: 13px;">Recibirás avisos inmediatos en este correo cada vez que se cumpla la condición configurada.</p>
      </div>
    `
  } else if (payload.evento === 'creacion_clase') {
    const repeticiones = payload.datos?.repeticiones || 1
    const fechasResumen = payload.datos?.fechas_resumen || (fecha ? `${fecha} a las ${hora}` : 'Consultar en agenda')
    const tipoTexto = payload.datos?.tipo_clase ? String(payload.datos.tipo_clase).replace(/_/g, ' ').toUpperCase() : 'CLASE'
    const capacidad = payload.datos?.capacidad_max ? `${payload.datos.capacidad_max} plazas` : '10 plazas'
    const ubicacion = payload.datos?.ubicacion || 'Estudio GEN Yoga (Albacete)'

    if (repeticiones > 1) {
      asunto = asunto || `📅 Nuevas clases programadas (${repeticiones} sesiones): ${claseNombre} - GEN Yoga`
      tituloHeader = `Clases Asignadas en tu Agenda`
      bannerTexto = `Se han programado <strong>${repeticiones} sesiones</strong> de <strong>${claseNombre}</strong> asignadas a tu horario como profesor/a en GEN Yoga.`
    } else {
      asunto = asunto || `📅 Nueva clase programada: ${claseNombre} - GEN Yoga`
      tituloHeader = `Nueva Clase en tu Agenda`
      bannerTexto = `Se ha añadido una nueva sesión de <strong>${claseNombre}</strong> a tu horario como profesor/a en GEN Yoga.`
    }

    detallesEspecificos = `
      <div style="background-color: #fafaf9; border: 1px solid #e7e5e4; border-radius: 12px; padding: 18px; margin: 16px 0;">
        <div style="margin-bottom: 12px;">
          <span style="display: inline-block; background: #8C8658; color: #ffffff; font-size: 11px; font-weight: bold; padding: 3px 9px; border-radius: 6px; text-transform: uppercase;">${tipoTexto}</span>
          ${repeticiones > 1 ? `<span style="display: inline-block; background: #26160C; color: #ffffff; font-size: 11px; font-weight: bold; padding: 3px 9px; border-radius: 6px; text-transform: uppercase; margin-left: 6px;">${repeticiones} Sesiones Programadas</span>` : ''}
        </div>
        <table style="width: 100%; border-collapse: collapse; font-size: 14px; color: #26160C;">
          <tr>
            <td style="padding: 6px 0; color: #8C8658; font-weight: bold; width: 140px;">🧘 Clase/Sesión:</td>
            <td style="padding: 6px 0; font-weight: 700; color: #26160C;">${claseNombre}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #8C8658; font-weight: bold;">📅 Fecha(s):</td>
            <td style="padding: 6px 0; font-weight: 600;">${fechasResumen}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #8C8658; font-weight: bold;">⏰ Horario:</td>
            <td style="padding: 6px 0; font-weight: 600;">${hora} (${duracion})</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #8C8658; font-weight: bold;">👥 Aforo:</td>
            <td style="padding: 6px 0;">${capacidad}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #8C8658; font-weight: bold;">📍 Ubicación:</td>
            <td style="padding: 6px 0;">${ubicacion}</td>
          </tr>
        </table>
        ${notas}
      </div>
    `
  } else if (payload.evento === 'reserva_multiple') {
    asunto = asunto || `¡Sesión Múltiple Reservada! Dos citas programadas - GEN Yoga`
    tituloHeader = `Nueva Sesión Múltiple Reservada`
    bannerTexto = `Un alumno ha confirmado la reserva de una <strong>Sesión Múltiple (2 citas simultáneas)</strong> en tu consulta.`
    const s1 = payload.datos?.slot1_info || `${fecha} a las ${hora}`
    const s2 = payload.datos?.slot2_info || 'Segundo hueco vinculado'
    detallesEspecificos = `
      <div style="background-color: #fefce8; border: 1px solid #fef08a; border-radius: 12px; padding: 16px; margin: 16px 0;">
        <span style="display: inline-block; background: #854d0e; color: #fff; font-size: 11px; font-weight: bold; padding: 2px 8px; border-radius: 6px; text-transform: uppercase;">Sesión Múltiple Vinculada</span>
        <ul style="margin: 10px 0 0 0; padding-left: 20px; color: #713f12; font-size: 14px; line-height: 1.6;">
          <li><strong>Cita 1 (Parte 1/2):</strong> ${s1}</li>
          <li><strong>Cita 2 (Parte 2/2):</strong> ${s2}</li>
        </ul>
      </div>
    `
  } else if (payload.evento === 'cancelacion_consulta') {
    asunto = asunto || `Cancelación de cita en tu consulta - GEN Yoga`
    tituloHeader = `Cita Cancelada`
    bannerTexto = `Se ha cancelado una cita en tu consulta de <strong>${claseNombre}</strong>. El hueco ha quedado liberado.`
    detallesEspecificos = `
      <div style="background-color: #fef2f2; border: 1px solid #fecaca; border-radius: 12px; padding: 16px; margin: 16px 0;">
        <span style="display: inline-block; background: #991b1b; color: #fff; font-size: 11px; font-weight: bold; padding: 2px 8px; border-radius: 6px; text-transform: uppercase;">Hueco Liberado</span>
        <table style="width: 100%; border-collapse: collapse; font-size: 14px; color: #26160C; margin-top: 10px;">
          <tr>
            <td style="padding: 6px 0; color: #8C8658; font-weight: bold; width: 140px;">📅 Fecha:</td>
            <td style="padding: 6px 0; font-weight: 600;">${fecha}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #8C8658; font-weight: bold;">⏰ Hora:</td>
            <td style="padding: 6px 0; font-weight: 600;">${hora}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #8C8658; font-weight: bold;">👤 Alumno:</td>
            <td style="padding: 6px 0; font-weight: 600;">${cliNombre}</td>
          </tr>
        </table>
      </div>
    `
  } else {
    // Evento predeterminado: reserva_consulta (hueco cubierto)
    asunto = asunto || `¡Nuevo hueco reservado en tu consulta! - GEN Yoga`
    tituloHeader = `Nuevo Hueco Reservado`
    bannerTexto = `Se ha completado la reserva de una plaza en tu consulta de <strong>${claseNombre}</strong>.`
    detallesEspecificos = `
      <div style="background-color: #fafaf9; border: 1px solid #e7e5e4; border-radius: 12px; padding: 16px; margin: 16px 0;">
        <table style="width: 100%; border-collapse: collapse; font-size: 14px; color: #26160C;">
          <tr>
            <td style="padding: 6px 0; color: #8C8658; font-weight: bold; width: 140px;">📅 Fecha:</td>
            <td style="padding: 6px 0; font-weight: 600;">${fecha}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #8C8658; font-weight: bold;">⏰ Hora:</td>
            <td style="padding: 6px 0; font-weight: 600;">${hora} (${duracion})</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #8C8658; font-weight: bold;">👤 Paciente/Alumno:</td>
            <td style="padding: 6px 0; font-weight: 600;">${cliNombre}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #8C8658; font-weight: bold;">✉️ Contacto:</td>
            <td style="padding: 6px 0;">${cliEmail}</td>
          </tr>
        </table>
        ${notas}
      </div>
    `
  }

  const asuntoSafe = escapeHtml(asunto)

  const html = `
<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>${asuntoSafe}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f8f6f2; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #26160C;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f8f6f2; padding: 30px 15px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; background-color: #ffffff; border-radius: 24px; overflow: hidden; box-shadow: 0 10px 25px rgba(38, 22, 12, 0.06); border: 1px solid rgba(38, 22, 12, 0.08);">
          <!-- Header -->
          <tr>
            <td style="background: linear-gradient(135deg, #26160C 0%, #4a2d1d 50%, #8C8658 100%); padding: 36px 30px; text-align: center; color: #ffffff;">
              <h1 style="margin: 0; font-size: 24px; font-weight: 900; letter-spacing: 2px; text-transform: uppercase;">GEN YOGA</h1>
              <p style="margin: 6px 0 0 0; font-size: 13px; letter-spacing: 1.5px; opacity: 0.85; text-transform: uppercase;">Estudio de Yoga & Salud Integrativa</p>
              <div style="height: 1px; width: 60px; background-color: #ffffff; opacity: 0.3; margin: 16px auto;"></div>
              <h2 style="margin: 0; font-size: 18px; font-weight: 700;">${tituloHeader}</h2>
            </td>
          </tr>

          <!-- Contenido -->
          <tr>
            <td style="padding: 32px 30px;">
              <p style="margin: 0 0 14px 0; font-size: 15px; color: #26160C; line-height: 1.5;">Hola <strong>${profNombre}</strong>,</p>
              <p style="margin: 0 0 18px 0; font-size: 14px; color: #5a4b41; line-height: 1.6;">${bannerTexto}</p>

              ${detallesEspecificos}

              <div style="margin: 28px 0 10px 0; text-align: center;">
                <a href="https://genyoga.studio/profile.html" style="display: inline-block; background-color: #26160C; color: #ffffff; text-decoration: none; padding: 14px 28px; border-radius: 12px; font-weight: bold; font-size: 13px; letter-spacing: 0.5px; text-transform: uppercase; box-shadow: 0 4px 12px rgba(38, 22, 12, 0.2);">
                  Ver en mi Agenda Profesional →
                </a>
              </div>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color: #f8f6f2; padding: 22px 30px; text-align: center; border-top: 1px solid rgba(38, 22, 12, 0.08); font-size: 12px; color: #8C8658;">
              <p style="margin: 0 0 4px 0; font-weight: bold;">GEN Yoga Studio · Albacete</p>
              <p style="margin: 0; color: #9c9186;">Mensaje automático enviado desde <strong style="color: #26160C;">${remitenteOficial}</strong> según tu configuración de alertas.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `
  return { asunto, html }
}

serve(async (req: Request) => {
  const corsConfig = readCorsConfig()
  const corsHeaders = strictCorsHeaders(req, corsConfig)

  const preflight = handleOptions(req, corsConfig)
  if (preflight) return preflight

  try {
    assertAllowedOrigin(req, corsConfig)
    if (req.method !== 'POST') {
      return new Response(JSON.stringify({ ok: false, error: 'Método no permitido.' }), {
        status: 405,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') || ''
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
    const supabaseClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    })

    const payload: NotificationPayload = await req.json()
    const { evento, destinatario, profesional_id } = payload

    if (evento === 'creacion_clase') {
      // Política de estudio: Los huecos nuevos creados no se notifican por email.
      // Solo se notifican reservas y cancelaciones de alumnos.
      return new Response(JSON.stringify({ ok: true, skipped: true, motivo: 'creacion_clase_desactivada' }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    if (!destinatario || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destinatario.trim())) {
      return new Response(JSON.stringify({ ok: false, error: 'Email de destinatario no válido' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    // ── Control de acceso ─────────────────────────────────────────────
    const authHeader = req.headers.get('authorization') || ''
    const bearerToken = (authHeader.match(/^Bearer\s+(.+)$/i) || [])[1]?.trim() || ''
    if (!bearerToken || bearerToken.startsWith('sb_publishable_') || bearerToken.startsWith('sb_anon_')) {
      return new Response(JSON.stringify({ ok: false, error: 'Sesión no válida.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }
    const { data: authData, error: authErr } = await supabaseClient.auth.getUser(bearerToken)
    if (authErr || !authData?.user?.id) {
      return new Response(JSON.stringify({ ok: false, error: 'Sesión no válida.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }
    const { data: callerProfile } = await supabaseClient
      .from('profiles')
      .select('rol, activo, account_deletion_pending')
      .eq('id', authData.user.id)
      .maybeSingle()
    if (!callerProfile || callerProfile.activo === false || callerProfile.account_deletion_pending === true) {
      return new Response(JSON.stringify({ ok: false, error: 'Cuenta no autorizada.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }
    const callerRole = String(callerProfile?.rol || '').trim().toLowerCase()
    const callerIsStaff = ['admin', 'profesor', 'trabajador', 'profesional'].includes(callerRole)

    const destinatarioNorm = destinatario.trim().toLowerCase()
    if (!callerIsStaff) {
      if (!ALLOWED_CLIENT_EVENTS.has(String(evento || '').trim())) {
        return new Response(JSON.stringify({ ok: false, error: 'Tipo de notificación no permitido.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }
      // Los clientes no pueden fijar asuntos arbitrarios (evita phishing/spoofing)
      payload.asunto = ''
      const { data: profMatch, error: profMatchErr } = await supabaseClient
        .from('profesionales')
        .select('id')
        .or(`email.ilike.${escapeLike(destinatarioNorm)},email_notificaciones.ilike.${escapeLike(destinatarioNorm)}`)
        .limit(1)
      if (profMatchErr || !profMatch || profMatch.length === 0) {
        return new Response(JSON.stringify({ ok: false, error: 'No autorizado para este destinatario.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }
      // Rate limit por usuario autenticado (máx 6 notificaciones/hora)
      const sinceIso = new Date(Date.now() - 3600_000).toISOString()
      const { count: recentCount } = await supabaseClient
        .from('notificaciones_email_log')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', sinceIso)
        .eq('detalles->>actor_user_id', authData.user.id)
      if ((recentCount || 0) >= MAX_CLIENT_EMAILS_PER_HOUR) {
        return new Response(JSON.stringify({ ok: false, error: 'Límite de notificaciones alcanzado. Inténtalo más tarde.' }), {
          status: 429,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }
    }

    // Limpiar saltos de línea del asunto para evitar inyección de cabeceras
    if (typeof payload.asunto === 'string') {
      payload.asunto = payload.asunto.replace(/[\r\n]+/g, ' ').trim().slice(0, 180)
    }

    // El remitente solo puede ser una dirección del dominio oficial.
    const remitenteRaw = String(payload.remitente || '').trim().toLowerCase()
    const remitente = /^[a-z0-9._%+-]+@genyoga\.studio$/.test(remitenteRaw)
      ? remitenteRaw
      : 'hola@genyoga.studio'

    // Escapar campos de texto libre antes de incrustarlos en el HTML.
    if (payload.datos && typeof payload.datos === 'object') {
      for (const key of Object.keys(payload.datos)) {
        const val = (payload.datos as Record<string, unknown>)[key]
        if (typeof val === 'string') (payload.datos as Record<string, unknown>)[key] = escapeHtml(val.slice(0, 500))
      }
    }

    const { asunto, html } = generarHtmlNotificacion(payload)
    let entregaExitosa = false
    let proveedor = 'none'
    let errorDetalle: string | null = null

    // 1. Obtener API key de Resend exclusivamente desde secretos de entorno
    const resendApiKey = Deno.env.get('RESEND_API_KEY')?.trim() || ''

    if (resendApiKey) {
      try {
        let fromHeader = `GEN Yoga <${remitente}>`
        let resendRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            from: fromHeader,
            to: [destinatario],
            subject: asunto,
            html: html
          })
        })
        let resendData = await resendRes.json()

        // Fallback controlado si el dominio oficial no está verificado en Resend todavía:
        if (!resendRes.ok && (JSON.stringify(resendData).includes('domain') || JSON.stringify(resendData).includes('verified') || resendRes.status === 403)) {
          console.warn('Dominio no verificado en Resend. Reintentando con remitente de pruebas onboarding@resend.dev...')
          fromHeader = `GEN Yoga <onboarding@resend.dev>`
          const retryRes = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${resendApiKey}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              from: fromHeader,
              to: [destinatario],
              subject: asunto,
              html: html
            })
          })
          const retryData = await retryRes.json()
          if (retryRes.ok && retryData?.id) {
            entregaExitosa = true
            proveedor = 'resend_onboarding'
            errorDetalle = null
          } else {
            errorDetalle = `Resend error: ${JSON.stringify(retryData || resendData)}`
          }
        } else if (resendRes.ok && resendData?.id) {
          entregaExitosa = true
          proveedor = 'resend'
        } else {
          errorDetalle = `Resend error: ${JSON.stringify(resendData)}`
        }
      } catch (err: any) {
        errorDetalle = `Resend fetch error: ${err.message}`
      }
    }

    // 2. Fallback de registro en base de datos si aún no hay clave externa configurada
    const estadoLog = entregaExitosa ? 'enviado' : (resendApiKey ? 'error_proveedor' : 'registrado_listo')

    try {
      await supabaseClient.from('notificaciones_email_log').insert({
        profesional_id: profesional_id || null,
        profesor_email: destinatario,
        evento: evento || 'creacion_clase',
        destinatario: destinatario,
        remitente: remitente,
        asunto: asunto,
        cuerpo_html: html,
        estado: estadoLog,
        detalles: {
          proveedor,
          actor_user_id: authData.user.id,
          error: errorDetalle,
          datos: payload.datos || {}
        }
      })
    } catch (dbErr) {
      console.warn('No se pudo registrar log en notificaciones_email_log:', dbErr)
    }

    return new Response(JSON.stringify({
      ok: true,
      delivered: entregaExitosa,
      status: estadoLog,
      message: entregaExitosa
        ? 'Correo enviado correctamente a la bandeja del profesor.'
        : 'Notificación registrada en el sistema de GEN Yoga.'
    }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  } catch (e: unknown) {
    console.error('Error en send-email-notification:', e)
    const status = (e as { status?: number })?.status || 500
    const msg = status >= 400 && status < 500 ? ((e as Error)?.message || 'Solicitud no permitida.') : 'Error interno.'
    return new Response(JSON.stringify({ ok: false, error: msg }), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    })
  }
})
