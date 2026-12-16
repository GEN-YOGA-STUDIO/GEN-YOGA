// Captura las pantallas reales de la app (www empaquetado en "app ios/www")
// en modo native_preview, para generar las capturas de tienda.
// Uso: node scripts/capturar-pantallas-tienda.mjs [--salida scratch/store-raw]
// Requiere playwright-core (ya en devDependencies) y Chromium instalado.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wwwDir = path.join(root, 'app ios', 'www');
const OUT = process.argv.includes('--salida')
  ? process.argv[process.argv.indexOf('--salida') + 1]
  : path.join(root, 'scratch', 'store-raw');
fs.mkdirSync(OUT, { recursive: true });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const file = path.join(wwwDir, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(wwwDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const SCREENS = [
  ['01-inicio', null],
  ['02-clases', 'clases'],
  ['03-tarifas', 'tarifas'],
  ['04-consultas', 'consultas'],
  ['05-online', 'clases-online'],
];

async function clean(page) {
  await page.evaluate(() => {
    for (const sel of ['#flash-welcome-modal', '.swal2-container', '#gy-cookie-banner', '.cookie-banner', '#gy-offline-banner']) {
      document.querySelectorAll(sel).forEach((el) => { el.style.display = 'none'; });
    }
    const r = [...document.querySelectorAll('button')].find((b) => /Rechazar|Reject|Decline/i.test(b.textContent || ''));
    if (r) r.click();
  }).catch(() => {});
  await page.waitForTimeout(400);
}

async function shoot(browser, plat, lang) {
  const dims = plat === 'ios' ? { width: 430, height: 932, dsf: 3 } : { width: 360, height: 800, dsf: 3 };
  const ctx = await browser.newContext({
    viewport: { width: dims.width, height: dims.height },
    deviceScaleFactor: dims.dsf,
    isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    locale: lang === 'en' ? 'en-US' : 'es-ES',
  });
  for (const [name, tab] of SCREENS) {
    const page = await ctx.newPage();
    if (lang === 'en') await page.addInitScript(() => { try { localStorage.setItem('yoga-lang', 'en'); localStorage.setItem('lang', 'en'); } catch {} });
    await page.goto(`${BASE}/index.html?native_preview=1`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(3200);
    await clean(page);
    if (tab) {
      await page.evaluate((t) => { window.nativeGo && window.nativeGo(t); }, tab);
      await page.waitForTimeout(4200);
      await clean(page);
    }
    if (tab === 'clases') {
      // Elegir el día de la semana con más clases para una captura completa.
      let best = null, bestScore = -1;
      const chips = await page.locator('.ami-day').count();
      for (let i = 0; i < chips; i++) {
        await page.locator('.ami-day').nth(i).click().catch(() => {});
        await page.waitForTimeout(1200);
        const score = await page.evaluate(() => {
          const c = document.getElementById('native-app-content');
          return ((c?.innerText || '').match(/DISPONIBLE|RESERVADA|COMPLETA|AVAILABLE|BOOKED|FULL/g) || []).length;
        });
        if (score > bestScore) { bestScore = score; best = await page.screenshot(); }
        if (bestScore >= 4) break;
      }
      if (best) { fs.writeFileSync(path.join(OUT, `${plat}_${lang}_${name}.png`), best); console.log('OK', plat, lang, name, `score=${bestScore}`); await page.close(); continue; }
    }
    await page.screenshot({ path: path.join(OUT, `${plat}_${lang}_${name}.png`) });
    const txt = await page.evaluate(() => (document.getElementById('native-app-content')?.innerText || '').slice(0, 90).replace(/\n+/g, ' | '));
    console.log('OK', plat, lang, name, '|', txt);
    await page.close();
  }
  await ctx.close();
}

const browser = await chromium.launch();
for (const plat of ['ios', 'android']) for (const lang of ['es', 'en']) await shoot(browser, plat, lang);
await browser.close();
server.close();
console.log('Capturas en', OUT);
