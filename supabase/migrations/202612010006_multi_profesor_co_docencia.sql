-- ============================================================================
-- Migración 202612010006: Co-docencia (profesor2_id) y duraciones arbitrarias
-- ============================================================================
-- 1. Añade `clases.profesor2_id` (bigint, nullable) como co-profesor/a
--    secundario para clases impartidas por más de un profesional
--    (p. ej. masterclasses con Yanira + Ángel).
--    `profesor_id` sigue siendo el profesor/a principal: toda la lógica de
--    reservas, bonos, ocupación y notificaciones existente no cambia.
--    NOTA: se crea SIN constraint FK a propósito. Un segundo FK a
--    `profesionales` haría ambiguos todos los embeds PostgREST
--    `profesionales(...)` repartidos por el frontend (PGRST201).
-- 2. Extiende el trigger de solapamiento para validar los DOS profesores.
-- 3. Extiende los triggers de horarios restringidos de Yanira y Ángel para
--    que también apliquen cuando figuran como co-profesor.
-- 4. Actualiza `get_public_weekly_schedule` y la vista `sesiones` para
--    exponer el segundo profesor.
-- 5. `duracion_minutos` ya es entero libre (sin CHECK): las duraciones
--    arbitrarias (p. ej. 150 min) no requieren cambio de esquema.
-- ============================================================================

begin;

-- 1. Columna co-profesor -----------------------------------------------------
alter table public.clases
  add column if not exists profesor2_id bigint;

comment on column public.clases.profesor2_id is
  'Co-profesor/a secundario (co-docencia, p. ej. masterclasses). NULL = clase unipersonal. Sin FK para no romper embeds PostgREST de profesionales.';

-- Un profesor no puede ser a la vez principal y secundario de la misma clase
alter table public.clases
  drop constraint if exists clases_profesor2_distinto;
alter table public.clases
  add constraint clases_profesor2_distinto
  check (profesor2_id is null or profesor_id is null or profesor2_id <> profesor_id);

create index if not exists idx_clases_profesor2_fecha
  on public.clases (profesor2_id, fecha_inicio)
  where profesor2_id is not null;

-- 2. Trigger de solapamiento con dos profesores ------------------------------
create or replace function public.check_clases_schedule_no_overlap()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $function$
declare
  v_conflict record;
begin
  -- Una edición ajena al horario (nombre, aforo, imagen, etc.) no debe
  -- revalidar ni bloquear solapamientos históricos ya existentes.
  if tg_op = 'UPDATE'
     and new.profesor_id is not distinct from old.profesor_id
     and new.profesor2_id is not distinct from old.profesor2_id
     and new.fecha_inicio is not distinct from old.fecha_inicio
     and new.fecha_fin is not distinct from old.fecha_fin
     and new.activa is not distinct from old.activa
     and new.tipo_clase is not distinct from old.tipo_clase then
    return new;
  end if;

  -- Solo validar si la clase está activa y tiene fechas válidas
  if new.activa = false or new.fecha_inicio is null or new.fecha_fin is null then
    return new;
  end if;

  -- 1. Validar que NINGUNO de los profesores (principal o co-profesor)
  --    tenga otra clase o consulta solapada, en cualquier posición.
  if new.profesor_id is not null or new.profesor2_id is not null then
    select c.id, c.nombre, c.fecha_inicio, c.fecha_fin,
           trim(coalesce(p.nombre, '') || ' ' || coalesce(p.apellidos, '')) as prof_name
      into v_conflict
      from public.clases c
      left join public.profesionales p on p.id = (
        case
          when new.profesor_id is not null
               and (c.profesor_id = new.profesor_id or c.profesor2_id = new.profesor_id)
            then new.profesor_id
          else new.profesor2_id
        end
      )
     where c.activa = true
       and c.id <> coalesce(new.id, 0)
       and (new.fecha_inicio < c.fecha_fin and new.fecha_fin > c.fecha_inicio)
       and (
         (new.profesor_id is not null
           and (c.profesor_id = new.profesor_id or c.profesor2_id = new.profesor_id))
         or (new.profesor2_id is not null
           and (c.profesor_id = new.profesor2_id or c.profesor2_id = new.profesor2_id))
       )
     limit 1;

    if v_conflict.id is not null then
      raise exception 'Conflicto de horario: % ya tiene la clase o sesión "%" de % a %',
        trim(v_conflict.prof_name),
        v_conflict.nombre,
        to_char(v_conflict.fecha_inicio at time zone 'Europe/Madrid', 'YYYY-MM-DD HH24:MI'),
        to_char(v_conflict.fecha_fin at time zone 'Europe/Madrid', 'HH24:MI');
    end if;
  end if;

  -- 2. Validar que no haya dos clases presenciales de estudio (yoga / taller) solapadas en la sala
  if lower(btrim(coalesce(new.tipo_clase, 'yoga'))) in ('yoga', 'taller', 'especial', '')
     or new.tipo_clase is null
     or lower(btrim(coalesce(new.tipo_clase, ''))) not in ('psicologia', 'nutricion') then

    select c.id, c.nombre, c.fecha_inicio, c.fecha_fin, coalesce(p.nombre, '') || ' ' || coalesce(p.apellidos, '') as prof_name
      into v_conflict
      from public.clases c
      left join public.profesionales p on p.id = c.profesor_id
     where (
       lower(btrim(coalesce(c.tipo_clase, 'yoga'))) in ('yoga', 'taller', 'especial', '')
       or c.tipo_clase is null
       or lower(btrim(coalesce(c.tipo_clase, ''))) not in ('psicologia', 'nutricion')
     )
       and c.activa = true
       and c.id <> coalesce(new.id, 0)
       and (new.fecha_inicio < c.fecha_fin and new.fecha_fin > c.fecha_inicio)
     limit 1;

    if v_conflict.id is not null then
      raise exception 'Conflicto de sala en el estudio: ya existe la clase "%" (con %) de % a %',
        v_conflict.nombre,
        trim(v_conflict.prof_name),
        to_char(v_conflict.fecha_inicio at time zone 'Europe/Madrid', 'YYYY-MM-DD HH24:MI'),
        to_char(v_conflict.fecha_fin at time zone 'Europe/Madrid', 'HH24:MI');
    end if;
  end if;

  return new;
end;
$function$;

drop trigger if exists trg_check_clases_schedule_no_overlap on public.clases;
create trigger trg_check_clases_schedule_no_overlap
  before insert or update of profesor_id, profesor2_id, fecha_inicio, fecha_fin, activa, tipo_clase on public.clases
  for each row
  execute function public.check_clases_schedule_no_overlap();

-- 3. Horarios restringidos de Yanira (10:30 prohibido) ------------------------
create or replace function public.fn_reject_yanira_1030_slots()
returns trigger
language plpgsql
as $$
declare
  v_is_yanira boolean;
  v_start_madrid text;
  v_dow integer;
begin
  select exists(
    select 1
    from public.profesionales p
    where p.id in (new.profesor_id, new.profesor2_id)
      and (lower(coalesce(p.nombre, '')) like '%yanira%'
           or lower(coalesce(p.email, '')) like 'yanira%'
           or lower(coalesce(p.email, '')) like 'yaniumana%')
  ) into v_is_yanira;

  if v_is_yanira then
    v_start_madrid := to_char(new.fecha_inicio at time zone 'Europe/Madrid', 'HH24:MI');
    v_dow := extract(isodow from new.fecha_inicio at time zone 'Europe/Madrid')::integer;

    if v_start_madrid = '10:30' and v_dow in (2, 3, 4, 5) then
      raise exception 'Horario no permitido para Yanira: las clases matinales de Power Vinyasa son de 09:30 a 10:30, no a las 10:30.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_reject_yanira_1030_slots on public.clases;
create trigger trg_reject_yanira_1030_slots
before insert or update of profesor_id, profesor2_id, fecha_inicio on public.clases
for each row
execute function public.fn_reject_yanira_1030_slots();

-- 4. Horarios restringidos de Ángel (18:00-19:00 y >= 21:00 prohibidos) -------
create or replace function public.fn_reject_angel_invalid_slots()
returns trigger
language plpgsql
as $$
declare
  v_is_angel boolean;
  v_start_madrid text;
  v_end_madrid text;
begin
  select exists(
    select 1
    from public.profesionales p
    where p.id in (new.profesor_id, new.profesor2_id)
      and (lower(coalesce(p.nombre, '')) like '%angel%'
           or lower(coalesce(p.nombre, '')) like '%ángel%'
           or lower(coalesce(p.email, '')) like 'angel%')
  ) into v_is_angel;

  if v_is_angel then
    v_start_madrid := to_char(new.fecha_inicio at time zone 'Europe/Madrid', 'HH24:MI');
    v_end_madrid := to_char(new.fecha_fin at time zone 'Europe/Madrid', 'HH24:MI');

    -- Prohibir 18:00 a 19:00 (debe ser 18:00 a 19:15)
    if v_start_madrid = '18:00' and (new.duracion_minutos = 60 or v_end_madrid = '19:00') then
      raise exception 'Horario inválido para Ángel: las clases de las 18:00 deben ser de 75 min (18:00 a 19:15), no de 18:00 a 19:00';
    end if;

    -- Prohibir clases tardías (>= 21:00 o 21:45 a 23:00)
    if v_start_madrid >= '21:00' or v_start_madrid = '21:45' or v_end_madrid = '23:00' then
      raise exception 'Horario inválido para Ángel: no existen clases a partir de las 21:00 ni de 21:45 a 23:00';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_reject_angel_invalid_slots on public.clases;
create trigger trg_reject_angel_invalid_slots
before insert or update of profesor_id, profesor2_id, fecha_inicio, fecha_fin on public.clases
for each row
execute function public.fn_reject_angel_invalid_slots();

-- 5. get_public_weekly_schedule con segundo profesor -------------------------
-- (se recrea porque cambia el tipo de retorno: hay que hacer DROP primero)
drop function if exists public.get_public_weekly_schedule(date);

create function public.get_public_weekly_schedule(p_week_start date)
returns table(
  id bigint,
  nombre text,
  fecha_inicio timestamp with time zone,
  fecha_fin timestamp with time zone,
  duracion_minutos integer,
  capacidad_max integer,
  profesor_id bigint,
  tipo_clase text,
  tipo_clase_id bigint,
  activa boolean,
  es_especial boolean,
  ocupadas bigint,
  plazas_libres bigint,
  completa boolean,
  profesor_nombre text,
  profesor_apellidos text,
  profesor_color text,
  profesor_visible_publico boolean,
  profesor2_id bigint,
  profesor2_nombre text,
  profesor2_apellidos text,
  profesor2_color text
)
language sql
stable security definer
set search_path to 'pg_catalog', 'public'
as $function$
  WITH confirmed_bookings AS (
    SELECT clase_id FROM public.reservas_yoga WHERE estado = 'confirmada'
    UNION ALL
    SELECT clase_id FROM public.reservas_psicologia WHERE estado = 'confirmada'
    UNION ALL
    SELECT clase_id FROM public.reservas_nutricion WHERE estado = 'confirmada'
  ), class_counts AS (
    SELECT clase_id, count(*)::bigint AS spots
    FROM confirmed_bookings
    GROUP BY clase_id
  )
  SELECT
    c.id,
    c.nombre,
    c.fecha_inicio,
    c.fecha_fin,
    c.duracion_minutos,
    CASE
      WHEN lower(trim(coalesce(c.tipo_clase, ''))) = 'yoga'
        THEN CASE WHEN c.capacidad_max > 0 AND c.capacidad_max <= 10 THEN c.capacidad_max ELSE 10 END
      ELSE greatest(0, coalesce(c.capacidad_max, 10))
    END AS capacidad_max,
    c.profesor_id,
    c.tipo_clase,
    c.tipo_clase_id,
    c.activa,
    coalesce(c.es_especial, false) AS es_especial,
    coalesce(cc.spots, 0)::bigint AS ocupadas,
    greatest(0, (
      CASE
        WHEN lower(trim(coalesce(c.tipo_clase, ''))) = 'yoga'
          THEN CASE WHEN c.capacidad_max > 0 AND c.capacidad_max <= 10 THEN c.capacidad_max ELSE 10 END
        ELSE greatest(0, coalesce(c.capacidad_max, 10))
      END
    ) - coalesce(cc.spots, 0))::bigint AS plazas_libres,
    (coalesce(cc.spots, 0) >= (
      CASE
        WHEN lower(trim(coalesce(c.tipo_clase, ''))) = 'yoga'
          THEN CASE WHEN c.capacidad_max > 0 AND c.capacidad_max <= 10 THEN c.capacidad_max ELSE 10 END
        ELSE greatest(0, coalesce(c.capacidad_max, 10))
      END
    )) AS completa,
    p.nombre AS profesor_nombre,
    p.apellidos AS profesor_apellidos,
    p.color AS profesor_color,
    coalesce(p.visible_publico, true) AS profesor_visible_publico,
    c.profesor2_id,
    p2.nombre AS profesor2_nombre,
    p2.apellidos AS profesor2_apellidos,
    p2.color AS profesor2_color
  FROM public.clases c
  LEFT JOIN public.profesionales p ON p.id = c.profesor_id
  LEFT JOIN public.profesionales p2 ON p2.id = c.profesor2_id
  LEFT JOIN class_counts cc ON cc.clase_id = c.id
  WHERE c.activa = true
    AND (
      c.tipo_clase IN ('yoga', 'taller', 'clase_especial', 'especial')
      OR coalesce(c.es_especial, false) = true
      OR coalesce(p.visible_publico, true) = true
    )
    AND (c.fecha_inicio AT TIME ZONE 'Europe/Madrid')::date >= p_week_start
    AND (c.fecha_inicio AT TIME ZONE 'Europe/Madrid')::date < p_week_start + 7
  ORDER BY c.fecha_inicio;
$function$;

revoke all on function public.get_public_weekly_schedule(date) from public;
grant execute on function public.get_public_weekly_schedule(date) to anon, authenticated, service_role;

-- 6. Vista 'sesiones': exponer el co-profesor de forma aditiva ---------------
create or replace view public.sesiones as
select
  c.id,
  c.nombre,
  c.tipo_clase,
  c.fecha_inicio,
  c.fecha_fin,
  c.duracion_minutos,
  c.capacidad_max,
  c.profesor_id,
  p.nombre as profesional_nombre,
  p.apellidos as profesional_apellidos,
  p.email as profesional_email,
  p.foto_url as profesional_foto_url,
  c.activa,
  c.es_especial,
  c.es_gratuita,
  c.created_at,
  c.updated_at,
  c.profesor2_id,
  p2.nombre as profesional2_nombre,
  p2.apellidos as profesional2_apellidos,
  p2.email as profesional2_email,
  p2.foto_url as profesional2_foto_url
from public.clases c
left join public.profesionales p on p.id = c.profesor_id
left join public.profesionales p2 on p2.id = c.profesor2_id;

-- 7. Inscripción manual gratuita de administrador/profesor (sin descontar bono) --
create or replace function public.admin_inscribir_manual_sin_coste(
  p_clase_id bigint,
  p_user_id uuid
)
returns void
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_class_active boolean;
  v_starts_at timestamptz;
begin
  if v_actor_id is null then
    raise exception 'Debes iniciar sesión.' using errcode = '42501';
  end if;
  if p_clase_id is null or p_clase_id <= 0 or p_user_id is null then
    raise exception 'La solicitud de inscripción no es válida.' using errcode = '22023';
  end if;

  select lower(trim(coalesce(rol, ''))) into v_actor_role
    from public.profiles where id = v_actor_id;
  if not found or v_actor_role not in ('admin', 'profesor', 'trabajador', 'profesional') then
    raise exception 'Solo el equipo autorizado puede realizar inscripciones manuales.' using errcode = '42501';
  end if;

  perform 1 from public.profiles where id = p_user_id;
  if not found then
    raise exception 'No se encontró el perfil del alumno.' using errcode = 'P0002';
  end if;

  select coalesce(activa, true), fecha_inicio
    into v_class_active, v_starts_at
    from public.clases
   where id = p_clase_id
   for update;
  if not found or not v_class_active or v_starts_at is null then
    raise exception 'La clase o evento especificado no está disponible.' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.reservas_yoga
     where clase_id = p_clase_id and user_id = p_user_id and estado = 'confirmada'
  ) or exists (
    select 1 from public.reservas_psicologia
     where clase_id = p_clase_id and user_id = p_user_id and estado = 'confirmada'
  ) then
    raise exception 'Este alumno ya tiene una reserva confirmada para este horario.' using errcode = '23505';
  end if;

  insert into public.reservas_yoga
    (clase_id, user_id, estado, usado_bono_mensual, bono_descontado, class_pack_id, saldo_gratis_descontado, tipo_reserva)
  values
    (p_clase_id, p_user_id, 'confirmada', false, false, null, false, 'manual_admin');
end;
$function$;

revoke all on function public.admin_inscribir_manual_sin_coste(bigint, uuid) from public, anon;
grant execute on function public.admin_inscribir_manual_sin_coste(bigint, uuid) to authenticated, service_role;

notify pgrst, 'reload schema';

commit;
