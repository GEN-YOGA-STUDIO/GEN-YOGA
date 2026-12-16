// Genera las capturas de tienda con titular (marcos GEN) desde las pantallas
// crudas de scripts/capturar-pantallas-tienda.mjs.
// Uso: node scripts/generar-capturas-tienda.mjs [--raw scratch/store-raw]
// Salida: docs/store-listing/capturas/{ios-67,ios-65,ipad-129,android}/{es,en}/*.png
//         docs/store-listing/capturas/feature-graphic.png (1024x500, Google Play)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = process.argv.includes('--raw') ? process.argv[process.argv.indexOf('--raw') + 1] : path.join(root, 'scratch', 'store-raw');
const OUT = path.join(root, 'docs', 'store-listing', 'capturas');

const SCREENS = [
  { id: '01-inicio', es: ['Tu estudio de yoga,', 'siempre contigo'], esSub: 'Reserva en un toque · 1ª clase gratis', en: ['Your yoga studio,', 'always with you'], enSub: 'Book in one tap · First class free', crop: 1 },
  { id: '02-clases', es: ['El horario semanal,', 'en tu bolsillo'], esSub: 'Vinyasa, Hatha, Pilates, Yin y más', en: ['The weekly schedule,', 'in your pocket'], enSub: 'Vinyasa, Hatha, Pilates, Yin & more', crop: 0.88 },
  { id: '03-tarifas', es: ['Bonos para', 'cada ritmo'], esSub: 'Inicial 40 € · Mensual 65 € · Ilimitado 90 €', en: ['Passes for', 'every rhythm'], enSub: 'Starter €40 · Monthly €65 · Unlimited €90', crop: 1 },
  { id: '04-consultas', es: ['Salud', 'integrativa'], esSub: 'Psicología · Ayurveda · PNI con cita previa', en: ['Integrative', 'health'], enSub: 'Psychology · Ayurveda · PNI, by appointment', crop: 0.97 },
  { id: '05-online', es: ['Practica en casa,', 'cuando quieras'], esSub: 'Clases Online grabadas con tu bono activo', en: ['Practice at home,', 'anytime'], enSub: 'Recorded Online classes with your active pass', crop: 0.62 },
];

const SIZES = {
  'ios-67': { w: 1290, h: 2796, plat: 'ios', phoneW: 0.8 },
  'ios-65': { w: 1242, h: 2688, plat: 'ios', phoneW: 0.8 },
  'ipad-129': { w: 2048, h: 2732, plat: 'ios', phoneW: 0.52 },
  'android': { w: 1080, h: 2400, plat: 'android', phoneW: 0.78 },
};

function frameHtml({ w, h, phoneW, crop, title, sub, imgUrl }) {
  const k = w / 1290;
  const phoneAR = 1290 / 2796 / crop; // ancho/alto del marco (recorta si crop<1)
  return `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Nunito:wght@600;700;800;900&display=swap" rel="stylesheet">
<style>
 *{margin:0;padding:0;box-sizing:border-box}
 body{width:${w}px;height:${h}px;overflow:hidden;font-family:'Nunito',system-ui,sans-serif;
  background:
   radial-gradient(${1150 * k}px ${760 * k}px at 82% -6%, rgba(196,106,54,.55), rgba(196,106,54,0) 62%),
   radial-gradient(${900 * k}px ${700 * k}px at -10% 108%, rgba(122,84,50,.45), rgba(122,84,50,0) 60%),
   linear-gradient(180deg,#2e1b11 0%,#211209 55%,#180c06 100%);}
 .wrap{height:100%;display:flex;flex-direction:column;padding:${Math.round(78 * k)}px ${Math.round(72 * k)}px ${Math.round(64 * k)}px}
 .top{display:flex;justify-content:space-between;align-items:center}
 .kicker{font-size:${Math.round(31 * k)}px;font-weight:900;letter-spacing:.34em;color:#e09a63}
 .wordmark{font-size:${Math.round(31 * k)}px;font-weight:900;letter-spacing:.34em;color:rgba(247,234,217,.55)}
 h1{margin-top:${Math.round(34 * k)}px;font-size:${Math.round(96 * k)}px;line-height:1.03;font-weight:900;color:#f7ead9;letter-spacing:-.01em}
 .sub{margin-top:${Math.round(26 * k)}px;font-size:${Math.round(41 * k)}px;line-height:1.25;font-weight:700;color:#cdb096}
 .stage{flex:1;display:flex;justify-content:center;align-items:center;margin-top:${Math.round(54 * k)}px;min-height:0}
 .phone{width:${phoneW * 100}%;max-height:100%;aspect-ratio:${phoneAR};border-radius:${Math.round(52 * k)}px;background:#0d0805;
  padding:${Math.round(13 * k)}px;box-shadow:0 ${Math.round(46 * k)}px ${Math.round(90 * k)}px rgba(0,0,0,.55), 0 0 0 1px rgba(247,234,217,.14);overflow:hidden}
 .phone .scr{width:100%;height:100%;border-radius:${Math.round(40 * k)}px;overflow:hidden}
 .phone img{width:100%;height:100%;object-fit:cover;object-position:top center;display:block}
</style></head><body><div class="wrap">
 <div class="top"><div class="kicker">GEN YOGA · ALBACETE</div><div class="wordmark">GEN&nbsp;YOGA</div></div>
 <h1>${title}</h1>
 <div class="sub">${sub}</div>
 <div class="stage"><div class="phone"><div class="scr"><img src="${imgUrl}"></div></div></div>
</div></body></html>`;
}

function featureHtml(imgUrl, logoUrl) {
  return `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Nunito:wght@600;700;800;900&display=swap" rel="stylesheet">
<style>
 *{margin:0;padding:0;box-sizing:border-box}
 body{width:1024px;height:500px;overflow:hidden;font-family:'Nunito',system-ui,sans-serif;position:relative;
  background:radial-gradient(640px 420px at 88% -20%, rgba(196,106,54,.35), rgba(196,106,54,0) 60%),linear-gradient(115deg,#f6efe2 0%,#efe3cd 58%,#e6d3b3 100%)}
 .left{position:absolute;left:56px;top:0;height:100%;width:560px;display:flex;flex-direction:column;justify-content:center}
 .left img.logo{width:230px;height:auto;margin-bottom:30px;filter:brightness(0) sepia(.55) saturate(2.4) hue-rotate(-14deg) brightness(.62)}
 h1{font-size:47px;line-height:1.08;font-weight:900;color:#2b1a12}
 .sub{margin-top:18px;font-size:22px;line-height:1.4;font-weight:700;color:#7a5c43}
 .chips{margin-top:24px;display:flex;gap:10px}
 .chip{background:#3b2314;color:#f3e7d3;font-size:16px;font-weight:800;padding:10px 16px;border-radius:999px}
 .chip.light{background:rgba(59,35,20,.1);color:#3b2314}
 .right{position:absolute;right:84px;bottom:-150px;width:252px;transform:rotate(3deg)}
 .phone{border-radius:34px;background:#14100c;padding:9px;box-shadow:0 34px 70px rgba(59,35,20,.4)}
 .phone .scr{border-radius:27px;overflow:hidden;height:520px}
 .phone img{width:100%;height:100%;object-fit:cover;object-position:top center;display:block}
</style></head><body>
 <div class="left">
   <img class="logo" src="${logoUrl}">
   <h1>Tu yoga en Albacete,<br>en tu bolsillo</h1>
   <div class="sub">Horarios, reservas y Clases Online<br>del estudio GEN Yoga</div>
   <div class="chips"><span class="chip">1ª clase gratis</span><span class="chip light">Reserva en un toque</span></div>
 </div>
 <div class="right"><div class="phone"><div class="scr"><img src="${imgUrl}"></div></div></div>
</body></html>`;
}

const dataUri = (p) => {
  const ext = path.extname(p).toLowerCase();
  const mime = ext === '.webp' ? 'image/webp' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
  return `data:${mime};base64,` + fs.readFileSync(p).toString('base64');
};

const browser = await chromium.launch();
async function render(html, w, h, outPath) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.setContent(html, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => page.waitForTimeout(1200));
  await page.waitForTimeout(600);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await page.screenshot({ path: outPath });
  await page.close();
  console.log('OK', path.relative(root, outPath));
}

for (const [sizeId, size] of Object.entries(SIZES)) {
  for (const lang of ['es', 'en']) {
    for (const s of SCREENS) {
      const raw = path.join(RAW, `${size.plat}_${lang}_${s.id}.png`);
      if (!fs.existsSync(raw)) { console.log('FALTA', raw); continue; }
      const title = (lang === 'es' ? s.es : s.en).join('<br>');
      const sub = lang === 'es' ? s.esSub : s.enSub;
      const html = frameHtml({ w: size.w, h: size.h, phoneW: size.phoneW, crop: s.crop, title, sub, imgUrl: dataUri(raw) });
      await render(html, size.w, size.h, path.join(OUT, sizeId, lang, `${s.id}.png`));
    }
  }
}

const homeRaw = path.join(RAW, 'android_es_01-inicio.png');
const logo = path.join(root, 'app ios', 'www', 'img', 'logo1.webp');
fs.mkdirSync(OUT, { recursive: true });
await render(featureHtml(dataUri(homeRaw), dataUri(logo)), 1024, 500, path.join(OUT, 'feature-graphic.png'));
await browser.close();
console.log('Marco destacado OK');
