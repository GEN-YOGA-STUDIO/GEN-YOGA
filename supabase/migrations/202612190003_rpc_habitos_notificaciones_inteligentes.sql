-- Migración 202612190003: RPC obtener_perfil_habitos_usuario para notificaciones inteligentes de retorno
-- Calcula de forma segura (para el propio usuario autenticado auth.uid()) sus hábitos de práctica:
-- cadencia habitual, clase/profesor/día/hora favoritos, saldo/bonos disponibles, si solo vino con
-- bienvenida y la próxima clase recomendada en parrilla que mejor encaja con su perfil.

CREATE OR REPLACE FUNCTION public.obtener_perfil_habitos_usuario()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  WITH me AS (
    SELECT
      p.id,
      coalesce(nullif(split_part(trim(coalesce(p.nombre, '')), ' ', 1), ''), '') AS primer_nombre,
      coalesce(p.bonos, 0)::int AS bonos_perfil,
      coalesce(p.saldo_clases_gratis, 0)::int AS saldo_bienvenida,
      coalesce(p.bono_mensual_activo, false) AS flag_mensual_activo,
      p.bono_mensual_fin
    FROM public.profiles p
    WHERE p.id = auth.uid()
  ),
  pack_credits AS (
    SELECT
      coalesce(sum(cp.credits_remaining), 0)::int AS pack_restantes,
      min(cp.expires_at) FILTER (WHERE cp.credits_remaining > 0 AND cp.expires_at > now()) AS proxima_caducidad_pack
    FROM public.class_credit_packs cp
    WHERE cp.user_id = auth.uid()
      AND cp.credits_remaining > 0
      AND (cp.expires_at IS NULL OR cp.expires_at > now())
  ),
  active_unlimited AS (
    SELECT
      max(up.ends_at) AS fin_ilimitado
    FROM public.unlimited_membership_periods up
    WHERE up.user_id = auth.uid()
      AND up.ends_at > now()
  ),
  active_monthly AS (
    SELECT
      mp.plan_type,
      mp.ends_at
    FROM public.monthly_membership_periods mp
    WHERE mp.user_id = auth.uid()
      AND mp.ends_at > now()
    ORDER BY mp.ends_at DESC
    LIMIT 1
  ),
  my_bookings AS (
    SELECT
      r.id,
      c.id AS clase_id,
      c.nombre AS clase_nombre,
      c.fecha_inicio,
      c.fecha_inicio AT TIME ZONE 'Europe/Madrid' AS fecha_madrid,
      coalesce(pr.nombre, '') AS profesor_nombre,
      (
        coalesce(r.saldo_gratis_descontado, false) IS true
        OR lower(trim(coalesce(r.tipo_reserva, ''))) IN ('bienvenida', 'gratis_bienvenida')
      ) AS es_bienvenida
    FROM public.reservas_yoga r
    JOIN public.clases c ON c.id = r.clase_id
    LEFT JOIN public.profesionales pr ON pr.id = c.profesor_id
    WHERE r.user_id = auth.uid()
      AND r.estado = 'confirmada'
      AND c.activa IS true
      AND lower(trim(coalesce(c.tipo_clase, 'yoga'))) NOT IN ('psicologia', 'nutricion')
  ),
  past_bookings AS (
    SELECT
      mb.*,
      lag(mb.fecha_inicio) OVER (ORDER BY mb.fecha_inicio) AS prev_fecha
    FROM my_bookings mb
    WHERE mb.fecha_inicio <= now()
  ),
  cadence AS (
    SELECT
      count(*)::int AS total_pasadas,
      count(*) FILTER (WHERE es_bienvenida)::int AS pasadas_bienvenida,
      max(fecha_inicio) AS ultima_clase,
      round(
        avg(EXTRACT(EPOCH FROM (fecha_inicio - prev_fecha)) / 86400.0)
          FILTER (WHERE prev_fecha IS NOT NULL AND EXTRACT(EPOCH FROM (fecha_inicio - prev_fecha)) > 3600)
      )::int AS cadencia_media_dias
    FROM past_bookings
  ),
  future_booking AS (
    SELECT
      count(*)::int AS total_futuras,
      min(fecha_inicio) AS proxima_clase_reservada
    FROM my_bookings
    WHERE fecha_inicio > now()
  ),
  fav_class AS (
    SELECT clase_nombre, count(*) AS cnt
    FROM my_bookings
    WHERE nullif(trim(coalesce(clase_nombre, '')), '') IS NOT NULL
    GROUP BY clase_nombre
    ORDER BY cnt DESC, max(fecha_inicio) DESC
    LIMIT 1
  ),
  fav_prof AS (
    SELECT profesor_nombre, count(*) AS cnt
    FROM my_bookings
    WHERE nullif(trim(coalesce(profesor_nombre, '')), '') IS NOT NULL
    GROUP BY profesor_nombre
    ORDER BY cnt DESC, max(fecha_inicio) DESC
    LIMIT 1
  ),
  fav_day AS (
    SELECT EXTRACT(DOW FROM fecha_madrid)::int AS dow, count(*) AS cnt
    FROM my_bookings
    GROUP BY 1
    ORDER BY cnt DESC
    LIMIT 1
  ),
  fav_hour AS (
    SELECT EXTRACT(HOUR FROM fecha_madrid)::int AS hr, count(*) AS cnt
    FROM my_bookings
    GROUP BY 1
    ORDER BY cnt DESC
    LIMIT 1
  ),
  recommended_class AS (
    SELECT
      c.id,
      c.nombre,
      c.fecha_inicio,
      coalesce(pr.nombre, '') AS profesor_nombre
    FROM public.clases c
    LEFT JOIN public.profesionales pr ON pr.id = c.profesor_id
    LEFT JOIN fav_class fc ON true
    LEFT JOIN fav_prof fp ON true
    LEFT JOIN fav_day fd ON true
    LEFT JOIN fav_hour fh ON true
    WHERE c.activa IS true
      AND lower(trim(coalesce(c.tipo_clase, 'yoga'))) = 'yoga'
      AND c.fecha_inicio > now() + interval '12 hours'
      AND c.fecha_inicio <= now() + interval '14 days'
      AND NOT EXISTS (
        SELECT 1 FROM public.reservas_yoga ry
        WHERE ry.clase_id = c.id AND ry.user_id = auth.uid() AND ry.estado = 'confirmada'
      )
      AND (
        SELECT count(*) FROM public.reservas_yoga ry2
        WHERE ry2.clase_id = c.id AND ry2.estado = 'confirmada'
      ) < coalesce(c.capacidad_max, 10)
    ORDER BY
      (CASE WHEN fc.clase_nombre IS NOT NULL AND lower(c.nombre) = lower(fc.clase_nombre) THEN 4 ELSE 0 END)
      + (CASE WHEN fp.profesor_nombre IS NOT NULL AND lower(coalesce(pr.nombre, '')) = lower(fp.profesor_nombre) THEN 2 ELSE 0 END)
      + (CASE WHEN fd.dow IS NOT NULL AND EXTRACT(DOW FROM (c.fecha_inicio AT TIME ZONE 'Europe/Madrid'))::int = fd.dow THEN 2 ELSE 0 END)
      + (CASE WHEN fh.hr IS NOT NULL AND abs(EXTRACT(HOUR FROM (c.fecha_inicio AT TIME ZONE 'Europe/Madrid'))::int - fh.hr) <= 2 THEN 1 ELSE 0 END) DESC,
      c.fecha_inicio ASC
    LIMIT 1
  )
  SELECT jsonb_build_object(
    'user_id', me.id,
    'primer_nombre', me.primer_nombre,
    'total_clases', coalesce(cad.total_pasadas, 0),
    'solo_bienvenida', (coalesce(cad.total_pasadas, 0) > 0 AND coalesce(cad.total_pasadas, 0) = coalesce(cad.pasadas_bienvenida, 0)),
    'tiene_bienvenida_pendiente', (me.saldo_bienvenida > 0),
    'tiene_ilimitado', (me.flag_mensual_activo IS true AND (me.bono_mensual_fin IS NULL OR me.bono_mensual_fin > now())) OR (au.fin_ilimitado IS NOT NULL),
    'plan_mensual_activo', am.plan_type,
    'clases_bono_disponibles', greatest(me.bonos_perfil, coalesce(pc.pack_restantes, 0)),
    'dias_caducidad_bono', CASE
      WHEN pc.proxima_caducidad_pack IS NOT NULL THEN greatest(0, floor(EXTRACT(EPOCH FROM (pc.proxima_caducidad_pack - now())) / 86400.0)::int)
      ELSE NULL
    END,
    'ultima_clase', cad.ultima_clase,
    'cadencia_media_dias', cad.cadencia_media_dias,
    'tiene_futura', (coalesce(fb.total_futuras, 0) > 0),
    'proxima_clase_reservada', fb.proxima_clase_reservada,
    'clase_favorita', (SELECT clase_nombre FROM fav_class),
    'profesor_favorito', (SELECT profesor_nombre FROM fav_prof),
    'dia_semana_favorito', (SELECT dow FROM fav_day),
    'hora_favorita', (SELECT hr FROM fav_hour),
    'recomendada', (
      SELECT jsonb_build_object(
        'clase_id', rc.id,
        'nombre', rc.nombre,
        'fecha_inicio', rc.fecha_inicio,
        'profesor', rc.profesor_nombre
      )
      FROM recommended_class rc
    )
  )
  FROM me
  LEFT JOIN pack_credits pc ON true
  LEFT JOIN active_unlimited au ON true
  LEFT JOIN active_monthly am ON true
  LEFT JOIN cadence cad ON true
  LEFT JOIN future_booking fb ON true;
$function$;

REVOKE ALL ON FUNCTION public.obtener_perfil_habitos_usuario() FROM public;
GRANT EXECUTE ON FUNCTION public.obtener_perfil_habitos_usuario() TO authenticated, service_role;
