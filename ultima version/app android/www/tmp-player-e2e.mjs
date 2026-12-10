import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const html = await readFile(path.join(root, 'index.html'), 'utf8');
const hook = `
            window.__gyTest = {
                setEstado: function (usuario, cache) {
                    currentUser = usuario;
                    clasesOnlineCache = cache;
                    puedeVerOnline = true;
                },
                render: function () { return renderClasesOnlineScreen(); },
                cerrarTodos: function () { window.__cerrarReproductoresOnline(); },
                estado: function () { return Array.from(gyOnlinePlayers.values()).map(function (e) { return { claseId: e.claseId, estadoYt: e.estadoYt, reproduciendo: e.reproduciendo, duracion: e.duracion, tiempo: e.tiempo }; }); }
            };
`;
const idx = html.lastIndexOf('})();');
const inyectado = html.slice(0, idx) + hook + html.slice(idx);

const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const page = await context.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE ERROR:', m.text()); });
page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));

await page.route('**/index.html*', async (route) => {
  await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: inyectado });
});
await page.goto('http://127.0.0.1:5510/index.html?native_preview=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !!window.__gyTest, null, { timeout: 20000 });
await page.waitForTimeout(1500);

const clase = {
  id: 'clase-test', titulo: 'Apertura de GEN YOGA', descripcion: 'Prueba del reproductor',
  origen: 'youtube', youtube_id: 'T0YZ3caaMlQ', imagen_url: null, profesor_nombre: 'Yanira',
  fecha_clase: '2026-12-10', duracion_minutos: 5, orientacion: 'horizontal', orden: 100
};
await page.evaluate((c) => {
  window.__gyTest.setEstado({ id: 'test-user', email: 'test@example.com' }, [c]);
  document.getElementById('native-app-content').innerHTML = window.__gyTest.render();
}, clase);

await page.getByRole('button', { name: /Ver clase/ }).click();
await page.waitForSelector('.gy-player');
await page.locator('.gy-player-bigplay').click();
await page.waitForSelector('.gy-player iframe', { timeout: 15000 });

await page.waitForFunction(() => {
  const cover = document.querySelector('.gy-player-cover');
  return cover && cover.classList.contains('is-hidden');
}, null, { timeout: 25000 });

const datos = await page.evaluate(() => {
  const iframe = document.querySelector('.gy-player iframe');
  return {
    src: iframe ? iframe.src : null,
    pointerEvents: iframe ? getComputedStyle(iframe).pointerEvents : null,
    visibleYoutube: /youtube/i.test(document.getElementById('native-app-content').innerText),
    estado: window.__gyTest.estado(),
    portadaOculta: document.querySelector('.gy-player-cover').classList.contains('is-hidden'),
    tiempo: document.querySelector('[data-time]') ? document.querySelector('[data-time]').textContent : null
  };
});
console.log('DATOS', JSON.stringify(datos, null, 2));
await page.screenshot({ path: '/private/var/folders/cy/tygdmsns7jsf074qg04kgyqh0000gq/T/opencode/player-horizontal.png' });

await page.evaluate(() => window.__gyTest.cerrarTodos());
const cerrado = await page.evaluate(() => ({
  iframes: document.querySelectorAll('.gy-player iframe').length,
  estado: window.__gyTest.estado().length
}));
console.log('CERRADO', JSON.stringify(cerrado));

await page.evaluate((c) => {
  window.__gyTest.setEstado({ id: 'test-user', email: 'test@example.com' }, [Object.assign({}, c, { id: 'clase-vertical', orientacion: 'vertical' })]);
  document.getElementById('native-app-content').innerHTML = window.__gyTest.render();
}, clase);
await page.getByRole('button', { name: /Ver clase/ }).click();
const ratio = await page.evaluate(() => {
  const stage = document.querySelector('.gy-player--vertical .gy-player-stage');
  if (!stage) return null;
  const r = stage.getBoundingClientRect();
  return { ancho: Math.round(r.width), alto: Math.round(r.height), ratio: +(r.width / r.height).toFixed(3) };
});
console.log('VERTICAL', JSON.stringify(ratio));
await page.screenshot({ path: '/private/var/folders/cy/tygdmsns7jsf074qg04kgyqh0000gq/T/opencode/player-vertical.png' });

await browser.close();
