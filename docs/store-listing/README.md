# Ficha de tienda (App Store + Google Play) · GEN Yoga

Textos y capturas de la ficha pública, versionados en el repo y subidos con `scripts/update-store-listing.mjs`.

## Contenido

- `textos.json` — descripción, keywords/novedades (Apple) y título/descripción corta/completa (Play), en es-ES y en-US.
- `capturas/` — marcos con titular generados desde las pantallas reales de la app:
  - `ios-67/` (1290×2796), `ios-65/` (1242×2688), `ipad-129/` (2048×2732), `android/` (1080×2400), cada uno en `es/` y `en/`.
  - `feature-graphic.png` (1024×500) para Google Play.
- Pantallas: 01 Inicio (1ª clase gratis) · 02 Clases (horario semanal) · 03 Tarifas y bonos · 04 Consultas · 05 Clases Online.

## Regenerar capturas

```bash
node scripts/capturar-pantallas-tienda.mjs        # pantallas reales → scratch/store-raw/
node scripts/generar-capturas-tienda.mjs          # marcos con titular → docs/store-listing/capturas/
```

## Subir la ficha

```bash
# Google Play (requiere PLAY_SERVICE_ACCOUNT_JSON):
node scripts/update-store-listing.mjs play --dry-run   # primero en seco
node scripts/update-store-listing.mjs play             # edit → listings + imágenes → commit (pasa a revisión)

# Apple (requiere APP_STORE_CONNECT_PRIVATE_KEY/_P8 + KEY_ID + ISSUER_ID):
node scripts/update-store-listing.mjs apple --version 18.12 --dry-run
node scripts/update-store-listing.mjs apple --version 18.12   # prepara versión/textos/capturas, NO envía
```

En CI: workflow **"Actualizar ficha de tienda"** (`store-listing.yml`, dispatch con `target` y `apply`).

## Estado a 16 dic 2026

- **Apple:** la versión **18.11 (build 298)** está `WAITING_FOR_REVIEW` (enviada el 16 dic) con la ficha antigua. La ficha nueva va en la **18.12 (build 299, ya VALID en ASC)**: al quedar libre el hueco de revisión —cuando Apple apruebe/rechace la 18.11—, ejecutar `submit-testflight.mjs --version 18.12 --build 299` (o el workflow «Submit iOS to Review (auto)») para asociar el build y enviar a revisión.
- **Google Play:** ficha en vivo de la 18.8; la actualización de textos/capturas se sube con un edit de listing independiente del binario (las releases 18.11/18.12 ya se subieron a producción vía `deploy-android.yml`).
