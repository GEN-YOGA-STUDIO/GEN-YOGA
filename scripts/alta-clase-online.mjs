#!/usr/bin/env node
/**
 * scripts/alta-clase-online.mjs — Alta de clases grabadas en "Clases Online".
 *
 * Uso (solo hace falta el enlace):
 *   node scripts/alta-clase-online.mjs "https://youtu.be/XXXXXXXX"
 *   npm run alta:clase-online -- "https://youtu.be/XXXXXXXX" --titulo "Vinyasa suave"
 *
 * Opciones:
 *   --titulo, --descripcion, --fecha, --duracion, --profesora,
 *   --desde, --hasta, --vertical, --dry-run
 *
 * Por defecto: profesora Yanira, vídeo horizontal y ventana 7–17 enero de 2027
 * (ausencia). Con --vertical el reproductor de la app lo muestra en 9:16.
 * El título se toma del propio vídeo (oEmbed) si no se indica.
 * Avisa si el vídeo parece privado: los vídeos "Privado" NO funcionan en la app.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const flags = new Set();
const opts = {};
const urls = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--dry-run' || a === '--vertical') { flags.add(a); continue; }
  if (a.startsWith('--')) {
    const siguiente = args[i + 1];
    // Un flag nunca se consume como valor de otra opción (--vertical --dry-run).
    if (siguiente === undefined || siguiente.startsWith('--')) { opts[a.slice(2)] = true; continue; }
    opts[a.slice(2)] = args[++i];
    continue;
  }
  if (a.startsWith('-')) { flags.add(a); continue; }
  urls.push(a);
}
if (!urls.length) {
  console.error('Uso: node scripts/alta-clase-online.mjs <enlace de YouTube> [--titulo "..."] [--fecha 2027-01-08]');
  process.exit(1);
}

const PROJECT = 'jkjifmrrlyncuwpjhxvk';
const DESDE = opts.desde || '2027-01-07T00:00:00+01:00';
const HASTA = opts.hasta || '2027-01-17T23:59:59+01:00';
const PROFESORA = opts.profesora || 'Yanira';
const ORIENTACION = (flags.has('--vertical') || opts.orientacion === 'vertical') ? 'vertical' : 'horizontal';

function accessToken() {
  if (process.env.SUPABASE_ACCESS_TOKEN) return process.env.SUPABASE_ACCESS_TOKEN;
  try {
    return execFileSync('security', ['find-generic-password', '-s', 'Supabase CLI', '-w'], { encoding: 'utf8' }).trim();
  } catch {
    try {
      return readFileSync('/private/var/folders/cy/tygdmsns7jsf074qg04kgyqh0000gq/T/opencode/supa_token', 'utf8').trim();
    } catch {
      console.error('No se encontró el token de Supabase CLI (env SUPABASE_ACCESS_TOKEN).');
      process.exit(1);
    }
  }
}

async function sql(query, token) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${PROJECT}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query })
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${text.slice(0, 400)}`);
  return JSON.parse(text || '[]');
}

function extraerId(raw) {
  const texto = String(raw || '').trim();
  const patrones = [
    /youtu\.be\/([\w-]{8,})/,
    /[?&]v=([\w-]{8,})/,
    /youtube\.com\/(?:embed|v|shorts|live)\/([\w-]{8,})/,
    /^([\w-]{8,})$/
  ];
  for (const re of patrones) {
    const m = texto.match(re);
    if (m) return m[1].slice(0, 64);
  }
  return null;
}

function lit(v) {
  if (v === null || v === undefined) return 'null';
  return `'${String(v).replace(/\u0000/g, '').replace(/'/g, "''")}'`;
}

async function oembed(idVideo) {
  try {
    const url = `https://www.youtube.com/oembed?url=${encodeURIComponent('https://www.youtube.com/watch?v=' + idVideo)}&format=json`;
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

const token = flags.has('--dry-run') ? 'dry-run' : accessToken();
let fallos = 0;

for (let i = 0; i < urls.length; i++) {
  const id = extraerId(urls[i]);
  if (!id) {
    console.error(`❌ No se pudo sacar el ID de YouTube de: ${urls[i]}`);
    fallos++;
    continue;
  }
  const meta = await oembed(id);
  if (!meta) {
    console.warn(`⚠️  YouTube no devuelve metadatos para ${id}: puede ser PRIVADO (no funciona en la app) o el enlace es incorrecto.`);
    console.warn('   Si es un vídeo «No listado» recién subido, espera unos minutos y vuelve a intentarlo.');
  }
  const titulo = opts.titulo || (meta && meta.title) || `Clase con ${PROFESORA} · ${opts.fecha || 'enero 2027'}`;
  const descripcion = opts.descripcion || null;
  const fecha = opts.fecha || null;
  const duracion = opts.duracion ? Number(opts.duracion) : null;
  const orden = 100 - i;

  console.log(`\n▶ ${urls[i]}`);
  console.log(`  ID: ${id} · Título: ${titulo} · Profesora: ${PROFESORA} · Formato: ${ORIENTACION}`);
  console.log(`  Ventana: ${DESDE} → ${HASTA}`);

  const insert = `
    insert into public.clases_online
      (titulo, descripcion, origen, youtube_id, profesor_nombre, fecha_clase, duracion_minutos,
       orientacion, disponible_desde, disponible_hasta, activo, orden, autor_id)
    values
      (${lit(titulo)}, ${lit(descripcion)}, 'youtube', ${lit(id)}, ${lit(PROFESORA)},
       ${lit(fecha)}, ${duracion && Number.isFinite(duracion) ? duracion : 'null'},
       ${lit(ORIENTACION)}, ${lit(DESDE)}, ${lit(HASTA)}, true, ${orden}, null)
    returning id, titulo, youtube_id, orientacion, disponible_desde, disponible_hasta;
  `;
  if (flags.has('--dry-run')) {
    console.log('  (dry-run) SQL generado:', insert.trim().replace(/\s+/g, ' ').slice(0, 220));
    continue;
  }
  try {
    const fila = (await sql(insert, token))[0];
    console.log(`  ✅ dada de alta: ${fila.id}`);
    console.log(`     Se mostrará en la app desde el 7 al 17 de enero de 2027 solo con bono activo.`);
  } catch (e) {
    console.error(`  ❌ ${e.message}`);
    fallos++;
  }
}

if (!flags.has('--dry-run')) {
  try {
    const activas = await sql("select titulo, youtube_id, orientacion, disponible_desde, disponible_hasta from public.clases_online where activo order by orden asc", token);
    console.log(`\n📋 Clases Online activas ahora: ${activas.length}`);
    activas.forEach((c) => console.log(`   · ${c.titulo} (${c.youtube_id}, ${c.orientacion}) ${c.disponible_desde} → ${c.disponible_hasta}`));
  } catch { /* el resumen es informativo */ }
}

if (fallos) process.exit(1);
console.log('\n✅ Listo. No hace falta tocar el código: la app ya está preparada.');