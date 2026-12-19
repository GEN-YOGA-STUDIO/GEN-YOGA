-- Migración 202612190002: RPC admin de retención (tasa que repite) y abandono en Yoga
-- Devuelve una fila por alumno de Yoga que ya ha asistido al menos a 1 clase (excluyendo staff),
-- con su cohorte (vino con bono de bienvenida o no), nº de clases totales y de pago,
-- última clase, si tiene reserva futura, si repite (>=2 clases) y si ha abandonado (>30d sin venir ni reserva futura).

CREATE OR REPLACE FUNCTION public.obtener_retencion_yoga_admin()
RETURNS TABLE(
  user_id uuid,
  nombre text,
  email text,
  telefono text,
  total_clases bigint,
  clases_bienvenida bigint,
  clases_pago bigint,
  primera_clase timestamptz,
  ultima_clase timestamptz,
  tiene_futura boolean,
  activo_30d boolean,
  repite boolean,
  abandona boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  WITH caller_ok AS (
    SELECT 1
    WHERE auth.role() = 'service_role'
       OR EXISTS (
            SELECT 1
              FROM public.profiles p
             WHERE p.id = auth.uid()
               AND lower(trim(coalesce(p.rol, ''))) = 'admin'
          )
  ),
  yoga_bookings AS (
    SELECT
      r.user_id,
      coalesce(
        nullif(trim(concat_ws(' ', p.nombre, p.apellidos)), ''),
        p.email,
        'Alumno/a'
      ) AS nombre,
      coalesce(p.email, '') AS email,
      coalesce(p.telefono, '') AS telefono,
      c.fecha_inicio,
      (
        coalesce(r.saldo_gratis_descontado, false) IS true
        OR lower(trim(coalesce(r.tipo_reserva, ''))) IN ('bienvenida', 'gratis_bienvenida')
      ) AS es_bienvenida,
      (
        coalesce(c.es_gratuita, false) IS false
        AND coalesce(r.saldo_gratis_descontado, false) IS false
        AND r.beneficio_invitado_de IS NULL
        AND r.parent_reserva_id IS NULL
        AND lower(trim(coalesce(r.tipo_reserva, ''))) NOT IN (
              'bienvenida', 'gratis_bienvenida', 'gratuita', 'manual_admin', 'compania'
            )
        AND (
          coalesce(r.usado_bono_mensual, false) IS true
          OR coalesce(r.bono_descontado, false) IS true
          OR r.class_pack_id IS NOT NULL
          OR lower(trim(coalesce(r.tipo_reserva, ''))) IN (
               'pack_normal', 'bono_clases', 'bono', 'clase_suelta',
               'bono_inicial', 'inicial', 'bono_mensual', 'mensual',
               'ilimitado', 'bono_ilimitado', 'clase_especial',
               'clase_especial_ilimitado', 'taller', 'reprogramacion_taller'
             )
        )
      ) AS es_pago
    FROM public.reservas_yoga r
    CROSS JOIN caller_ok
    JOIN public.clases c ON c.id = r.clase_id
    LEFT JOIN public.profiles p ON p.id = r.user_id
    WHERE r.estado = 'confirmada'
      AND r.user_id IS NOT NULL
      AND c.activa IS true
      AND lower(trim(coalesce(c.tipo_clase, 'yoga'))) NOT IN ('psicologia', 'nutricion')
      AND lower(trim(coalesce(p.rol, 'cliente'))) NOT IN ('admin', 'profesor', 'psicologia', 'nutricion', 'staff')
  ),
  agg AS (
    SELECT
      yb.user_id,
      max(yb.nombre) AS nombre,
      max(yb.email) AS email,
      max(yb.telefono) AS telefono,
      count(*)::bigint AS total_clases,
      count(*) FILTER (WHERE yb.es_bienvenida)::bigint AS clases_bienvenida,
      count(*) FILTER (WHERE yb.es_pago)::bigint AS clases_pago,
      min(yb.fecha_inicio) AS primera_clase,
      max(yb.fecha_inicio) FILTER (WHERE yb.fecha_inicio <= now()) AS ultima_clase_pasada,
      max(yb.fecha_inicio) AS ultima_clase,
      bool_or(yb.fecha_inicio <= now()) AS ha_venido,
      bool_or(yb.fecha_inicio > now()) AS tiene_futura,
      bool_or(yb.fecha_inicio >= now() - interval '30 days' AND yb.fecha_inicio <= now()) AS vino_30d
    FROM yoga_bookings yb
    GROUP BY yb.user_id
  )
  SELECT
    a.user_id,
    a.nombre,
    a.email,
    a.telefono,
    a.total_clases,
    a.clases_bienvenida,
    a.clases_pago,
    a.primera_clase,
    coalesce(a.ultima_clase_pasada, a.ultima_clase) AS ultima_clase,
    a.tiene_futura,
    (a.vino_30d OR a.tiene_futura) AS activo_30d,
    (a.total_clases >= 2) AS repite,
    (NOT a.vino_30d AND NOT a.tiene_futura) AS abandona
  FROM agg a
  WHERE a.ha_venido IS true
  ORDER BY coalesce(a.ultima_clase_pasada, a.ultima_clase) DESC;
$function$;

REVOKE ALL ON FUNCTION public.obtener_retencion_yoga_admin() FROM public;
GRANT EXECUTE ON FUNCTION public.obtener_retencion_yoga_admin() TO authenticated, service_role;
