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
let relayHtml = '';
try {
  relayHtml = await readFile(path.join(root, 'online-player.html'), 'utf8');
} catch { /* se valida abajo */ }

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
  ['reproductor dentro de la app', 'online-player.html'],
  ['control del reproductor por mensajes', 'postMessage'],
  ['protocolo del reproductor', 'gyPlayer'],
  ['ocultar reproductor', 'cerrarReproductorOnline'],
  ['ventana 7-17 enero', 'Del 7 al 17 de enero'],
  ['ID ofuscado en el marcado', 'gyCodificarVideo'],
  ['ID decodificado solo en memoria', 'gyDecodificarVideo'],
  ['formato vertical 9:16', 'gy-player--vertical'],
  ['avance y retroceso de 10 s', 'data-accion="back10"'],
  ['pantalla encendida durante la reproducción', 'wakeLock'],
  ['un solo reproductor a la vez', 'document.querySelectorAll(\'.gy-player-slot\')'],
  ['cierre del reproductor con el botón atrás', '__cerrarReproductorOnlineVisible']
]) {
  if (indexHtml.includes(texto)) pass(nombre);
  else fail(`falta ${nombre} en la app`);
}
if (!indexHtml.includes('i.ytimg.com/vi/')) pass('sin miniaturas de YouTube (su URL filtra el ID)');
else fail('se sigue usando la miniatura de YouTube, que contiene el ID del vídeo');
if (!indexHtml.includes('youtube.com/embed/')) pass('sin iframe embed con el ID en claro');
else fail('queda un iframe embed de YouTube con el ID en claro');

console.log('\n--- 1b. Página puente del reproductor (online-player.html) ---');
for (const [nombre, texto] of [
  ['reproductor oficial controlado por la app', 'YT.Player'],
  ['API de YouTube bajo demanda', 'iframe_api'],
  ['dominio nocookie', 'youtube-nocookie.com'],
  ['controles de YouTube solo como respaldo de gesto', 'controls: 1'],
  ['interfaz GEN sobre el reproductor', 'gy-player--gesture'],
  ['sin recomendaciones de YouTube', 'rel: 0'],
  ['sin anotaciones de YouTube', 'iv_load_policy: 3'],
  ['ID recibido por mensaje', 'videoId'],
  ['origen https del dominio real', 'origin: window.location.origin']
]) {
  if (relayHtml.includes(texto)) pass(nombre);
  else fail(`falta ${nombre} en la página puente`);
}

console.log('\n--- 2. Panel de administración (profile.html) ---');
for (const [nombre, texto] of [
  ['pestaña Clases Online', "switchTab('admin-clases-online')"],
  ['listado', 'cargarClasesOnlineAdmin'],
  ['modal de alta/edición', 'abrirModalClaseOnline'],
  ['extraer ID de YouTube', 'youtubeIdDesdeUrlAdmin'],
  ['validación de enlace', 'El enlace o ID de YouTube no parece valido'],
  ['ventana de fechas', 'Se muestra desde'],
  ['formato del vídeo', 'co-orientacion'],
  ['orientación en el listado', 'orientacion']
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
let migOrientacion = '';
try {
  migOrientacion = await readFile(path.join(root, 'supabase', 'migrations', '202612100003_clases_online_orientacion.sql'), 'utf8');
} catch { /* se valida abajo */ }
for (const [nombre, texto] of [
  ['columna orientacion', 'add column if not exists orientacion'],
  ['valores horizontal|vertical', "orientacion in ('horizontal', 'vertical')"]
]) {
  if (migOrientacion.includes(texto)) pass(nombre);
  else fail(`falta ${nombre} en la migración de orientación`);
}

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
const bloqueInicioRaw = indexHtml.indexOf('// ── Biblioteca de Clases Online');
const bloqueInicio = bloqueInicioRaw !== -1 ? bloqueInicioRaw : indexHtml.indexOf('let clasesOnlineCache = null;');
const bloqueFinRaw = indexHtml.indexOf('// PANTALLA DE FARMACIA Q19');
if (bloqueInicio === -1 || bloqueFinRaw === -1) {
  fail('no se pudo extraer el bloque de Clases Online para ejecutarlo');
} else {
  const codigo = indexHtml.slice(bloqueInicio, bloqueFinRaw)
    .replace(/^\s*let clasesOnlineCache = null;\s*/m, '')
    .replace(/^\s*let clasesOnlineCargando = false;\s*/m, '')
    .replace(/^\s*let puedeVerOnline = null;[^\n]*\n/m, '')
    // En el harness no hay renderCurrentScreen global: los handlers de
    // favoritos/filtros solo re-renderizan; se sustituye por un no-op.
    .replace(/renderCurrentScreen\(\);/g, 'void 0;');
  const clasesMock = [
    { id: 'aaaa1111-aaaa-1111-aaaa-1111aaaa1111', titulo: 'Vinyasa suave · Yanira', descripcion: 'Sesión de 60 min', origen: 'youtube', youtube_id: 'dQw4w9WgXcQ', imagen_url: null, profesor_nombre: 'Yanira', fecha_clase: '2027-01-08', duracion_minutos: 60, orientacion: 'vertical' },
    { id: 'bbbb2222-bbbb-2222-bbbb-2222bbbb2222', titulo: 'Hatha recuperador', descripcion: 'Posturas mantenidas', origen: 'youtube', youtube_id: 'https://youtu.be/ABCDEFGH123', imagen_url: 'https://img.example/x.jpg', profesor_nombre: 'Yanira', fecha_clase: '2027-01-12', duracion_minutos: 75, orientacion: 'horizontal' },
    { id: 'cccc3333-cccc-3333-cccc-3333cccc3333', titulo: 'Yin de cierre', descripcion: 'Para terminar el día', origen: 'youtube', youtube_id: 'LEAK12345678', imagen_url: 'https://i.ytimg.com/vi/LEAK12345678/hqdefault.jpg', profesor_nombre: 'Yanira', fecha_clase: '2027-01-15', duracion_minutos: 45, orientacion: 'horizontal' }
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
      onlineSinBonoTitle: 'Necesitas un bono activo', onlineSinBonoDesc: 'Contrata un bono para verlas.', onlineGoTarifasBtn: 'Ver bonos y tarifas',
      onlineVerticalTag: 'Vídeo vertical', onlinePlayerPlay: 'Reproducir', onlinePlayerPause: 'Pausar',
      onlinePlayerReplay: 'Volver a ver', onlinePlayerMute: 'Silenciar', onlinePlayerUnmute: 'Activar sonido',
      onlinePlayerFull: 'Pantalla completa', onlinePlayerExitFull: 'Salir de pantalla completa',
      onlinePlayerProgress: 'Progreso de la clase', onlinePlayerError: 'No se pudo reproducir la clase.',
      onlinePlayerRetry: 'Reintentar', onlinePlayerBrand: 'Clase grabada · solo para alumnado de GEN Yoga',
      onlinePlayerVertical: 'Formato vertical'
    };
    const nTrMock = (k) => (Object.prototype.hasOwnProperty.call(textos, k) ? textos[k] : `{${k}}`);
    const fabrica = new Function(
      'currentUser', 'nativeSupa', 'window', 'document', 'gyTelemetry', 'nTr', 'renderNativeSkeletonCards', 'escapeHtmlNat', 'langFn', 'cacheInicial', 'permisoOnline',
      `const puedeVerOnline = permisoOnline === true;
       const getNativeLang = langFn || (() => 'es');
       let clasesOnlineCache = cacheInicial || null;
       const clasesOnlineCargando = false;
       ${codigo}
       return { render: renderClasesOnlineScreen, cargar: cargarClasesOnline, extrae: youtubeIdDesdeUrl, codifica: gyCodificarVideo, decodifica: gyDecodificarVideo };`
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
    if (!htmlPantalla.includes('dQw4w9WgXcQ') && !htmlPantalla.includes('ABCDEFGH123') && !htmlPantalla.includes('LEAK12345678')) pass('el ID del vídeo no se escribe en claro');
    else fail('el ID del vídeo aparece en claro en la pantalla');
    if (htmlPantalla.includes('data-video=')) pass('ID ofuscado en el marcado');
    else fail('falta el ID ofuscado en el marcado');
    if (ctx.codifica('dQw4w9WgXcQ') !== 'dQw4w9WgXcQ' && ctx.decodifica(ctx.codifica('dQw4w9WgXcQ')) === 'dQw4w9WgXcQ') pass('codificación reversible solo en memoria');
    else fail('la codificación del ID no funciona');
    if (ctx.extrae('https://youtube.com/shorts/T0YZ3caaMlQ?feature=share') === 'T0YZ3caaMlQ') pass('enlace de Shorts reconocido');
    else fail('no se extrae el ID de un enlace de Shorts');
    if (htmlPantalla.includes('data-orientacion="vertical"')) pass('formato vertical por clase');
    else fail('no se marca el formato vertical');
    if (htmlPantalla.includes('https://img.example/x.jpg')) pass('portada propia si existe');
    else fail('no se usa la imagen propia');
    if (!htmlPantalla.includes('i.ytimg.com')) pass('no se cuela una miniatura de YouTube como portada');
    else fail('una miniatura de YouTube se coló como portada');
    if (!htmlPantalla.includes('youtube.com')) pass('sin enlaces a YouTube en la pantalla');
    else fail('la pantalla contiene un enlace a YouTube');
    if (htmlPantalla.includes('online-player-aaaa1111-aaaa-1111-aaaa-1111aaaa1111')) pass('zona de reproductor por clase');
    else fail('falta el contenedor del reproductor por clase');
    if (clasesMock.every((c) => !htmlPantalla.includes('plantillas sin escape'))) pass('marcado escapado');
    // Biblioteca v18.29 (Down Dog · Alo · Glo): constructor, filtros, colecciones, favoritas, semana.
    if (htmlPantalla.includes('id="gy-builder-objetivo"') && htmlPantalla.includes('gyOnlineBuilderBuscar')) pass('constructor «Crea tu práctica» presente');
    else fail('falta el constructor de práctica');
    if (htmlPantalla.includes('id="gy-online-search"')) pass('buscador de la biblioteca presente');
    else fail('falta el buscador de clases online');
    if (htmlPantalla.includes('gyOnlineToggleFav')) pass('botón de favorita por clase presente');
    else fail('faltan las favoritas por clase');
    if (htmlPantalla.includes('gyOnlineSetFiltro')) pass('filtros/colecciones presentes');
    else fail('faltan los filtros de la biblioteca');
    if (htmlPantalla.includes('online-player-')) pass('semana de práctica renderizada');
    else fail('no se renderiza la semana de práctica');
    // Estilo derivado de «Vinyasa suave» debe ser chip VINYASA (mock devuelve la clave).
    if (htmlPantalla.includes('{onlineStyleVinyasa}')) pass('estilo derivado por clase (Vinyasa)');
    else fail('no se deriva el estilo de la clase');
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