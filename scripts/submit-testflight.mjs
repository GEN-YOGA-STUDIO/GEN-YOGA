import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Automatiza el proceso post-TestFlight de App Store Connect:
//   1. Localiza la app por bundleId.
//   2. Reutiliza la versión editable existente o crea una nueva (versionString).
//   3. Espera a que el build (versionCode) termine de procesarse.
//   4. Asocia el build a la versión y rellena "Novedades" (whatsNew).
//   5. Envía la versión a revisión.
//
// Uso:
//   APP_STORE_CONNECT_P8="<contenido .p8>" node scripts/submit-testflight.mjs \
//     --version 13.13 --build 252 --whats-new "Correcciones y mejoras" [--platform IOS]
//
//   APP_STORE_CONNECT_P8="<contenido .p8>" node scripts/submit-testflight.mjs --cancel-review \
//     [--delete-version 13.13] [--dry-run]      -> sacar del envío de revisión la versión actual
//
//   node scripts/submit-testflight.mjs --auto --version 18.8 --build 293 --whats-new "…"
//     -> solo envía si no hay otra versión en revisión (para el cron de submit-ios-auto)
//
// La clave también puede venir del secreto APP_STORE_CONNECT_PRIVATE_KEY en CI.
const args = process.argv.slice(2);
const get = (name, def = null) => {
  const i = args.findIndex((a) => a === `--${name}`);
  return i >= 0 ? args[i + 1] : def;
};

const CANCEL_REVIEW = args.includes('--cancel-review');
const DRY_RUN = args.includes('--dry-run');
const AUTO = args.includes('--auto');
const DELETE_VERSION = get('delete-version');
const VERSION = get('version');
const BUILD = get('build');
const WHATS_NEW = get('whats-new', 'Correcciones y mejoras');
const PLATFORM = get('platform', 'IOS');
const BUNDLE_ID = get('bundle-id', 'com.genyoga.app');
const KEY_ID = process.env.APP_STORE_CONNECT_KEY_ID || 'W475U96PNK';
const ISSUER_ID = process.env.APP_STORE_CONNECT_ISSUER_ID || 'c8f0f943-872c-4153-b89a-86fb7cc78b8f';
const P8 = process.env.APP_STORE_CONNECT_P8 || process.env.APP_STORE_CONNECT_PRIVATE_KEY;

if (!CANCEL_REVIEW && (!VERSION || !BUILD)) {
  console.error('\n❌ Uso: node scripts/submit-testflight.mjs --version <x.y> --build <n> [--whats-new "texto"]');
  console.error('   Ejemplos: node scripts/submit-testflight.mjs --version 18.8 --build 293 --whats-new "…"');
  console.error('   Cancelar revisión: node scripts/submit-testflight.mjs --cancel-review [--delete-version 18.6] [--dry-run]');
  process.exit(1);
}
if (!P8 || !P8.includes('BEGIN PRIVATE KEY')) {
  console.error('\n❌ Falta la clave .p8 en APP_STORE_CONNECT_P8 (o APP_STORE_CONNECT_PRIVATE_KEY).');
  process.exit(1);
}

function base64url(input) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function jwt(privateKey, keyId, issuerId) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ iss: issuerId, iat: now - 60, exp: now + 15 * 60, aud: 'appstoreconnect-v1' }));
  const data = Buffer.from(`${header}.${payload}`);
  // ES256 en JWT exige firma cruda R||S (ieee-p1363), NO DER.
  const keyObject = crypto.createPrivateKey({ key: privateKey.trim() + '\n', format: 'pem' });
  const signature = crypto
    .sign('SHA256', data, { key: keyObject, dsaEncoding: 'ieee-p1363' })
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `${header}.${payload}.${signature}`;
}

async function api(method, path, body = null, token) {
  const res = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  if (!res.ok) {
    const details = json?.errors?.map((e) => {
      const base = `${e.code}: ${e.detail || e.title}`;
      const asociados = e.meta?.associatedErrors
        ? Object.values(e.meta.associatedErrors).flat().map((a) => a.detail || a.title).join(' | ')
        : '';
      return asociados ? `${base} (${asociados})` : base;
    }).join(' | ') || text.slice(0, 500);
    throw new Error(`API ${method} ${path} → ${res.status}: ${details}`);
  }
  return json;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let token = jwt(P8, KEY_ID, ISSUER_ID);
const auth = async (method, path, body = null) => {
  try {
    return await api(method, path, body, token);
  } catch (e) {
    if (String(e.message).includes('401')) {
      token = jwt(P8, KEY_ID, ISSUER_ID);
      return await api(method, path, body, token);
    }
    throw e;
  }
};

// Modo --cancel-review: saca del envío formal de Apple la versión que está en
// revisión (Apple solo admite una versión en revisión por app). Se usa para
// sustituir una versión ya enviada por una posterior más completa.
if (CANCEL_REVIEW) {
  console.log(`\n🍎 Cancel Review — ${BUNDLE_ID}`);
  const apps = await auth('GET', `/v1/apps?filter[bundleId]=${encodeURIComponent(BUNDLE_ID)}&limit=1`);
  const app = apps?.data?.[0];
  if (!app) throw new Error(`App con bundleId ${BUNDLE_ID} no encontrada en App Store Connect.`);
  console.log(`  ✅ App: ${app.attributes?.name} (${app.id})`);

  const listVersions = async () =>
    (await auth('GET', `/v1/apps/${app.id}/appStoreVersions?filter[platform]=${PLATFORM}&limit=50`))?.data || [];

  const versions = await listVersions();
  console.log('  📄 Versiones iOS en App Store Connect:');
  for (const v of versions) {
    console.log(`     • ${v.attributes?.versionString} → ${v.attributes?.appStoreState}`);
  }

  const subs = await auth('GET', `/v1/apps/${app.id}/reviewSubmissions?filter[platform]=${PLATFORM}&limit=50`);
  const allSubs = subs?.data || [];
  for (const s of allSubs) {
    console.log(`  📨 reviewSubmission ${s.id} → ${s.attributes?.state}`);
  }
  const inFlight = allSubs.find((s) =>
    ['WAITING_FOR_REVIEW', 'IN_REVIEW', 'READY_FOR_REVIEW'].includes(s.attributes?.state)
  );

  if (!inFlight) {
    console.log('  ℹ️ No hay ningún envío en revisión activo.');
  } else if (DRY_RUN) {
    console.log(`  🧪 Dry-run: se dejaría el envío ${inFlight.id} (${inFlight.attributes?.state}) intacto.`);
  } else {
    console.log(`  🛑 Sacando ${inFlight.id} (${inFlight.attributes?.state}) del envío a revisión...`);

    // 1) PATCH canceled=true (API oficial de App Store Connect v1 para cancelar un envío en WAITING_FOR_REVIEW)
    let canceled = false;
    try {
      await auth('PATCH', `/v1/reviewSubmissions/${inFlight.id}`, {
        data: {
          type: 'reviewSubmissions',
          id: inFlight.id,
          attributes: { canceled: true },
        },
      });
      canceled = true;
      console.log('  ✅ Envío cancelado (canceled=true): la versión vuelve a estado editable.');
    } catch (err) {
      console.warn(`  ⚠️ PATCH canceled=true no aplica aquí: ${err.message}`);
    }

    // 1b) Fallback clásico submitted=false
    if (!canceled) try {
      await auth('PATCH', `/v1/reviewSubmissions/${inFlight.id}`, {
        data: {
          type: 'reviewSubmissions',
          id: inFlight.id,
          attributes: { submitted: false },
        },
      });
      canceled = true;
      console.log('  ✅ Envío cancelado (submitted=false): la versión vuelve a estado editable.');
    } catch (err) {
      console.warn(`  ⚠️ PATCH submitted=false no aplica aquí: ${err.message}`);
    }

    if (canceled) {
      // Ya cancelado: saltar pasos de borrado de ítems
    } else {

    // 2) Desvincular la versión del envío borrando sus ítems
    let items = [];
    try {
      const full = await auth('GET', `/v1/reviewSubmissions/${inFlight.id}?include=items`);
      items = full?.data?.relationships?.items?.data || [];
    } catch (err) {
      console.warn(`  ⚠️ No se pudieron leer los ítems del envío: ${err.message}`);
    }
    for (const item of items) {
      try {
        await auth('DELETE', `/v1/reviewSubmissionItems/${item.id}`);
        console.log(`  ✅ Item de revisión ${item.id} eliminado.`);
      } catch (err) {
        console.warn(`  ⚠️ No se pudo eliminar el item ${item.id}: ${err.message}`);
      }
    }

    // 3) Si sigue sin apartarse, borrar el submission completo
    const stillThere = (subs?.data || []).find(
      (s) =>
        s.id === inFlight.id &&
        ['WAITING_FOR_REVIEW', 'IN_REVIEW', 'READY_FOR_REVIEW'].includes(s.attributes?.state)
    );
    if (stillThere) {
      try {
        await auth('DELETE', `/v1/reviewSubmissions/${inFlight.id}`);
        console.log('  ✅ Envío de revisión eliminado.');
      } catch (err) {
        console.warn(`  ⚠️ No se pudo eliminar el envío ${inFlight.id}: ${err.message}`);
      }
    }
    }
  }

  if (DELETE_VERSION) {
    const target = versions.find((v) => v.attributes?.versionString === DELETE_VERSION);
    if (!target) {
      console.log(`  ℹ️ No existe la versión ${DELETE_VERSION}.`);
    } else if (DRY_RUN) {
      console.log(`  🧪 Dry-run: no se borraría la versión ${DELETE_VERSION} (${target.id}).`);
    } else {
      try {
        await auth('DELETE', `/v1/appStoreVersions/${target.id}`);
        console.log(`  🗑️ Versión ${DELETE_VERSION} eliminada.`);
      } catch (err) {
        console.warn(`  ⚠️ No se pudo eliminar la versión ${DELETE_VERSION}: ${err.message}`);
      }
    }
  }

  if (!DRY_RUN) {
    const after = await listVersions();
    for (const v of after) {
      console.log(`  📄 ${v.attributes?.versionString} → ${v.attributes?.appStoreState}`);
    }
  }
  process.exit(0);
}

console.log(`\n🍎 Submit v${VERSION} (build ${BUILD}) a revisión — ${BUNDLE_ID}`);

// 1. App por bundleId
const apps = await auth('GET', `/v1/apps?filter[bundleId]=${encodeURIComponent(BUNDLE_ID)}&limit=1`);
const app = apps?.data?.[0];
if (!app) throw new Error(`App con bundleId ${BUNDLE_ID} no encontrada en App Store Connect.`);
console.log(`  ✅ App: ${app.attributes?.name} (${app.id})`);

// 2. Versión editable existente o nueva
const versions = await auth('GET', `/v1/apps/${app.id}/appStoreVersions?filter[platform]=${PLATFORM}&limit=50`);

// Modo --auto: Apple solo admite una versión en revisión por app. Si otra
// versión la está ocupando, no se toca nada y se sale en verde (reintentará el cron).
if (AUTO) {
  const EN_REVISION = ['WAITING_FOR_REVIEW', 'IN_REVIEW', 'PENDING_APPLE_RELEASE', 'PENDING_DEVELOPER_RELEASE'];
  const enRevision = (versions?.data || []).filter((v) => EN_REVISION.includes(v.attributes?.appStoreState));
  if (enRevision.length > 0) {
    const ya = enRevision.find((v) => v.attributes?.versionString === VERSION);
    if (ya) {
      console.log(`  ✅ La versión ${VERSION} ya está en revisión/publicación (${ya.attributes?.appStoreState}); nada que hacer.`);
    } else {
      const estados = enRevision.map((v) => `${v.attributes?.versionString} (${v.attributes?.appStoreState})`).join(', ');
      console.log(`  ⏳ Hueco de revisión ocupado: ${estados}. No se envía nada; se reintentará más adelante.`);
    }
    process.exit(0);
  }
  console.log(`  🟢 Hueco de revisión libre: se envía v${VERSION} (build ${BUILD}).`);
}

let version = (versions?.data || []).find((v) => v.attributes?.versionString === VERSION);
if (version) {
  console.log(`  ✅ Versión ${VERSION} ya existe (${version.id}, estado: ${version.attributes?.appStoreState})`);
} else {
  const create = () =>
    auth('POST', '/v1/appStoreVersions', {
      data: {
        type: 'appStoreVersions',
        attributes: { platform: PLATFORM, versionString: VERSION },
        relationships: { app: { data: { type: 'apps', id: app.id } } },
      },
    });
  try {
    version = (await create()).data;
    console.log(`  ✅ Versión ${VERSION} creada (${version.id})`);
  } catch (e) {
    if (!String(e.message).includes('409')) throw e;
    // Solo cabe una versión editable: si la que ocupa el hueco está en modo
    // editable (p. ej. una 18.6 que Apple rechazó o que se sacó de revisión),
    // se ABSORBE renombrándola a la objetivo.
    const EDITABLE = ['PREPARE_FOR_SUBMISSION', 'REJECTED', 'DEVELOPER_REJECTED', 'READY_FOR_SUBMISSION'];
    const stale = (versions?.data || [])
      .filter(
        (v) => v.attributes?.versionString !== VERSION && EDITABLE.includes(v.attributes?.appStoreState)
      )
      .sort((a, b) => {
        const num = (x) => String(x.attributes?.versionString).split('.').map((n) => parseInt(n, 10) || 0);
        const pa = num(a);
        const pb = num(b);
        for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
          const d = (pb[i] || 0) - (pa[i] || 0);
          if (d !== 0) return d;
        }
        return 0;
      })[0];
    if (!stale) {
      throw new Error(
        `${e.message}\nApple solo admite una versión editable/por app: hay otra versión bloqueando el hueco. ` +
          `Sácala con: node scripts/submit-testflight.mjs --cancel-review [--delete-version <x.y>]`
      );
    }
    if (stale.attributes?.appStoreState !== 'PREPARE_FOR_SUBMISSION') {
      // Renombrar una versión rechazada (o lista para enviar) sobrevive: se pierde
      // el rechazo, gana la versión nueva, que es justo lo que se busca aquí.
      console.log(`  ♻️ Versión ${stale.attributes?.versionString} (${stale.attributes?.appStoreState}) reutilizada como ${VERSION}.`);
    }
    const patched = await auth('PATCH', `/v1/appStoreVersions/${stale.id}`, {
      data: { type: 'appStoreVersions', id: stale.id, attributes: { versionString: VERSION } },
    });
    version = patched.data;
    console.log(`  ♻️ Versión ${stale.attributes?.versionString} absorbida → ${VERSION} (${version.id})`);
  }
}

// 2.5 Sincronizar nombre visible en App Store Connect (appInfoLocalizations) desde docs/store-listing/textos.json
try {
  const storeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const textosPath = path.join(storeRoot, 'docs/store-listing/textos.json');
  if (fs.existsSync(textosPath)) {
    const storeTextos = JSON.parse(fs.readFileSync(textosPath, 'utf8'));
    const infos = (await auth('GET', `/v1/apps/${app.id}/appInfos?limit=10`))?.data || [];
    const editableInfo = infos.find((i) => ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED'].includes(i.attributes?.appStoreState));
    if (editableInfo) {
      const infoLocs = (await auth('GET', `/v1/appInfos/${editableInfo.id}/appInfoLocalizations?limit=50`))?.data || [];
      for (const loc of ['es-ES', 'en-US']) {
        const wantedName = storeTextos.apple?.[loc]?.name;
        if (!wantedName) continue;
        const infoLoc = infoLocs.find((l) => l.attributes?.locale === loc);
        if (infoLoc && infoLoc.attributes?.name !== wantedName) {
          try {
            await auth('PATCH', `/v1/appInfoLocalizations/${infoLoc.id}`, {
              data: { type: 'appInfoLocalizations', id: infoLoc.id, attributes: { name: wantedName } },
            });
            console.log(`  ✅ Nombre App Store (${loc}): "${infoLoc.attributes?.name}" → "${wantedName}"`);
          } catch (nameErr) {
            console.log(`  ⚠️ No se pudo actualizar nombre App Store (${loc}) a "${wantedName}": ${nameErr.message}`);
          }
        }
      }
    }
  }
} catch (syncNameErr) {
  console.log(`  ⚠️ Sincronización de nombre App Store omitida: ${syncNameErr.message}`);
}

// 3. Esperar build procesado (hasta ~40 min)
// NOTA: /v1/apps/{id}/builds no admite filter ni sort → se filtra en cliente.
// Un mismo número de build puede existir en varios trenes (18.9/297 y 18.10/297):
// hay que exigir que el tren (preReleaseVersion) sea la versión que se envía.
console.log(`  ⏳ Esperando build ${BUILD} de la versión ${VERSION} procesado en TestFlight...`);
let build = null;
const deadline = Date.now() + 40 * 60 * 1000;
for (;;) {
  const builds = await auth('GET', `/v1/builds?filter[app]=${app.id}&include=preReleaseVersion&limit=200`);
  const trenes = new Map(
    (builds?.included || [])
      .filter((x) => x.type === 'preReleaseVersions')
      .map((x) => [x.id, String(x.attributes?.version || '')])
  );
  const mismoNumero = (builds?.data || []).filter((b) => String(b.attributes?.version) === String(BUILD));
  const candidates = mismoNumero.filter((b) => trenes.get(b.relationships?.preReleaseVersion?.data?.id) === String(VERSION));
  candidates.sort((a, b) => new Date(b.attributes?.uploadedDate) - new Date(a.attributes?.uploadedDate));
  build = candidates[0] || null;
  const state = build?.attributes?.processingState;
  if (build && (state === 'VALID' || state === 'INVALID')) break;
  if (Date.now() > deadline) {
    const vistos = mismoNumero.map((b) => trenes.get(b.relationships?.preReleaseVersion?.data?.id) || '?').join(', ');
    throw new Error(`Build ${BUILD} de la versión ${VERSION} no apareció/validó en 40 min (último estado: ${state || 'ausente'}; trenes con ese número: ${vistos || 'ninguno'}).`);
  }
  console.log(`     … estado: ${state || 'aún no subido'} (reintento en 60s)`);
  await sleep(60000);
}
if (build.attributes.processingState === 'INVALID') throw new Error(`Build ${BUILD} marcado INVALID por Apple; revisa Xcode/ resoluciones.`);
console.log(`  ✅ Build ${BUILD} VALID (${build.id})`);

// 4. Asociar build + whatsNew en cada locale
await auth('PATCH', `/v1/appStoreVersions/${version.id}/relationships/build`, { data: { type: 'builds', id: build.id } });
console.log('  ✅ Build asociado a la versión');
const locales = await auth('GET', `/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations?limit=50`);
for (const loc of locales?.data || []) {
  await auth('PATCH', `/v1/appStoreVersionLocalizations/${loc.id}`, {
    data: { type: 'appStoreVersionLocalizations', id: loc.id, attributes: { whatsNew: WHATS_NEW } },
  });
  console.log(`  ✅ Novedades en locale ${loc.attributes?.locale}`);
}

// 5. Enviar a revisión usando la API moderna de Apple (Review Submissions API).
// Apple retiró el endpoint 'POST /v1/appStoreVersionSubmissions'. La forma oficial
// actual consiste en: crear/reutilizar una reviewSubmission -> añadir reviewSubmissionItem -> parchear submitted: true.
console.log('  🚀 Preparando envío a revisión en App Store Connect...');

let reviewSubmission = null;
try {
  // Buscar si ya existe una reviewSubmission activa para la app y plataforma
  const existingSubs = await auth('GET', `/v1/apps/${app.id}/reviewSubmissions?filter[platform]=${PLATFORM}&limit=10`);
  const subs = existingSubs?.data || [];

  const inFlight = subs.find((s) => ['WAITING_FOR_REVIEW', 'IN_REVIEW'].includes(s.attributes?.state));
  if (inFlight) {
    console.log(`  ℹ️ Ya existe una entrega en revisión en Apple (id: ${inFlight.id}, estado: ${inFlight.attributes?.state}).`);
    reviewSubmission = inFlight;
  } else {
    // Buscar si hay una en borrador (READY_FOR_REVIEW)
    reviewSubmission = subs.find((s) => s.attributes?.state === 'READY_FOR_REVIEW');
    if (!reviewSubmission) {
      const created = await auth('POST', '/v1/reviewSubmissions', {
        data: {
          type: 'reviewSubmissions',
          attributes: { platform: PLATFORM },
          relationships: { app: { data: { type: 'apps', id: app.id } } },
        },
      });
      reviewSubmission = created.data;
      console.log(`  ✅ Creada reviewSubmission (${reviewSubmission.id})`);
    } else {
      console.log(`  ♻️ Reutilizando reviewSubmission en borrador (${reviewSubmission.id})`);
    }

    // Asociar la appStoreVersion a la reviewSubmission
    try {
      await auth('POST', '/v1/reviewSubmissionItems', {
        data: {
          type: 'reviewSubmissionItems',
          relationships: {
            reviewSubmission: { data: { type: 'reviewSubmissions', id: reviewSubmission.id } },
            appStoreVersion: { data: { type: 'appStoreVersions', id: version.id } },
          },
        },
      });
      console.log(`  ✅ Versión ${VERSION} vinculada a la reviewSubmission`);
    } catch (itemErr) {
      const msg = String(itemErr.message);
      if (msg.includes('already') || msg.includes('DUPLICATE')) {
        console.log(`  ℹ️ La versión ya estaba vinculada a la reviewSubmission`);
      } else {
        // Un 409 aquí suele ser que la versión sigue en una entrega anterior
        // (p. ej. rechazada). No se debe continuar como si se hubiera vinculado.
        throw itemErr;
      }
    }

    // Enviar a revisión: submitted = true
    const submitted = await auth('PATCH', `/v1/reviewSubmissions/${reviewSubmission.id}`, {
      data: {
        type: 'reviewSubmissions',
        id: reviewSubmission.id,
        attributes: { submitted: true },
      },
    });
    reviewSubmission = submitted.data;
    console.log(`  🎉 ¡Versión enviada a revisión formal de Apple! (submission: ${reviewSubmission.id}, estado: ${reviewSubmission.attributes?.state})`);
  }
} catch (submitErr) {
  console.warn(`  ⚠️ Aviso al enviar automáticamente a revisión: ${submitErr.message}`);
  console.log(`  ℹ️ El build ${BUILD} ya está subido, validado y asociado a la versión ${VERSION} en App Store Connect.`);
  console.log(`  👉 Puedes pulsar "Enviar a revisión" en https://appstoreconnect.apple.com/apps/${app.id}/appstore/ios/version/deliverable`);
}

console.log('\n🎉 Proceso completado. App Store Connect tiene el build listo y asociado.');
