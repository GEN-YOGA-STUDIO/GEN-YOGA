-- Migración 202612190005: Renombrar las sesiones de Isabel de "Consulta PNI / Psicología" a "Consulta Nutrición"
-- Mantiene tipo_clase intacto para no alterar reservas existentes ni flujos de reserva.

UPDATE public.clases
   SET nombre = 'Consulta Nutrición',
       descripcion = CASE
         WHEN descripcion = 'Consulta Individual PNI / Psicología' THEN 'Consulta Individual de Nutrición / PNI'
         ELSE descripcion
       END
 WHERE profesor_id IN (SELECT id FROM public.profesionales WHERE nombre ILIKE '%isabel%')
   AND nombre = 'Consulta PNI / Psicología';
