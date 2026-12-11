# Release de apps a PRO — estado y siguientes pasos

_Actualizado: 12 dic 2026._

## iOS 18.10 (12 dic 2026) — binario inválido reparado y reenviado ✅

- **Síntoma:** App Store Connect marcaba la versión **18.10** como `INVALID_BINARY` y la entrega `d0f9587d-1ca0-4e04-be05-500d8bc6c216` como `UNRESOLVED_ISSUES`.
- **Causa:** la versión 18.10 tenía asociado el build **297 del tren 18.9** (subido el 10 dic), no el build 297 del tren **18.10** (subido el 11 dic). Hay dos builds con el mismo número 297; Apple veía un binario que no correspondía a la versión.
- **Arreglo:** build correcto reasociado (`e79bc36f-733c-4f1d-a025-0e3ad8f69b85`), ítem rechazado marcado como resuelto (`resolved: true`) y entrega reenviada. Estado actual: **WAITING_FOR_REVIEW** (versión 18.10, build 297).
- **Herramienta:** `scripts/submit-testflight.mjs` ahora filtra el build por número **y** tren de versión, y ya no interpreta un 409 de Apple como «ya vinculado».
- **Cuenta demo:** `prueba@prueba.com` inicia sesión correctamente contra Supabase (probado).

## Punto de partida

- **Build con todos los cambios:** app **18.8.0 / Build 293**, commit `3cf3e62`.
- **Web empaquetada:** 18.9.0 (incluye Farmacia Q19).
- **Web PRO:** ya publicada en 18.9.0.
- **iOS:** ✅ 18.8 / Build 293 enviada a revisión de Apple (ver abajo).
- **Android:** ✅ build 293 subida a `production`; pendiente de revisión/publicación de Google.

## Android — subida a production completada ✅

- Workflow: `deploy-android.yml` con `track=production`.
- Run: https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/runs/48269255519
- Resultado: `npm test` ✅ → AAB firmado 293 ✅ → subida a Play Console `production` ✅ (`Finished uploading to the Play Store`).
- **Ahora:** la release está pendiente de revisión de Google. La ficha pública seguirá mostrando “Última actualización 13 oct 2026” hasta que Google la publique.
- **Verificación:** Play Console → Producción → estado de la release.
- **Si hay que relanzar por permisos (403):** dar a la service account el permiso “Publicar en producción” en Play Console → Configuración → Acceso a la API, y volver a lanzar el workflow.

## iOS — ✅ 18.8 / Build 293 enviada a revisión de Apple

**Estado final (9 dic 2026, 10:57 CET):** la 18.6 se retiró de revisión a mano (quedó `DEVELOPER_REJECTED`) y el script la absorbió renombrándola a **18.8**, asociando el **build 293** y enviándola a revisión:

- Run: [48275995406](https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/runs/48275995406)
- `reviewSubmission` `8ca77764-eae3-4796-a6ff-9215ff87d350` → **WAITING_FOR_REVIEW**
- Versión en ASC: **18.8** (id `8b8c02af-7a8c-4aa9-913b-2432b1d5ab19`), build 293 VALID asociado, novedades en es-ES.
- La herramienta `submit-ios-auto.yml` quedó solo con `workflow_dispatch` (sin cron) tras el envío: si Apple rechaza la versión, hay que revisar el motivo antes de reenviar, no reenviar a ciegas.

### Cómo se hizo (para la próxima)

1. App Store Connect → GenYoga → versión **18.6** → **Remove from Review** (a mano; la API no lo permite).
2. `gh workflow run submit-ios-auto --ref main -f version=18.8 -f build=293 -f whats-new="…"`
   → el script detecta que el hueco está libre, absorbe la versión editable resultante, le asocia el build 293 y la envía a revisión.

### Por qué no se pudo quitar la 18.6 por API

Apple solo admite **una versión en revisión por app**. Lo comprobado el 9 dic (sin éxito) para sacarla por API:

| Intento | Resultado |
|---|---|
| `PATCH /v1/reviewSubmissions/{id}` `submitted=false` | `409 submitted must be set to true… Resource is not in submittable state` |
| `DELETE /v1/reviewSubmissionItems/{id}` | `409 STATE_ERROR: Item was already submitted` |
| `DELETE /v1/reviewSubmissions/{id}` | `403 reviewSubmissions does not allow DELETE (solo UPDATE)` |
| `DELETE /v1/appStoreVersions/{id}` (18.6) | `409 No se puede borrar una versión con builds subidos` |

**Conclusión:** sacarla solo se puede hacer a mano en App Store Connect.

### Verificación

- iOS: App Store Connect → versión 18.8 → **Waiting for Review**. Runs: [submit-ios-auto](https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/workflows/submit-ios-auto.yml)
- Ficha pública iOS: https://apps.apple.com/es/app/genyoga/id6776960722
- Estado público iOS por API: https://itunes.apple.com/lookup?bundleId=com.genyoga.app&country=es
- Ficha pública Android: https://play.google.com/store/apps/details?id=gen.yoga.app&hl=es

## Enlaces útiles

- App Store Connect: https://appstoreconnect.apple.com/apps/6776960722/appstore/ios/version/deliverable
- Play Console: https://play.google.com/console
- Actions del repo: https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions
- Run iOS 293 (TestFlight): https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/runs/48166581879
- Run Android 293 (production): https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/runs/48269255519
- Intento fallido de submit iOS 293: https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/runs/48168049394
- Pruebas de “cancel review” rechazadas por Apple:
  [48272977091](https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/runs/48272977091) ·
  [48273331369](https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/runs/48273331369) ·
  [48273547274](https://github.com/GEN-YOGA-STUDIO/GEN-YOGA/actions/runs/48273547274)

## Nota de versiones

En tienda la build se registra como **18.8.0**, aunque el contenido web que lleva dentro sea 18.9.0. Es el criterio habitual de wrapper nativo vs. web.
