// Actualiza la ficha de tienda (textos + capturas) en App Store Connect y/o Google Play.
//   node scripts/update-store-listing.mjs apple [--version 18.12] [--dry-run] [--build 299]
//   node scripts/update-store-listing.mjs play  [--dry-run]
// Apple: usa APP_STORE_CONNECT_PRIVATE_KEY (o _P8) + APP_STORE_CONNECT_KEY_ID/ISSUER_ID.
//   Crea/actualiza la versión, los textos es-ES/en-US y los conjuntos de capturas
//   (APP_IPHONE_67, APP_IPHONE_65, APP_IPAD_PRO_3GEN_129). NO envía a revisión:
//   eso lo hace scripts/submit-testflight.mjs cuando el hueco está libre.
// Play: usa PLAY_SERVICE_ACCOUNT_JSON (JSON de la service account). Crea un edit,
//   actualiza los listings es-ES/en-US, reemplaza phoneScreenshots y featureGraphic
//   y confirma el edit (pasa a revisión de Google).
// Los textos viven en docs/store-listing/textos.json y las imágenes en
// docs/store-listing/capturas/. Sin --dry-run, aplica los cambios de verdad.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const textos = JSON.parse(fs.readFileSync(path.join(root, 'docs/store-listing/textos.json'), 'utf8'));
const CAP = path.join(root, 'docs/store-listing/capturas');
const args = process.argv.slice(2);
const get = (n, d = null) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const TARGET = args[0];
const DRY = args.includes('--dry-run');
if (!['apple', 'play'].includes(TARGET)) { console.error('Uso: node scripts/update-store-listing.mjs <apple|play> [--version 18.12] [--dry-run]'); process.exit(1); }
const log = (...a) => console.log(...a);
const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');

// ---------- Validación de límites ----------
function validate() {
  const errs = [];
  for (const [loc, t] of Object.entries(textos.apple)) {
    if (t.name && t.name.length > 30) errs.push(`apple/${loc} name ${t.name.length}>30`);
    if (t.description.length > 4000) errs.push(`apple/${loc} description ${t.description.length}>4000`);
    if (t.keywords.length > 100) errs.push(`apple/${loc} keywords ${t.keywords.length}>100`);
    if (t.whatsNew.length > 4000) errs.push(`apple/${loc} whatsNew ${t.whatsNew.length}>4000`);
    if (t.promotionalText.length > 170) errs.push(`apple/${loc} promo ${t.promotionalText.length}>170`);
  }
  for (const [loc, t] of Object.entries(textos.play)) {
    if (t.title.length > 30) errs.push(`play/${loc} title ${t.title.length}>30`);
    if (t.shortDescription.length > 80) errs.push(`play/${loc} short ${t.shortDescription.length}>80`);
    if (t.fullDescription.length > 4000) errs.push(`play/${loc} full ${t.fullDescription.length}>4000`);
  }
  if (errs.length) { console.error('❌ Límites superados:\n' + errs.join('\n')); process.exit(1); }
  log('✅ Textos dentro de límites');
}
validate();
const shots = (rel) => { const d = path.join(CAP, rel); return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.png')).sort().map((f) => path.join(d, f)) : []; };

// ================= APPLE =================
async function apple() {
  const VERSION = get('version', textos.version);
  const P8 = process.env.APP_STORE_CONNECT_P8 || process.env.APP_STORE_CONNECT_PRIVATE_KEY;
  const KEY_ID = process.env.APP_STORE_CONNECT_KEY_ID || 'W475U96PNK';
  const ISSUER_ID = process.env.APP_STORE_CONNECT_ISSUER_ID || 'c8f0f943-872c-4153-b89a-86fb7cc78b8f';
  if (!P8 || !P8.includes('BEGIN PRIVATE KEY')) { console.error('❌ Falta APP_STORE_CONNECT_PRIVATE_KEY/_P8'); process.exit(1); }
  const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const mkToken = () => {
    const now = Math.floor(Date.now() / 1000);
    const header = b64u(JSON.stringify({ alg: 'ES256', kid: KEY_ID, typ: 'JWT' }));
    const payload = b64u(JSON.stringify({ iss: ISSUER_ID, iat: now - 60, exp: now + 900, aud: 'appstoreconnect-v1' }));
    const data = Buffer.from(`${header}.${payload}`);
    const sig = crypto.sign('SHA256', data, { key: crypto.createPrivateKey({ key: P8.trim() + '\n', format: 'pem' }), dsaEncoding: 'ieee-p1363' });
    return `${header}.${payload}.${b64u(sig)}`;
  };
  let token = mkToken();
  const api = async (method, p, body = null) => {
    const doIt = async (tk) => {
      const r = await fetch(`https://api.appstoreconnect.apple.com${p}`, { method, headers: { Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const text = await r.text();
      let json = null; try { json = JSON.parse(text); } catch {}
      if (!r.ok) throw new Error(`API ${method} ${p} → ${r.status}: ${json?.errors?.map((e) => `${e.code}: ${e.detail || e.title}`).join(' | ') || text.slice(0, 300)}`);
      return json;
    };
    try { return await doIt(token); } catch (e) { if (String(e.message).includes('401')) { token = mkToken(); return doIt(token); } throw e; }
  };
  const write = async (fn, label) => { if (DRY) { log(`  🧪 [dry-run] ${label}`); return null; } const r = await fn(); log(`  ✅ ${label}`); return r; };

  log(`\n🍎 App Store Connect — ficha v${VERSION}${DRY ? ' (DRY-RUN)' : ''}`);
  const app = (await api('GET', '/v1/apps?filter[bundleId]=com.genyoga.app&limit=1')).data?.[0];
  if (!app) throw new Error('App no encontrada por bundleId com.genyoga.app');
  log(`  App: ${app.attributes?.name} (${app.id})`);

  // Actualizar nombre visible de la app en App Store (appInfoLocalizations) si existe una appInfo editable
  try {
    const infos = (await api('GET', `/v1/apps/${app.id}/appInfos?limit=10`)).data || [];
    const editableInfo = infos.find((i) => ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED'].includes(i.attributes?.appStoreState));
    if (editableInfo) {
      const infoLocs = (await api('GET', `/v1/appInfos/${editableInfo.id}/appInfoLocalizations?limit=50`)).data || [];
      for (const loc of ['es-ES', 'en-US']) {
        const wantedName = textos.apple[loc]?.name;
        if (!wantedName) continue;
        const infoLoc = infoLocs.find((l) => l.attributes?.locale === loc);
        if (infoLoc && infoLoc.attributes?.name !== wantedName) {
          try {
            await write(
              () => api('PATCH', `/v1/appInfoLocalizations/${infoLoc.id}`, {
                data: { type: 'appInfoLocalizations', id: infoLoc.id, attributes: { name: wantedName } },
              }),
              `Nombre App Store (${loc}) actualizado: "${infoLoc.attributes?.name}" → "${wantedName}"`,
            );
          } catch (nameErr) {
            log(`  ⚠️ No se pudo cambiar el nombre App Store (${loc}) a "${wantedName}": ${nameErr.message}`);
            log(`     Si Apple indica que "${wantedName}" ya está en uso, usa un nombre único (p. ej. "GEN Yoga Studio", máx 30 chars).`);
          }
        } else if (infoLoc) {
          log(`  ✅ Nombre App Store (${loc}) ya es "${wantedName}"`);
        }
      }
    } else {
      log(`  ℹ️ Sin appInfo editable ahora mismo (${infos.map((i) => i.attributes?.appStoreState).join(', ') || 'ninguna'}): el nombre App Store se actualizará cuando la nueva versión sea editable.`);
    }
  } catch (infoErr) {
    log(`  ⚠️ No se pudo inspeccionar appInfos (${infoErr.message}); continúa con textos y capturas.`);
  }

  const versions = await api('GET', `/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=50`);
  let version = (versions.data || []).find((v) => v.attributes.versionString === VERSION);
  if (version) {
    log(`  Versión ${VERSION} existe (${version.attributes.appStoreState})`);
    if (!['PREPARE_FOR_SUBMISSION', 'READY_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED'].includes(version.attributes.appStoreState)) {
      throw new Error(`La versión ${VERSION} está en estado ${version.attributes.appStoreState} (no editable). Espera a que salga de revisión o usa otra versión.`);
    }
  } else if (!DRY) {
    try {
      version = (await api('POST', '/v1/appStoreVersions', { data: { type: 'appStoreVersions', attributes: { platform: 'IOS', versionString: VERSION }, relationships: { app: { data: { type: 'apps', id: app.id } } } } })).data;
    } catch (e) {
      if (String(e.message).includes('409')) {
        const enRevision = (versions.data || []).filter((v) => ['WAITING_FOR_REVIEW', 'IN_REVIEW', 'PENDING_APPLE_RELEASE', 'PENDING_DEVELOPER_RELEASE'].includes(v.attributes.appStoreState));
        throw new Error(`Apple no permite crear la versión ${VERSION} ahora (409): hay otra versión en revisión/publicación (${enRevision.map((v) => v.attributes.versionString).join(', ') || '?'}). Cuando salga de revisión, repite este comando tal cual: creará la versión, subirá textos y capturas. Detalle: ${e.message}`);
      }
      throw e;
    }
    log(`  ✅ Versión ${VERSION} creada (${version.id})`);
  } else {
    log(`  🧪 [dry-run] se crearía la versión ${VERSION}`);
  }

  const SETS = [
    ['APP_IPHONE_67', 'ios-67'],
    ['APP_IPHONE_65', 'ios-65'],
    ['APP_IPAD_PRO_3GEN_129', 'ipad-129'],
  ];

  for (const loc of ['es-ES', 'en-US']) {
    const t = textos.apple[loc];
    const langDir = loc === 'es-ES' ? 'es' : 'en';
    if (!t) continue;
    log(`\n  🌍 ${loc}`);
    const locs = version ? (await api('GET', `/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations?limit=50`)).data || [] : [];
    let localization = locs.find((l) => l.attributes.locale === loc);
    if (!localization && version && !DRY) {
      localization = (await api('POST', '/v1/appStoreVersionLocalizations', { data: { type: 'appStoreVersionLocalizations', attributes: { locale: loc, description: t.description, keywords: t.keywords, whatsNew: t.whatsNew, promotionalText: t.promotionalText, supportUrl: t.supportUrl, marketingUrl: t.marketingUrl }, relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: version.id } } } } })).data;
      log(`  ✅ Localización ${loc} creada`);
    } else if (localization) {
      await write(() => api('PATCH', `/v1/appStoreVersionLocalizations/${localization.id}`, { data: { type: 'appStoreVersionLocalizations', id: localization.id, attributes: { description: t.description, keywords: t.keywords, whatsNew: t.whatsNew, promotionalText: t.promotionalText, supportUrl: t.supportUrl, marketingUrl: t.marketingUrl } } }), `Textos ${loc} actualizados`);
    } else {
      log(`  🧪 [dry-run] se crearía la localización ${loc} con textos`);
    }
    if (!localization) { log('  ℹ️ Sin localización: se omite subida de capturas en dry-run'); continue; }

    for (const [displayType, rel] of SETS) {
      const files = shots(`${rel}/${langDir}`);
      if (!files.length) { log(`  ⚠️ Sin capturas en ${rel}/${langDir}`); continue; }
      log(`  🖼️ ${displayType}: ${files.length} capturas`);
      const sets = (await api('GET', `/v1/appStoreVersionLocalizations/${localization.id}/appScreenshotSets?limit=50`)).data || [];
      let set = sets.find((s) => s.attributes.screenshotDisplayType === displayType);
      if (!set) {
        if (DRY) { log(`    🧪 [dry-run] se crearía el set ${displayType}`); continue; }
        set = (await api('POST', '/v1/appScreenshotSets', { data: { type: 'appScreenshotSets', attributes: { screenshotDisplayType: displayType }, relationships: { appStoreVersionLocalization: { data: { type: 'appStoreVersionLocalizations', id: localization.id } } } } })).data;
        log(`    ✅ Set ${displayType} creado`);
      }
      const existing = (await api('GET', `/v1/appScreenshotSets/${set.id}/appScreenshots?limit=50`)).data || [];
      for (const old of existing) await write(() => api('DELETE', `/v1/appScreenshots/${old.id}`), `Captura antigua ${old.id} eliminada (${displayType})`);
      for (const file of files) {
        const buf = fs.readFileSync(file);
        const fileName = path.basename(file);
        if (DRY) { log(`    🧪 [dry-run] subiría ${fileName} (${buf.length} bytes)`); continue; }
        const res = (await api('POST', '/v1/appScreenshots', { data: { type: 'appScreenshots', attributes: { fileSize: buf.length, fileName }, relationships: { appScreenshotSet: { data: { type: 'appScreenshotSets', id: set.id } } } } })).data;
        for (const op of res.attributes.uploadOperations || []) {
          const part = buf.subarray(op.offset, op.offset + op.length);
          const headers = { 'Content-Length': String(part.length) };
          for (const h of op.requestHeaders || []) headers[h.name] = h.value;
          const up = await fetch(op.url, { method: op.method || 'PUT', headers, body: part });
          if (!up.ok && up.status !== 201) throw new Error(`Upload ${fileName} parte ${op.offset} → HTTP ${up.status}`);
        }
        await api('PATCH', `/v1/appScreenshots/${res.id}`, { data: { type: 'appScreenshots', id: res.id, attributes: { uploaded: true, sourceFileChecksum: md5(buf) } } });
        log(`    ✅ ${fileName} subida (${displayType})`);
      }
    }
  }
  log('\n🎉 Apple: ficha preparada. Siguiente paso (cuando el hueco esté libre):');
  log(`   node scripts/submit-testflight.mjs --version ${VERSION} --build ${process.env.APP_BUILD || '<build>'} --whats-new "..."`);
  log('   (submit-testflight asocia el build y envía a revisión; en CI: workflow submit-ios-auto).');
}

// ================= GOOGLE PLAY =================
async function play() {
  const PKG = 'gen.yoga.app';
  const raw = process.env.PLAY_SERVICE_ACCOUNT_JSON;
  if (!raw) { console.error('❌ Falta PLAY_SERVICE_ACCOUNT_JSON'); process.exit(1); }
  const sa = JSON.parse(raw);
  const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64u(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }))}`;
  const sig = crypto.sign('SHA256', Buffer.from(unsigned), { key: crypto.createPrivateKey({ key: sa.private_key, format: 'pem' }), padding: crypto.constants.RSA_PKCS1_PADDING });
  const assertion = `${unsigned}.${b64u(sig)}`;
  const tokRes = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
  const tokJson = await tokRes.json().catch(() => ({}));
  if (!tokJson.access_token) { console.error('❌ OAuth Play:', JSON.stringify(tokJson).slice(0, 300)); process.exit(1); }
  const ACCESS = tokJson.access_token;
  const api = async (method, p, body) => {
    const r = await fetch(`https://androidpublisher.googleapis.com/androidpublisher/v3${p}`, { method, headers: { Authorization: `Bearer ${ACCESS}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    if (!r.ok) throw new Error(`Play API ${method} ${p} → ${r.status}: ${text.slice(0, 400)}`);
    return json;
  };
  const uploadImage = async (editId, lang, imageType, file) => {
    const url = `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PKG}/edits/${editId}/listings/${lang}/${imageType}`;
    const r = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${ACCESS}`, 'Content-Type': 'image/png' }, body: fs.readFileSync(file) });
    if (!r.ok) throw new Error(`Upload ${imageType}/${lang}/${path.basename(file)} → HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return r.json();
  };

  log(`\n▶️ Google Play — ficha gen.yoga.app${DRY ? ' (DRY-RUN)' : ''}`);
  // Los tracks/listings se leen dentro de un edit (no hay GET standalone en v3).
  const edit = await api('POST', `/applications/${PKG}/edits`, {});
  log(`  Edit abierto: ${edit.id}`);
  for (const tr of ['production', 'internal']) {
    const t = await api('GET', `/applications/${PKG}/edits/${edit.id}/tracks/${tr}`).catch(() => null);
    if (t?.releases) for (const rel of t.releases) log(`  Release ${tr}: versionCodes=${JSON.stringify(rel.versionCodes)} status=${rel.status} name=${rel.name || ''}`);
  }
  const PROMOTE = args.includes('--promote-production');
  if (PROMOTE && !DRY) {
    const vc = get('version-code', '299');
    await api('PUT', `/applications/${PKG}/edits/${edit.id}/tracks/production`, { releases: [{ versionCodes: [vc], status: 'completed' }] });
    log(`  ✅ versionCode ${vc} promovido a producción dentro de este edit`);
  }
  if (DRY) {
    const cur = await api('GET', `/applications/${PKG}/edits/${edit.id}/listings/es-ES`).catch(() => null);
    if (cur) log(`  Listing es-ES actual: title="${cur.title}" short="${(cur.shortDescription || '').slice(0, 60)}"`);
    await api('DELETE', `/applications/${PKG}/edits/${edit.id}`).catch(() => {});
    log('  🧪 [dry-run] edit descartado sin cambios');
    return;
  }

  for (const loc of ['es-ES', 'en-US']) {
    const t = textos.play[loc];
    if (!t) continue;
    const langDir = loc === 'es-ES' ? 'es' : 'en';
    await api('PUT', `/applications/${PKG}/edits/${edit.id}/listings/${loc}`, { title: t.title, shortDescription: t.shortDescription, fullDescription: t.fullDescription });
    log(`  ✅ Listing ${loc} actualizado`);
    await api('DELETE', `/applications/${PKG}/edits/${edit.id}/listings/${loc}/phoneScreenshots`).catch(() => {});
    for (const f of shots(`android/${langDir}`)) { await uploadImage(edit.id, loc, 'phoneScreenshots', f); log(`  ✅ Captura ${loc}/${path.basename(f)}`); }
    const fg = path.join(CAP, 'feature-graphic.png');
    await api('DELETE', `/applications/${PKG}/edits/${edit.id}/listings/${loc}/featureGraphic`).catch(() => {});
    await uploadImage(edit.id, loc, 'featureGraphic', fg);
    log(`  ✅ Feature graphic ${loc}`);
  }
  await api('POST', `/applications/${PKG}/edits/${edit.id}:commit`, {});
  log('\n🎉 Play: edit confirmado. La ficha pasa a revisión de Google y se publica al aprobarse.');
}

if (TARGET === 'apple') await apple(); else await play();
