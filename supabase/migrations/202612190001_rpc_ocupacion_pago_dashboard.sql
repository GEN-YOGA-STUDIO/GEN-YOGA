-- Migración 202612190001: RPC admin de ocupación global y ocupación de pago (Yoga) para el Dashboard
-- Devuelve por cada clase solicitada (sin límite temporal de 2 horas) tanto el total de plazas
-- ocupadas confirmadas como las plazas ocupadas de pago en clases de yoga (excluyendo bienvenida,
-- clases gratuitas, invitados e inscripciones manual_admin).

CREATE OR REPLACE FUNCTION public.obtener_ocupacion_dashboard_admin(p_clase_ids bigint[])
RETURNS TABLE(clase_id bigint, ocupadas bigint, ocupadas_pago bigint)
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
  requested_classes AS (
    SELECT c.id,
           coalesce(c.es_gratuita, false) AS es_gratuita
      FROM public.clases c
      CROSS JOIN caller_ok
     WHERE c.id = ANY(coalesce(p_clase_ids, array[]::bigint[]))
       AND c.activa IS true
       AND lower(trim(coalesce(c.tipo_clase, ''))) IN (
             'yoga', 'taller', 'especial', 'clase_especial', 'psicologia', 'nutricion'
           )
  ),
  all_confirmed AS (
    SELECT
      r.clase_id,
      (
        req.es_gratuita IS false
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
      ) AS es_pago_yoga
    FROM public.reservas_yoga r
    JOIN requested_classes req ON req.id = r.clase_id
    WHERE r.estado = 'confirmada'

    UNION ALL

    SELECT rp.clase_id, false AS es_pago_yoga
    FROM public.reservas_psicologia rp
    JOIN requested_classes req ON req.id = rp.clase_id
    WHERE rp.estado = 'confirmada'

    UNION ALL

    SELECT rn.clase_id, false AS es_pago_yoga
    FROM public.reservas_nutricion rn
    JOIN requested_classes req ON req.id = rn.clase_id
    WHERE rn.estado = 'confirmada'
  )
  SELECT
    ac.clase_id,
    count(*)::bigint AS ocupadas,
    count(*) FILTER (WHERE ac.es_pago_yoga)::bigint AS ocupadas_pago
  FROM all_confirmed ac
  GROUP BY ac.clase_id;
$function$;

REVOKE ALL ON FUNCTION public.obtener_ocupacion_dashboard_admin(bigint[]) FROM public;
GRANT EXECUTE ON FUNCTION public.obtener_ocupacion_dashboard_admin(bigint[]) TO authenticated, service_role;
