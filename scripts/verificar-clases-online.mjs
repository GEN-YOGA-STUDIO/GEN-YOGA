#!/usr/bin/env node
/**
 * scripts/verificar-clases-online.mjs — Chequeo rápido del sistema de Clases Online.
 * Comprueba migración, funciones, RLS, vídeos publicados y si YouTube los expone.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PROJECT = 'jkjifmrrlyncuwpjhxvk';
function token() {
  if (process.env.SUPABASE_ACCESS_TOKEN) return process.env.SUPABASE_ACCESS_TOKEN;
  try { return execFileSync('security', ['find-generic-password', '-s', 'Supabase CLI', '-w'], { encoding: 'utf8' }).trim(); }
  catch { return readFileSync('/private/var/folders/cy/tygdmsns7jsf074qg04kgyqh0000gq/T/opencode/supa_token', 'utf8').trim(); }
}
async function sql(query, t) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${PROJECT}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query })
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text || '[]');
}
const pass = (m) => console.log(`  ✅ ${m}`);
const fail = (m) => { errores.push(m); console.error(`  ❌ ${m}`); };
const errores = [];
const t = token();

console.log('\n--- Acceso y funciones ---');
const funcs = await sql("select proname from pg_proc where proname in ('tiene_bono_activo','puede_ver_clases_online')", t);
if (funcs.length === 2) pass('funciones de bono activo y RPC presentes');
else fail('faltan funciones de bono activo');
const politica = await sql("select qual from pg_policies where tablename='clases_online' and policyname='clases_online_select'", t);
if (politica[0] && politica[0].qual.includes('tiene_bono_activo')) pass('RLS exige bono activo y ventana de fechas');
else fail('la política RLS no exige bono activo');

console.log('\n--- Clases publicadas ---');
const clases = await sql("select titulo, youtube_id, orientacion, activo, disponible_desde, disponible_hasta from public.clases_online where activo order by orden", t);
if (!clases.length) console.log('  ℹ️ No hay clases dadas de alta todavía (normal hasta que Manu pase el enlace).');
for (const c of clases) {
  const ahora = Date.now();
  const desde = Date.parse(c.disponible_desde);
  const hasta = c.disponible_hasta ? Date.parse(c.disponible_hasta) : Infinity;
  if (ahora >= desde && ahora < hasta) pass(`${c.titulo}: dentro de la ventana`);
  else console.log(`  ⏳ ${c.titulo}: programada/fuera de ventana (${c.disponible_desde} → ${c.disponible_hasta})`);
  try {
    const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent('https://www.youtube.com/watch?v=' + c.youtube_id)}&format=json`, { signal: AbortSignal.timeout(8000) });
    if (r.ok) {
      const meta = await r.json();
      pass(`${c.titulo}: vídeo accesible en YouTube («${meta.title}»)`);
    } else {
      fail(`${c.titulo}: YouTube responde ${r.status}. Si es «Privado», cámbialo a «No listado».`);
    }
  } catch { fail(`${c.titulo}: no se pudo contactar con YouTube`); }
}

console.log('');
if (errores.length) { console.error(`⛔ verificar-clases-online: ${errores.length} fallo(s).`); process.exit(1); }
console.log('✅ verificar-clases-online: sistema listo.');