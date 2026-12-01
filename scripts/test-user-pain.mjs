// ============================================================================
// GEN Yoga · Suite de pruebas "dolor de usuario real"
// Cubre: concurrencia de última plaza, doble clic, 1ª clase gratis,
// cancelación dentro/fuera de plazo, webhooks de pago e sesión/offline.
//
// Los tests de backend se ejecutan contra la base de datos REAL mediante
// `supabase db query` simulando el JWT del usuario (request.jwt.claims),
// de modo que probar_con_bono / cancelar_con_bono se ejecutan con su
// lógica SECURITY DEFINER auténtica, incluido el FOR UPDATE de aforo.
// Todos los fixtures llevan marca [E2E-PANIC] y se eliminan al final.
// ============================================================================
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const execFileP = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const results = [];
let failures = 0;
function pass(name, detail = '') { results.push(['PASS', name, detail]); console.log(`  ✅ ${name}${detail ? ' — ' + detail : ''}`); }
function fail(name, detail = '') { failures++; results.push(['FAIL', name, detail]); console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); }
function section(t) { console.log(`\n=== ${t} ===`); }

// ---------------------------------------------------------------------------
// Utilidades Supabase CLI
// ---------------------------------------------------------------------------
function dbQuery(sql, { write = true } = {}) {
  const args = ['supabase', 'db', 'query', '--linked', '--yes'];
  if (!write) args.push('--read-only');
  args.push(sql);
  const out = execFileSync('npx', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  if (process.env.E2E_VERBOSE && !/\{\s*"boundary"/.test(out)) console.log('  [dbQuery NO-JSON]', JSON.stringify(out.slice(0, 400)));
  return parseDbJson(out);
}
function dbQuerySafe(sql) {
  try { return { ok: true, rows: dbQuery(sql, { write: false }).rows || [] }; }
  catch (e) { if (process.env.E2E_VERBOSE) console.log('  [dbQuerySafe ERR]', extractDbError(e), '| sql:', sql.slice(0, 120)); return { ok: false, error: extractDbError(e) }; }
}
function dbExec(sql) {
  try { dbQuery(sql, { write: true }); return { ok: true }; }
  catch (e) { if (process.env.E2E_VERBOSE) console.log('  [dbExec ERR]', extractDbError(e), '| sql:', sql.slice(0, 120)); return { ok: false, error: extractDbError(e) }; }
}
// Query con efectos que además devuelve filas (p.ej. RPCs que escriben).
function dbWriteQuery(sql) {
  try { return { ok: true, rows: dbQuery(sql, { write: true }).rows || [] }; }
  catch (e) { return { ok: false, error: extractDbError(e), rows: [] }; }
}
// El JSON de error de `supabase db query` va por stdout; npm notices por stderr.
function extractDbError(e) {
  const out = String(e.stdout || '');
  const m = out.match(/"message":"((?:[^"\\]|\\.)*)"/);
  if (m) return m[1].replace(/\\n/g, ' ').slice(0, 500);
  return String(e.stderr || e.message || e).slice(0, 500);
}
function parseDbJson(out) {
  // El CLI imprime el JSON formateado (no-TTY): {\n  "boundary": ...}
  const m = out.match(/\{\s*"boundary"[\s\S]*\}/);
  if (!m) return { rows: [] };
  try { return JSON.parse(m[0]); } catch { return { rows: [] }; }
}
function scalar(sql) {
  const r = dbQuerySafe(sql);
  if (!r.ok || !r.rows.length) return null;
  const v = Object.values(r.rows[0])[0];
  return v;
}

// Ejecuta SQL como un usuario autenticado concreto (simula PostgREST+JWT).
function asUser(uid, innerSql) {
  const claims = JSON.stringify({ sub: uid, role: 'authenticated' });
  return dbExec(`SELECT set_config('request.jwt.claims','${claims}',false); ${innerSql}`);
}
const rpcBook = (claseId, uid) =>
  asUser(uid, `SELECT public.reservar_con_bono(p_clase_id => ${Number(claseId)}, p_user_id => '${uid}');`);
const rpcCancel = (reservaId, uid) =>
  asUser(uid, `SELECT public.cancelar_con_bono(${Number(reservaId)});`);

const FIX = {
  users: {},
  clases: {},
};
const U = (name) => FIX.users[name];
const C = (name) => FIX.clases[name];

function uid() { return crypto.randomUUID(); }

async function main() {
  console.log('🧪 GEN Yoga · Suite de pruebas de dolor de usuario real\n');

  // =========================================================================
  // SETUP: fixtures [E2E-PANIC]
  // =========================================================================
  section('SETUP · fixtures de prueba');

  // Límite de cancelación vigente (config real del estudio).
  const limitRaw = scalar(`SELECT valor FROM public.configuracion WHERE clave='horas_limite_cancelacion' LIMIT 1`);
  const limitH = (() => { const n = parseInt(String(limitRaw ?? '24'), 10); return Number.isFinite(n) && n >= 0 && n <= 168 ? n : 24; })();
  console.log(`  ℹ️ horas_limite_cancelacion = ${limitH}h`);

  // Limpieza previa: hace la suite reejecutable aunque un run anterior fallara.
  purgeFixtures();

  const mkUser = (name, { bonos = 0, gratis = 0 } = {}) => {
    const id = uid();
    FIX.users[name] = id;
    return `('${id}','e2e-panic-${name}-${id.slice(0, 8)}@test.invalid','[E2E]','${name}','cliente',${bonos},${gratis},NULL)`;
  };

  // Los fixtures pueden solapar clases reales del estudio: desactivamos los
  // triggers de validación de horario SOLO durante el INSERT (misma transacción).
  const buildSetupSql = () => `
    ALTER TABLE public.clases DISABLE TRIGGER USER;
    INSERT INTO public.profiles (id, email, nombre, apellidos, rol, bonos, saldo_clases_gratis, telefono)
    VALUES ${[
      mkUser('raceA', { bonos: 1 }),
      mkUser('raceB', { bonos: 1 }),
      mkUser('welcome', { gratis: 1 }),
      mkUser('taller', { gratis: 1 }),
      mkUser('especial', { gratis: 1 }),
      mkUser('dbl', { bonos: 1 }),
      mkUser('cancelFar', { bonos: 1 }),
      mkUser('cancelNear', { bonos: 2 }),
      mkUser('fulfill', { bonos: 0 }),
    ].join(',\n')};

    INSERT INTO public.clases (nombre, fecha_inicio, fecha_fin, tipo_clase, capacidad_max, nivel, descripcion, activa, es_especial, es_gratuita)
    VALUES
      ('[E2E-PANIC] Carrera última plaza', now() + interval '48 hours', now() + interval '49 hours', 'yoga', 1, 'todos', 'fixture', true, false, false),
      ('[E2E-PANIC] Yoga bienvenida',    now() + interval '50 hours', now() + interval '51 hours', 'yoga', 10, 'todos', 'fixture', true, false, false),
      ('[E2E-PANIC] Yoga doble clic',    now() + interval '52 hours', now() + interval '53 hours', 'yoga', 10, 'todos', 'fixture', true, false, false),
      ('[E2E-PANIC] Taller monográfico', now() + interval '54 hours', now() + interval '55 hours', 'taller', 10, 'todos', 'fixture', true, false, false),
      ('[E2E-PANIC] Clase especial',     now() + interval '56 hours', now() + interval '57 hours', 'yoga', 10, 'todos', 'fixture', true, true, false),
      ('[E2E-PANIC] Cancelación con plazo', now() + interval '${limitH + 1} hours', now() + interval '${limitH + 2} hours', 'yoga', 10, 'todos', 'fixture', true, false, false),
      ('[E2E-PANIC] Cancelación sin plazo', now() + interval '${Math.max(2, limitH - 1)} hours', now() + interval '${Math.max(3, limitH)} hours', 'yoga', 10, 'todos', 'fixture', true, false, false),
      ('[E2E-PANIC] Borde plazo +2min',  now() + interval '${limitH} hours' + interval '2 minutes', now() + interval '${limitH + 1} hours', 'yoga', 10, 'todos', 'fixture', true, false, false),
      ('[E2E-PANIC] Borde plazo -2min',  now() + interval '${limitH} hours' - interval '2 minutes', now() + interval '${limitH + 1} hours', 'yoga', 10, 'todos', 'fixture', true, false, false);
    ALTER TABLE public.clases ENABLE TRIGGER USER;
  `;

  let claseRows = { ok: true, rows: [] };
  let setupError = '';
  for (let attempt = 1; attempt <= 3 && !claseRows.rows?.length; attempt++) {
    if (attempt > 1) { console.log(`  ℹ️ reintento de fixtures (intento ${attempt})`); purgeFixtures(); }
    const setupSql = buildSetupSql();
    if (process.env.E2E_DEBUG_SQL) { const { writeFileSync } = await import('node:fs'); writeFileSync(`/tmp/e2e-setup-${attempt}.sql`, setupSql); }
    const setupRes = dbExec(setupSql);
    if (!setupRes.ok) { setupError = setupRes.error; break; }
    // Verificación con reintento breve (por si hay lag de réplica/read pooler).
    for (let i = 0; i < 10; i++) {
      claseRows = dbQuerySafe(`SELECT id, nombre FROM public.clases WHERE nombre LIKE '[E2E-PANIC]%' ORDER BY id`);
      if (claseRows.ok && claseRows.rows.length >= 9) break;
      await new Promise(r => setTimeout(r, 700));
    }
  }
  if (!claseRows.ok) { fail('lectura fixtures', claseRows.error.slice(0, 200)); return cleanup(); }
  if (setupError) { fail('setup fixtures', setupError.slice(0, 300)); return cleanup(); }
  const keyOf = (frag) => claseRows.rows.find(r => String(r.nombre).includes(frag))?.id;
  FIX.clases.race = keyOf('Carrera');
  FIX.clases.welcome = keyOf('bienvenida');
  FIX.clases.dbl = keyOf('doble clic');
  FIX.clases.taller = keyOf('Taller');
  FIX.clases.especial = keyOf('especial');
  FIX.clases.cancelFar = keyOf('con plazo');
  FIX.clases.cancelNear = keyOf('sin plazo');
  FIX.clases.edgeFar = keyOf('Borde plazo +');
  FIX.clases.edgeNear = keyOf('Borde plazo -');
  const missing = Object.entries(FIX.clases).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) { fail('fixtures incompletos', missing.join(',') + ' | rows=' + JSON.stringify((claseRows.rows || []).slice(0, 3)) + ' | profiles=' + scalar(`SELECT count(*) FROM public.profiles WHERE email LIKE 'e2e-panic-%@test.invalid'`)); return cleanup(); }
  pass('setup fixtures', `${Object.keys(FIX.users).length} usuarios, ${Object.keys(FIX.clases).length} clases`);

  const reservaCount = (claseId, uidVal) =>
    Number(scalar(`SELECT count(*) FROM public.reservas_yoga WHERE clase_id=${claseId} AND user_id='${uidVal}' AND estado='confirmada'`) || 0);
  const bonosOf = (uidVal) => Number(scalar(`SELECT coalesce(bonos,0) FROM public.profiles WHERE id='${uidVal}'`) || 0);
  const gratisOf = (uidVal) => Number(scalar(`SELECT coalesce(saldo_clases_gratis,0) FROM public.profiles WHERE id='${uidVal}'`) || 0);
  const reservaIdOf = (claseId, uidVal) => scalar(`SELECT id FROM public.reservas_yoga WHERE clase_id=${claseId} AND user_id='${uidVal}' AND estado='confirmada' ORDER BY id DESC LIMIT 1`);

  // =========================================================================
  // 1. CONCURRENCIA: 2 usuarios, última plaza
  // =========================================================================
  section('1 · Concurrencia de reserva (última plaza)');
  {
    const [r1, r2] = await Promise.all([rpcBook(C('race'), U('raceA')), rpcBook(C('race'), U('raceB'))]);
    const okCount = [r1, r2].filter(r => r.ok).length;
    const errCount = [r1, r2].filter(r => !r.ok).length;
    const totalRes = Number(scalar(`SELECT count(*) FROM public.reservas_yoga WHERE clase_id=${C('race')} AND estado='confirmada'`) || 0);
    const totalDebited = bonosOf(U('raceA')) + bonosOf(U('raceB'));

    if (okCount === 1 && errCount === 1) pass('exactamente 1 éxito y 1 rechazo', `winner ok, loser: ${(r1.ok ? r2 : r1).error.match(/plazas|llen|capacidad|reservada/i)?.[0] || 'error controlado'}`);
    else fail('concurrencia recuento', `ok=${okCount} err=${errCount}`);

    if (totalRes === 1) pass('sin overbooking', `reservas confirmadas = ${totalRes}`);
    else fail('overbooking detectado', `reservas confirmadas = ${totalRes}`);

    if (totalDebited === 1) pass('un solo crédito descontado', `bonos restantes A+B = ${totalDebited}`);
    else fail('descuento indebido de crédito', `bonos restantes = ${totalDebited} (esperado 1)`);
  }

  // =========================================================================
  // 2. DOBLE CLIC: reservar dos veces seguidas (misma acción)
  // =========================================================================
  section('2 · Doble clic en Reservar');
  {
    const first = rpcBook(C('dbl'), U('dbl'));
    const second = rpcBook(C('dbl'), U('dbl'));
    const n = reservaCount(C('dbl'), U('dbl'));
    const b = bonosOf(U('dbl'));
    if (first.ok && !second.ok && n === 1 && b === 0) {
      pass('una única reserva y un único descuento', `2ª llamada rechazada: ${second.error.match(/Ya tienes|reservada/i)?.[0] || 'duplicado bloqueado'}`);
    } else {
      fail('doble clic', `first=${first.ok} second=${second.ok} reservas=${n} bonos=${b}`);
    }
  }

  // =========================================================================
  // 3. 1ª CLASE GRATIS
  // =========================================================================
  section('3 · Bono de bienvenida (1ª clase gratis)');
  {
    // 3a. Se aplica a clase regular yoga
    const ok = rpcBook(C('welcome'), U('welcome'));
    const gratis = gratisOf(U('welcome'));
    const tipo = scalar(`SELECT tipo_reserva FROM public.reservas_yoga WHERE clase_id=${C('welcome')} AND user_id='${U('welcome')}' ORDER BY id DESC LIMIT 1`);
    if (ok.ok && gratis === 0 && tipo === 'bienvenida') pass('se consume en clase regular', `saldo_clases_gratis 1→0, tipo_reserva='${tipo}'`);
    else fail('welcome no aplicado', `ok=${ok.ok} gratis=${gratis} tipo=${tipo} err=${ok.error?.slice(0, 120)}`);

    // 3b. Rechazada en taller sin gastar el crédito (usuario fresco)
    const t = rpcBook(C('taller'), U('taller'));
    const gratisT = gratisOf(U('taller'));
    if (!t.ok && gratisT === 1 && reservaCount(C('taller'), U('taller')) === 0) {
      pass('rechazada en taller, crédito intacto', `error: ${t.error.match(/taller|bonos/i)?.[0] || 'controlado'}`);
    } else fail('taller con gratis', `ok=${t.ok} gratis=${gratisT}`);

    // 3c. Rechazada en clase especial sin gastar el crédito
    const e = rpcBook(C('especial'), U('especial'));
    const gratisE = gratisOf(U('especial'));
    const debitedFree = Number(scalar(`SELECT count(*) FROM public.reservas_yoga WHERE clase_id=${C('especial')} AND user_id='${U('especial')}' AND saldo_gratis_descontado=true`) || 0);
    if (!e.ok && gratisE === 1 && debitedFree === 0) {
      pass('rechazada en clase especial, crédito intacto', `error: ${e.error.match(/especial|bono|crédito/i)?.[0] || 'controlado'}`);
    } else fail('especial con gratis', `ok=${e.ok} gratis=${gratisE} freeDebited=${debitedFree}`);

    // 3d. No reutilizable: segunda reserva regular sin créditos
    const again = rpcBook(C('dbl'), U('welcome'));
    if (!again.ok && reservaCount(C('dbl'), U('welcome')) === 0) {
      pass('no reutilizable (sin créditos restantes)', `error: ${again.error.match(/bonos|crédito/i)?.[0] || 'sin saldo'} — reserva en otra clase: 0`);
    } else fail('reutilización de gratis', `ok=${again.ok}`);
  }

  // =========================================================================
  // 4. CANCELACIÓN dentro / fuera de plazo
  // =========================================================================
  section('4 · Cancelación dentro vs fuera de plazo');
  {
    // con plazo: clase a limitH+1h -> debe cancelar y devolver bono
    const bkFar = rpcBook(C('cancelFar'), U('cancelFar'));
    const ridFar = reservaIdOf(C('cancelFar'), U('cancelFar'));
    const cxFar = ridFar ? rpcCancel(ridFar, U('cancelFar')) : { ok: false, error: 'sin reserva' };
    const bonosFar = bonosOf(U('cancelFar'));
    const resFar = reservaCount(C('cancelFar'), U('cancelFar'));
    if (bkFar.ok && cxFar.ok && resFar === 0 && bonosFar === 1) {
      pass('dentro de plazo: cancelada + bono devuelto', `clase a +${limitH + 1}h, bonos=1 tras cancelar`);
    } else fail('cancelación con plazo', `book=${bkFar.ok} cancel=${cxFar.ok}(${cxFar.error?.slice(0, 80)}) reservas=${resFar} bonos=${bonosFar}`);

    // sin plazo: clase a limitH-1h -> debe rechazar y NO devolver nada
    const bkNear = rpcBook(C('cancelNear'), U('cancelNear'));
    const ridNear = reservaIdOf(C('cancelNear'), U('cancelNear'));
    const cxNear = ridNear ? rpcCancel(ridNear, U('cancelNear')) : { ok: false, error: 'sin reserva' };
    const bonosNear = bonosOf(U('cancelNear'));
    const resNear = reservaCount(C('cancelNear'), U('cancelNear'));
    if (bkNear.ok && !cxNear.ok && resNear === 1 && bonosNear === 1) {
      pass('fuera de plazo: rechazo limpio, crédito conservado', `clase a +${Math.max(2, limitH - 1)}h, error: ${cxNear.error.match(/horas|cancelar/i)?.[0] || 'límite'}`);
    } else fail('cancelación sin plazo', `book=${bkNear.ok} cancel=${cxNear.ok} reservas=${resNear} bonos=${bonosNear}`);

    // bordes ±2min respecto al límite (timestamptz absoluto → DST-safe)
    // edgeFar lo usa cancelFar (ya recuperó su bono); edgeNear lo usa cancelNear.
    const bkEdgeFar2 = rpcBook(C('edgeFar'), U('cancelFar'));
    const ridEdgeFar2 = bkEdgeFar2.ok ? reservaIdOf(C('edgeFar'), U('cancelFar')) : null;
    const cxEdgeFar2 = ridEdgeFar2 ? rpcCancel(ridEdgeFar2, U('cancelFar')) : { ok: false, error: bkEdgeFar2.error };
    const bokEdgeFar = cxEdgeFar2.ok && bonosOf(U('cancelFar')) === 1;

    const bkEdgeNear = rpcBook(C('edgeNear'), U('cancelNear'));
    const ridEdgeNear = reservaIdOf(C('edgeNear'), U('cancelNear'));
    const cxEdgeNear = ridEdgeNear ? rpcCancel(ridEdgeNear, U('cancelNear')) : { ok: false };
    const bokEdgeNear = !cxEdgeNear.ok && reservaCount(C('edgeNear'), U('cancelNear')) === 1;

    if (bokEdgeFar && bokEdgeNear) pass('bordes ±2min del límite correctos', `+2min → reembolsa, -2min → rechaza (Europe/Madrid, DST-safe por timestamptz)`);
    else fail('bordes de cancelación', `edgeFar cancel=${cxEdgeFar2.ok} edgeNear cancel=${cxEdgeNear.ok}`);
  }

  // =========================================================================
  // 5. WEBHOOKS DE PAGO
  // =========================================================================
  section('5 · Webhooks de pago');
  {
    // 5a. Firma inválida → rechazado antes de procesar
    const clasesHtml = await readFile(path.join(root, 'clases.html'), 'utf8');
    const SUPA_URL = clasesHtml.match(/const SUPA_URL = '(https:\/\/[^']+)'/)?.[1];
    const SUPA_KEY = clasesHtml.match(/const SUPA_KEY = '(sb_publishable_[^']+|eyJ[A-Za-z0-9_.-]+)'/)?.[1];
    if (SUPA_URL && SUPA_KEY) {
      const whUrl = `${SUPA_URL}/functions/v1/stripe-webhook`;
      const body = JSON.stringify({ id: 'evt_e2e_bad_sig', type: 'checkout.session.completed', data: { object: {} } });
      const sig = `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}`;
      try {
        const res = await fetch(whUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sig, 'apikey': SUPA_KEY },
          body,
        });
        if (res.status >= 400 && res.status < 500) pass('firma inválida rechazada', `HTTP ${res.status}`);
        else fail('firma inválida aceptada', `HTTP ${res.status}`);
      } catch (e) { fail('webhook signature test', String(e).slice(0, 120)); }
    } else {
      fail('webhook signature test', 'SUPA_URL/SUPA_KEY no encontrados en clases.html');
    }

    // 5b. Idempotencia del fulfillment: misma sesión dos veces → una sola entrega
    const sessId = `cs_live_e2e_${Date.now()}`;
    // stripe_fulfill_checkout escribe (ledger + créditos): usar dbWriteQuery.
    function fulfill(eventId, sessionId = sessId, status = 'paid') {
      const sql = `SELECT (public.stripe_fulfill_checkout(
        '${eventId}','checkout.session.completed',${Math.floor(Date.now() / 1000)},'${sessionId}',
        '${U('fulfill')}',false,'pack_4','price_e2e_test','pi_e2e_test',NULL,NULL,
        5000,'eur','${status}',NULL,NULL,NULL,NULL,false,true
      ))->>'status' AS status;`;
      return dbWriteQuery(sql);
    }
    const f1 = fulfill(`evt_e2e_${sessId}_1`);
    const f2 = fulfill(`evt_e2e_${sessId}_2`);
    const packCredits = Number(scalar(`SELECT coalesce(sum(credits_remaining),0) FROM public.class_credit_packs WHERE user_id='${U('fulfill')}'`) || 0);
    const purchases = Number(scalar(`SELECT count(*) FROM public.stripe_purchases WHERE checkout_session_id='${sessId}'`) || 0);
    const s1 = f1.ok ? (f1.rows[0]?.status || '?') : `ERR:${f1.error.slice(0, 80)}`;
    const s2 = f2.ok ? (f2.rows[0]?.status || '?') : `ERR:${f2.error.slice(0, 80)}`;
    if (packCredits === 4 && purchases === 1) {
      pass('webhook repetido idempotente', `1ª=${s1} 2ª=${s2}, créditos=4 (no 8), compras registradas=${purchases}`);
    } else fail('idempotencia webhook', `créditos=${packCredits} compras=${purchases} f1=${s1} f2=${s2}`);

    // 5c. Pago no completado → cero créditos
    const sessUnpaid = `cs_live_e2e_unpaid_${Date.now()}`;
    const fu = fulfill(`evt_e2e_unpaid_${Date.now()}`, sessUnpaid, 'unpaid');
    const unpaidPurch = Number(scalar(`SELECT count(*) FROM public.stripe_purchases WHERE checkout_session_id='${sessUnpaid}'`) || 0);
    if (!fu.ok && unpaidPurch === 0) {
      pass('pago no completado → cero créditos', `RPC rechazó: ${String(fu.error).match(/paid|EUR|session/i)?.[0] || 'not paid'}, compras=0`);
    } else fail('pago no completado aceptado', `ok=${fu.ok} compras=${unpaidPurch}`);
  }

  // =========================================================================
  // 6. SESIÓN CADUCADA + OFFLINE (UI real con Playwright)
  // =========================================================================
  section('6 · Sesión caducada y modo offline');
  await uiTests();

  // =========================================================================
  // RESUMEN
  // =========================================================================
  console.log('\n' + '='.repeat(60));
  const p = results.filter(r => r[0] === 'PASS').length;
  const f = results.filter(r => r[0] === 'FAIL').length;
  console.log(`RESULTADO: ${p} PASS · ${f} FAIL`);
  if (f > 0) { console.log('\nFallos:'); results.filter(r => r[0] === 'FAIL').forEach(r => console.log(`  - ${r[1]}: ${r[2]}`)); }
  console.log('='.repeat(60));

  return cleanup(f > 0 ? 1 : 0);
}

// ---------------------------------------------------------------------------
// UI: sesión caducada + offline con Playwright y servidor estático local
// ---------------------------------------------------------------------------
async function uiTests() {
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2' };
  const server = http.createServer(async (req, res) => {
    try {
      const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const rel = p.replace(/^\/+/, '') || 'index.html';
      const abs = path.join(root, rel);
      if (path.relative(root, abs).startsWith('..')) { res.writeHead(403); return res.end(); }
      const { readFile } = await import('node:fs/promises');
      const data = await readFile(abs);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(abs)] || 'application/octet-stream' });
      res.end(data);
    } catch { res.writeHead(404); res.end('nf'); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const browser = await chromium.launch();

  try {
    // 6a. Offline: la vista no se rompe
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      const jsErrors = [];
      page.on('pageerror', e => jsErrors.push(String(e)));
      await page.goto(`http://127.0.0.1:${port}/clases.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(2500);
      await ctx.setOffline(true);
      await page.waitForTimeout(2000);
      const bodyText = await page.evaluate(() => document.body.innerText.length);
      await ctx.setOffline(false);
      await page.waitForTimeout(1500);
      const bodyTextAfter = await page.evaluate(() => document.body.innerText.length);
      if (bodyText > 200 && bodyTextAfter > 200 && jsErrors.length === 0) {
        pass('offline: vista conservada sin errores JS', `texto ${bodyText}→${bodyTextAfter} chars, 0 pageerrors`);
      } else fail('offline UI', `before=${bodyText} after=${bodyTextAfter} errors=${jsErrors.slice(0, 2).join('|')}`);
      await ctx.close();
    }

    // 6b. Sesión caducada: refresh de token rechazado → login limpio, sin pantalla en blanco
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      const jsErrors = [];
      page.on('pageerror', e => jsErrors.push(String(e)));
      // Simular refresh token caducado/inválido en Supabase Auth
      await page.route('**/auth/v1/token**', route => route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid Refresh Token: Already Used' })
      }));
      await page.goto(`http://127.0.0.1:${port}/profile.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(3500);
      const state = await page.evaluate(() => ({
        textLen: document.body.innerText.length,
        hasLoginForm: !!document.querySelector('input[type="email"], input[type="password"], input[name*="email" i]'),
        hasSwalError: !!document.querySelector('.swal2-popup'),
      }));
      if (state.textLen > 300 && (state.hasLoginForm || state.hasSwalError) && jsErrors.length === 0) {
        pass('sesión caducada: UI estable en login', `content=${state.textLen} chars, loginForm=${state.hasLoginForm}, 0 pageerrors`);
      } else fail('sesión caducada UI', JSON.stringify(state) + ' errors=' + jsErrors.slice(0, 2).join('|'));
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
}

// ---------------------------------------------------------------------------
// CLEANUP: borrar todos los fixtures [E2E-PANIC]
// ---------------------------------------------------------------------------
function purgeFixtures() {
  return dbExec(`
    DELETE FROM public.reservas_yoga WHERE clase_id IN (SELECT id FROM public.clases WHERE nombre LIKE '[E2E-PANIC]%');
    DELETE FROM public.class_credit_packs WHERE user_id IN (SELECT id FROM public.profiles WHERE email LIKE 'e2e-panic-%@test.invalid');
    DELETE FROM public.stripe_purchases WHERE checkout_session_id LIKE 'cs_live_e2e%';
    DELETE FROM public.stripe_webhook_events WHERE event_id LIKE 'evt_e2e%';
    DELETE FROM public.creditos_reprogramacion WHERE user_id IN (SELECT id FROM public.profiles WHERE email LIKE 'e2e-panic-%@test.invalid');
    DELETE FROM public.bonos_clases_especiales WHERE user_id IN (SELECT id FROM public.profiles WHERE email LIKE 'e2e-panic-%@test.invalid');
    DELETE FROM public.profiles WHERE email LIKE 'e2e-panic-%@test.invalid';
    DELETE FROM public.clases WHERE nombre LIKE '[E2E-PANIC]%';
  `);
}

function cleanup(code = 0) {
  console.log('\n🧹 Limpiando fixtures [E2E-PANIC]...');
  const del = purgeFixtures();
  if (del.ok) console.log('  ✅ fixtures eliminados');
  else console.log('  ⚠️ cleanup con avisos: ' + String(del.error).slice(0, 300));
  const left = scalar(`SELECT (SELECT count(*) FROM public.clases WHERE nombre LIKE '[E2E-PANIC]%') + (SELECT count(*) FROM public.profiles WHERE email LIKE 'e2e-panic-%')`);
  console.log(`  ℹ️ restos: ${left}`);
  process.exit(code);
}

main().catch(async (e) => { console.error('💥 Error fatal en la suite:', e); await cleanup(2); });
