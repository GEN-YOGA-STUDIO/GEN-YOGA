# Release de apps a PRO — estado y siguientes pasos

_Actualizado: 9 dic 2026._

## Punto de partida

- **Build con todos los cambios:** app **18.8.0 / Build 293**, commit `3cf3e62`.
- **Web empaquetada:** 18.9.0 (incluye Farmacia Q19).
- **Web PRO:** ya publicada en 18.9.0.
- **iOS:** build 293 subida a TestFlight. La versión **18.6 / Build 291** es la que estaba en revisión de Apple; la 18.8 / 293 no llegó a enviarse.
- **Android:** build 293 subida a `production` el 9 dic; pendiente de revisión/publicación de Google.

## Android — subida a production completada ✅

- Workflow: `deploy-android.yml` con `track=production`.
- Run: https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/runs/48269255519
- Resultado: `npm test` ✅ → AAB firmado 293 ✅ → subida a Play Console `production` ✅ (`Finished uploading to the Play Store`).
- **Ahora:** la release está pendiente de revisión de Google. La ficha pública seguirá mostrando “Última actualización 13 oct 2026” hasta que Google la publique.
- **Verificación:** Play Console → Producción → estado de la release.
- **Si hay que relanzar por permisos (403):** dar a la service account el permiso **“Publicar en producción”** en Play Console → Configuración → Acceso a la API, y volver a lanzar el workflow.

## iOS — la versión anterior no se puede sacar de revisión por API

Apple solo admite **una versión en revisión por app**, y la 18.6 / 291 sigue en `WAITING_FOR_REVIEW`. Lo comprobado el 9 dic (sin éxito) para sacarla por API:

| Intento | Resultado |
|---|---|
| `PATCH /v1/reviewSubmissions/{id}` `submitted=false` | `409 submitted must be set to true… Resource is not in submittable state` |
| `DELETE /v1/reviewSubmissionItems/{id}` | `409 STATE_ERROR: Item was already submitted` |
| `DELETE /v1/reviewSubmissions/{id}` | `403 reviewSubmissions does not allow DELETE (solo UPDATE)` |
| `DELETE /v1/appStoreVersions/{id}` (18.6) | `409 No se puede borrar una versión con builds subidos` |

**Conclusión:** sacarla solo se puede hacer a mano en App Store Connect.

### ✅ Lo que queda montado: envío automático

`submit-ios-auto.yml` (cada 20 min) ejecuta `submit-testflight.mjs --auto`, que:

- si el hueco está ocupado → no toca nada y sale en verde;
- si está libre → crea la versión **18.8**, asocia el **build 293**, pone las novedades y lo envía a revisión.

Es idempotente: si la 18.8 ya está en revisión/publicación, no repite el envío.

### Qué hacer (2 opciones)

**A — quitar la 18.6 a mano (recomendada si se quiere todo junto ya):**
1. App Store Connect → GenYoga → versión **18.6** → **Remove from Review**.
2. No hay que hacer nada más: en ≤20 min el cron envía la 18.8 / 293 solo.
3. O forzarlo al momento: `gh workflow run submit-ios-auto --ref main -f version=18.8 -f build=293 -f whats-new="…"`

**B — dejarlo estar:** cuando Apple apruebe o rechace la 18.6, el cron envía la 18.8 / 293 solo.

### Si no quieres esperar a Apple

También se puede **mover el build 293 a la versión 18.6 que ya está en revisión**, para que todo lo nuevo entre al catálogo sin cambiar el número de versión. Está disponible bajo petición (no es lo pedido, así que no se ha hecho).

### Verificación iOS

- App Store Connect → versión 18.8 → estado **Waiting for Review**.
- Runs: [submit-ios-auto](https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/workflows/submit-ios-auto.yml)
- Ficha pública iOS: https://apps.apple.com/es/app/genyoga/id6776960722
- Estado público por API: https://itunes.apple.com/lookup?bundleId=com.genyoga.app&country=es

## Enlaces útiles

- App Store Connect: https://appstoreconnect.apple.com/apps/6776960722/appstore/ios/version/deliverable
- Ficha pública iOS: https://apps.apple.com/es/app/genyoga/id6776960722
- Ficha pública Android: https://play.google.com/store/apps/details?id=gen.yoga.app&hl=es
- Play Console: https://play.google.com/console
- Actions del repo: https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions
- Run iOS 293 (TestFlight): https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/runs/48166581879
- Run Android 293 (internal): https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/runs/48166590142
- Intento fallido de submit iOS 293: https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/runs/48168049394
- Pruebas de "cancel review" rechazadas por Apple:
  [48272977091](https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/runs/48272977091) ·
  [48273331369](https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/runs/48273331369) ·
  [48273547274](https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/runs/48273547274)

## Nota de versiones

En tienda la build se registra como **18.8.0**, aunque el contenido web que lleva dentro sea 18.9.0. Es el criterio habitual de wrapper nativo vs. web.
