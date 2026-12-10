import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// check:clases-online — Sección "Clases Online" de la app (v18.10).
// Zona privada con cuenta (sin bono), ventana de publicación por clase,
// panel de admin para colgarlas y migración que respalde el acceso.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errores = [];
const pass = (m) => console.log(`  ✅ ${m}`);
const fail = (m) => { errores.push(m); console.error(`  ❌ ${m}`); };

const indexHtml = await readFile(path.join(root, 'index.html'), 'utf8');
const profileHtml = await readFile(path.join(root, 'profile.html'), 'utf8');

console.log('\n--- 1. Sección en la app ---');
if (indexHtml.includes("case 'clases-online':")) pass('pantalla en el router de la app');
else fail('clases-online no está en el router');
if (indexHtml.includes('function renderClasesOnlineScreen()')) pass('render de la pantalla');
else fail('falta renderClasesOnlineScreen');
if (indexHtml.includes("nativeGo('clases-online')")) pass('acceso desde el inicio');
else fail('no hay entrada a Clases Online desde el home');
for (const [nombre, texto] of [
  ['zona privada', 'if (!currentUser)'],
  ['solo con bono activo', 'Disponibles durante la ausencia de Yanira para quienes tienen un bono activo.'],
  ['comprobación del bono desde el servidor', "rpc('puede_ver_clases_online')"],
  ['aviso si no tiene bono', 'onlineSinBonoTitle'],
  ['reproductor dentro de la app', 'youtube-nocookie.com/embed/'],
  ['ocultar reproductor', 'cerrarReproductorOnline'],
  ['ventana 7-17 enero', 'Del 7 al 17 de enero']
]) {
  if (indexHtml.includes(texto)) pass(nombre);
  else fail(`falta ${nombre} en la app`);
}

console.log('\n--- 2. Panel de administración (profile.html) ---');
for (const [nombre, texto] of [
  ['pestaña Clases Online', "switchTab('admin-clases-online')"],
  ['listado', 'cargarClasesOnlineAdmin'],
  ['modal de alta/edición', 'abrirModalClaseOnline'],
  ['extraer ID de YouTube', 'youtubeIdDesdeUrlAdmin'],
  ['validación de enlace', 'El enlace o ID de YouTube no parece valido'],
  ['ventana de fechas', 'Se muestra desde']
]) {
  if (profileHtml.includes(texto)) pass(nombre);
  else fail(`falta ${nombre} en el panel de admin`);
}

console.log('\n--- 3. Migración y política de acceso ---');
let migracion = '';
try {
  migracion = await readFile(path.join(root, 'supabase', 'migrations', '202612100001_clases_online.sql'), 'utf8');
} catch { /* no existe aún: falla abajo */ }
for (const [nombre, texto] of [
  ['tabla clases_online', 'create table if not exists public.clases_online'],
  ['origen youtube|storage', "origen in ('youtube', 'storage')"],
  ['ventana en RLS', 'disponible_hasta is null or now() < disponible_hasta'],
  ['lectura solo con cuenta', 'to authenticated'],

  ['escritura solo staff', 'public.es_staff_o_admin(auth.uid())']
]) {
  if (migracion.includes(texto)) pass(nombre);
  else fail(`falta ${nombre} en la migración`);
}
if (/^revoke all on table public\.clases_online from public, anon;/m.test(migracion)) pass('anon sin acceso (zona privada)');
else fail('anon podría leer las clases online');

// ── 4. Marcado real de la pantalla (lista, iframe y miniatura) ────────────
let migBono = '';
try {
  migBono = await readFile(path.join(root, 'supabase', 'migrations', '202612100002_clases_online_bono_activo.sql'), 'utf8');
} catch { /* se valida abajo */ }
for (const [nombre, texto] of [
  ['funcion tiene_bono_activo', 'create or replace function public.tiene_bono_activo'],
  ['bono ilimitado vigente', 'unlimited_membership_periods'],
  ['cupo inicial 4', 'v_cupo := 4'],
  ['cupo mensual 8', 'v_cupo := 8'],
  ['excluye clases sueltas y packs', 'Clases sueltas y packs NO dan acceso'],
  ['RPC para la app', 'puede_ver_clases_online'],
  ['exige bono activo en RLS', 'public.tiene_bono_activo(auth.uid())']
]) {
  if (migBono.includes(texto)) pass(nombre);
  else fail(`falta ${nombre} en la migración de bono activo`);
}

console.log('\n--- 4. Marcado de la pantalla con clases publicadas ---');
const bloqueInicio = indexHtml.indexOf('let clasesOnlineCache = null;');
const bloqueFinRaw = indexHtml.indexOf('// PANTALLA DE FARMACIA Q19');
if (bloqueInicio === -1 || bloqueFinRaw === -1) {
  fail('no se pudo extraer el bloque de Clases Online para ejecutarlo');
} else {
  const codigo = indexHtml.slice(bloqueInicio, bloqueFinRaw)
    .replace(/^\s*let clasesOnlineCache = null;\s*/m, '')
    .replace(/^\s*let clasesOnlineCargando = false;\s*/m, '')
    .replace(/^\s*let puedeVerOnline = null;[^\n]*\n/m, '');
  const clasesMock = [
    { id: 'aaaa1111-aaaa-1111-aaaa-1111aaaa1111', titulo: 'Vinyasa suave · Yanira', descripcion: 'Sesión de 60 min', origen: 'youtube', youtube_id: 'dQw4w9WgXcQ', imagen_url: null, profesor_nombre: 'Yanira', fecha_clase: '2027-01-08', duracion_minutos: 60 },
    { id: 'bbbb2222-bbbb-2222-bbbb-2222bbbb2222', titulo: 'Hatha recuperador', descripcion: 'Posturas mantenidas', origen: 'youtube', youtube_id: 'https://youtu.be/ABCDEFGH123', imagen_url: 'https://img.example/x.jpg', profesor_nombre: 'Yanira', fecha_clase: '2027-01-12', duracion_minutos: 75 }
  ];
  try {
    const textos = {
      backBtn: 'Volver', onlineKicker: 'CLASES GRABADAS · ZONA PRIVADA', onlineTitle: 'CLASES ONLINE.',
      onlineSub: 'Clases grabadas por nuestras profesoras.', onlineWindowNote: 'Del 7 al 17 de enero, mientras Yanira está de vacaciones.',
      onlineListedKicker: 'DISPONIBLES AHORA', onlineListedTitle: 'Clases publicadas', onlineListedSub: 'Toca una clase para verla aquí mismo.',
      onlineEmptyTitle: 'Todavía no hay clases publicadas', onlineEmptyDesc: 'En cuanto se cuelgue una clase grabada, la verás aquí.',
      onlineWatchBtn: 'Ver clase', onlineHideBtn: 'Ocultar reproductor', onlineError: 'No hemos podido cargar las clases.',
      onlineLoginTitle: 'Accede para ver las clases', onlineLoginDesc: 'Las clases online están en la zona privada.',
      onlineGoProfileBtn: 'Iniciar sesión / crear cuenta', onlineMinSuffix: 'min',
      onlineSinBonoTitle: 'Necesitas un bono activo', onlineSinBonoDesc: 'Contrata un bono para verlas.', onlineGoTarifasBtn: 'Ver bonos y tarifas'
    };
    const nTrMock = (k) => (Object.prototype.hasOwnProperty.call(textos, k) ? textos[k] : `{${k}}`);
    const fabrica = new Function(
      'currentUser', 'nativeSupa', 'window', 'document', 'gyTelemetry', 'nTr', 'renderNativeSkeletonCards', 'escapeHtmlNat', 'langFn', 'cacheInicial', 'permisoOnline',
      `const puedeVerOnline = permisoOnline === true;
       const getNativeLang = langFn || (() => 'es');
       let clasesOnlineCache = cacheInicial || null;
       const clasesOnlineCargando = false;
       ${codigo}
       return { render: renderClasesOnlineScreen, cargar: cargarClasesOnline, extrae: youtubeIdDesdeUrl };`
    );
    const docMock = { getElementById: () => null, querySelectorAll: () => [] };
    // orden: currentUser, nativeSupa, window, document, gyTelemetry, nTr, esqueletos, escape, idioma, cache
    const ctx = fabrica(
      { id: 'u', email: 'p@genyoga.studio' },
      null,
      { gyHaptic: () => {} },
      docMock,
      null,
      nTrMock,
      () => '<div class="skeleton"></div>',
      (v) => String(v ?? '').replace(/[<>"]/g, ''),
      () => 'es',
      clasesMock,
      true
    );
    const htmlPantalla = ctx.render();
    if (htmlPantalla.includes('CLASES ONLINE.')) pass('título y cabecera de la sección');
    else fail('la pantalla no muestra el título de la sección');
    if (htmlPantalla.includes('Vinyasa suave · Yanira') && htmlPantalla.includes('Hatha recuperador')) pass('lista de clases publicadas');
    else fail('la lista no muestra las clases');
    if (htmlPantalla.includes('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')) pass('reproductor dentro de la app (ID directo)');
    else fail('no se genera el iframe del vídeo con ID directo');
    if (htmlPantalla.includes('https://www.youtube-nocookie.com/embed/ABCDEFGH123')) pass('reproductor con enlace corto de YouTube');
    else fail('no se extrae el ID desde youtu.be');
    if (htmlPantalla.includes('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')) pass('miniatura automática de YouTube');
    else fail('no se usa la miniatura de YouTube');
    if (htmlPantalla.includes('online-player-aaaa1111-aaaa-1111-aaaa-1111aaaa1111')) pass('zona de reproductor por clase');
    else fail('falta el contenedor del reproductor por clase');
    if (clasesMock.every((c) => !htmlPantalla.includes('plantillas sin escape'))) pass('marcado escapado');
    // Sin sesión: debe pedir cuenta
    const ctxSinSesion = fabrica(
      null, null, { gyHaptic: () => {} }, docMock, null,
      nTrMock, () => '', (v) => String(v ?? ''), () => 'es', null, false
    );
    const htmlLogin = ctxSinSesion.render();
    if (htmlLogin.includes('Iniciar sesión / crear cuenta') && htmlLogin.includes('Accede para ver las clases')) pass('sin sesión pide iniciar sesión');
    else fail('sin sesión debería pedir cuenta');
    const ctxSinBono = fabrica({ id: 'u' }, null, { gyHaptic: () => {} }, docMock, null,
      nTrMock, () => '', (v) => String(v ?? ''), () => 'es', null, false);
    const htmlSinBono = ctxSinBono.render();
    if (htmlSinBono.includes('Necesitas un bono activo') && htmlSinBono.includes('Ver bonos y tarifas')) pass('con cuenta pero sin bono avisa y lleva a tarifas');
    else fail('sin bono debería avisar y llevar a tarifas');
  } catch (e) {
    fail(`error al ejecutar el marcado de Clases Online: ${e.message}`);
  }
}

console.log('');
if (errores.length) {
  console.error(`❌ check-clases-online: ${errores.length} fallo(s).`);
  process.exit(1);
}
console.log('✅ check-clases-online: sección «Clases Online» verificada.');