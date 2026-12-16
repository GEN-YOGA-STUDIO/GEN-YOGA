import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// check:bonos — v18.8: el Bono Inicial (4 clases) y el Bono Mensual (8 clases)
// deben aparecer como "agotado" cuando se ha consumido todo su cupo.
// El Bono Ilimitado nunca se evalúa: no tiene cupo de clases.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errores = [];
const pass = (m) => console.log(`  ✅ ${m}`);
const fail = (m) => { errores.push(m); console.error(`  ❌ ${m}`); };

const html = await readFile(path.join(root, 'profile.html'), 'utf8');
const indexHtml = await readFile(path.join(root, 'index.html'), 'utf8');
const i18n = await readFile(path.join(root, 'i18n.js'), 'utf8');

console.log('\n--- 1. Helper de cupo en profile.html ---');
const marcaInicio = 'function clasesConsumidasEnPeriodoBono(';
const marcaFin = 'window.estadoCupoBono = estadoCupoBono;';
const inicio = html.indexOf(marcaInicio);
const fin = html.indexOf(marcaFin);
if (inicio === -1 || fin === -1 || fin < inicio) {
  fail('falta el helper estadoCupoBono/clasesConsumidasEnPeriodoBono');
} else {
  const codigo = html.slice(inicio, fin + marcaFin.length);
  const normalizarMesClave = (v) => (v ? String(v).slice(0, 7) : '');
  const profileT = (_key, fallback) => fallback;
  const fakeWindow = {};
  try {
    const { estadoCupoBono } = new Function('window', 'normalizarMesClave', 'profileT',
      `${codigo}; return { estadoCupoBono };`)(fakeWindow, normalizarMesClave, profileT);

    const periodo = { starts_at: '2026-11-11T00:00:00Z', ends_at: '2026-12-11T00:00:00Z', membership_month: '2026-11' };
    const reserva = (tipo, dia, estado = 'confirmada') => ({
      estado,
      tipo_reserva: tipo,
      clases: { fecha_inicio: `2026-11-${String(dia).padStart(2, '0')}T10:00:00Z` }
    });

    const inicial4 = [
      reserva('bono_inicial', 12), reserva('bono_inicial', 13),
      reserva('bono_inicial', 14), reserva('bono_inicial', 15)
    ];
    const check = (nombre, obtenido, esperado) => {
      if (obtenido === esperado) pass(`${nombre}: ${obtenido}`);
      else fail(`${nombre}: se esperaba ${esperado} y se obtuvo ${obtenido}`);
    };

    check('Bono Inicial con 4/4 clases → agotado', estadoCupoBono(periodo, 'bono_inicial', inicial4).agotado, true);
    check('Bono Inicial con 3/4 clases → disponible', estadoCupoBono(periodo, 'bono_inicial', inicial4.slice(0, 3)).agotado, false);
    check('restantes correctos (3 usadas)', estadoCupoBono(periodo, 'bono_inicial', inicial4.slice(0, 3)).restantes, 1);
    check('Bono Mensual con 8/8 clases → agotado', estadoCupoBono(periodo, 'bono_mensual',
      Array.from({ length: 8 }, (_, i) => reserva('bono_mensual', 12 + i))).agotado, true);
    check('Bono Mensual con 7/8 clases → disponible', estadoCupoBono(periodo, 'bono_mensual',
      Array.from({ length: 7 }, (_, i) => reserva('bono_mensual', 12 + i))).agotado, false);
    check('reserva cancelada no consume cupo', estadoCupoBono(periodo, 'bono_inicial',
      Array.from({ length: 4 }, (_, i) => reserva('bono_inicial', 12 + i, 'cancelada'))).agotado, false);
    check('reserva fuera del periodo no consume cupo', estadoCupoBono(periodo, 'bono_inicial',
      Array.from({ length: 4 }, (_, i) => reserva('bono_inicial', 1 + i))).agotado, false);
    check('reservas ilimitadas no agotan el Bono Inicial', estadoCupoBono(periodo, 'bono_inicial',
      Array.from({ length: 4 }, (_, i) => reserva('ilimitado', 12 + i))).agotado, false);
  } catch (e) {
    fail(`error al evaluar el helper: ${e.message}`);
  }
}

console.log('\n--- 2. Estados "Agotado" en cliente y admin ---');
for (const [nombre, texto] of [
  ['badge del cliente (inicial)', 'profile_bono_inicial_status_exhausted'],
  ['badge del cliente (mensual)', "profile_bono_mensual_status_exhausted"],
  ['detalle del bono', 'profile_bono_status_exhausted_hint'],
  ['botón de renovación', 'profile_bono_renew_button'],
  ['tabla admin', 'Bono Inicial (4 cl/30d) agotado'],
  ['modal admin de bonos', 'bg-red-100 text-red-800 font-black'],
  ['popup admin de saldos', "? 'Agotado' : 'Activo'"]
]) {
  if (html.includes(texto)) pass(nombre);
  else fail(`${nombre}: falta «${texto}» en profile.html`);
}

console.log('\n--- 3. CLASES de la app: sin consultas y sin recuento de plazas ---');
if (indexHtml.includes('function esConsultaNativaApp(')) pass('helper esConsultaNativaApp');
else fail('falta el helper esConsultaNativaApp en index.html');
if (indexHtml.includes('esConsultaNativaApp(c)')) pass('horario de la app sin consultas');
else fail('las consultas siguen entrando en el horario de la app');
if (!indexHtml.includes('nTr(\'chipSpotsLeft\'') && !indexHtml.includes('nTr(\'spotsLeft\'')) pass('sin chip de plazas restantes');
else fail('sigue mostrándose el recuento de plazas en la app');
if (!indexHtml.includes('nTr(\'lastSpot\'')) pass('sin chip "última plaza"');
else fail('sigue mostrándose "última plaza" en la app');
if (indexHtml.includes('● DISPONIBLE') && indexHtml.includes('● AVAILABLE')) pass('etiqueta DISPONIBLE/AVAILABLE en la app');
else fail('falta la etiqueta DISPONIBLE/AVAILABLE en la app');

console.log('\n--- 3c. Farmacia Q19: pantalla propia con contenido editable ---');
if (!indexHtml.includes("window.open('https://www.google.com/maps/place/GEN+Yoga") || indexHtml.includes("case 'farmacia':")) pass('el grid FARMACIA Q19 abre pantalla propia');
else fail('el grid FARMACIA Q19 sigue saliendo a Google Maps');
if (indexHtml.includes('function renderFarmaciaScreen()')) pass('pantalla Farmacia Q19');
else fail('falta renderFarmaciaScreen en index.html');
if (indexHtml.includes("from('farmacia_q19_posts')")) pass('la pantalla lee las publicaciones de Supabase');
else fail('la pantalla no lee farmacia_q19_posts');
if (/cargarFarmaciaPosts/.test(indexHtml) && /cargarFarmaciaPosts\(\)/.test(indexHtml)) pass('recarga al entrar en la pantalla');
else fail('falta recargar las publicaciones al entrar');
for (const [nombre, texto] of [
  ['pantalla Farmacia Q19 lee las publicaciones', "from('farmacia_q19_posts')"],
  ['ficha de publicación con etiqueta y destacado', 'p.destacado']
]) {
  if (indexHtml.includes(texto)) pass(nombre + ' (app)');
    else fail(`falta ${nombre} en la app`);
}
for (const [nombre, texto] of [
  ['Farmacia Q19 dentro de Configuración (v18.21)', 'id="view-admin-farmacia"'],
  ['lista admin de publicaciones', 'cargarPostsFarmaciaAdmin'],
  ['modal de alta/edición', 'abrirModalPostFarmacia'],
  ['activar/archivar', 'alternarPostFarmacia'],
  ['eliminar', 'borrarPostFarmacia'],
  ['botón de nueva publicación', 'abrirModalPostFarmacia()']
]) {
  if (html.includes(texto)) pass(nombre + ' (admin)');
    else fail(`falta ${nombre} en el panel de admin`);
}
// La migración debe existir y quedar registrada.
let migracionOk = false;
try {
  const { readdir } = await import('node:fs/promises');
  const migs = await readdir(path.join(root, 'supabase', 'migrations'));
  migracionOk = migs.some((f) => f.includes('farmacia_q19_posts'));
} catch { migracionOk = false; }
if (migracionOk) pass('migración de farmacia_q19_posts guardada en el repo');
else fail('falta la migración de farmacia_q19_posts en supabase/migrations/');

console.log('\n--- 3b. Tarifas: pantalla propia (no hoja desplegable) con todos los bonos ---');
if (!indexHtml.includes('native-tarifas-sheet')) pass('sin hoja desplegable de tarifas');
else fail('la tarjeta de tarifas sigue siendo una hoja desplegable');
if (indexHtml.includes("case 'tarifas':") && indexHtml.includes('function renderTarifasScreen()')) pass('pantalla tarifas en el router de la app');
else fail('tarifas no es una pantalla del router');
for (const [nombre, texto] of [
  ['Bono Ilimitado (90 €)', "comprarTarifa('bono_ilimitado'"],
  ['Bono Mensual (65 €)', "comprarTarifa('bono_mensual'"],
  ['Bono Inicial (40 €)', "comprarTarifa('bono_inicial'"],
  ['Pack 4 (50 €)', "comprarTarifa('pack_4'"],
  ['Pack 10 (95 €)', "comprarTarifa('pack_10'"],
  ['Clase suelta (15 €)', "comprarTarifa('clase_suelta'"]
]) {
  if (indexHtml.includes(texto)) pass(nombre);
  else fail(`falta ${nombre} en la pantalla de tarifas`);
}

console.log('\n--- 4. Claves i18n ES/EN ---');
for (const clave of [
  'profile_bono_inicial_status_exhausted',
  'profile_bono_mensual_status_exhausted',
  'profile_bono_status_exhausted_hint',
  'profile_bono_renew_button',
  'profile_bono_card_title_exhausted'
]) {
  const apariciones = (i18n.match(new RegExp(`"${clave}"`, 'g')) || []).length;
  if (apariciones === 2) pass(`${clave} (es + en)`);
  else fail(`${clave}: ${apariciones} definiciones (deben ser 2)`);
}

console.log('');
if (errores.length) {
  console.error(`❌ check:bonos: ${errores.length} fallo(s).`);
  process.exit(1);
}
console.log('✅ check:bonos: estado "agotado" verificado (Bono Ilimitado excluido).');
