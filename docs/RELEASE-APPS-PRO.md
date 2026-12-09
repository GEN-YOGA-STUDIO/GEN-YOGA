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

## iOS — preparado, bloqueado por la 18.6

Apple solo permite una versión en revisión a la vez. La 18.6 / 291 está en `WAITING_FOR_REVIEW`, así que la 18.8 / 293 no puede crear su versión en App Store Connect.

### Opción A — enviar ya la 18.8 (recomendada si se quiere todo junto)

La 18.8 incluye todos los cambios de la 18.6, por lo que no se pierde nada.

1. App Store Connect → GenYoga → versión **18.6** → **Remove from Review**.
2. Lanzar el envío de la 18.8:

   ```powershell
   gh workflow run submit-ios --ref main -f version=18.8 -f build=293 -f whats-new="Pantalla propia de Farmacia Q19, Tarifas y bonos con Bono Ilimitado y mejoras en la gestion de bonos agotados."
   ```

3. Seguir el workflow:

   ```powershell
   gh run list --workflow=submit-ios.yml --limit 3
   gh run watch <RUN_ID>
   ```

### Opción B — esperar a que Apple apruebe la 18.6

Cuando la 18.6 salga de revisión, ejecutar exactamente el mismo comando del punto 2.

### Verificación iOS

- App Store Connect → versión 18.8 → estado **Waiting for Review**.
- Ficha pública: https://apps.apple.com/es/app/genyoga/id6776960722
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

## Nota de versiones

En tienda la build se registra como **18.8.0**, aunque el contenido web que lleva dentro sea 18.9.0. Es el criterio habitual de wrapper nativo vs. web.
