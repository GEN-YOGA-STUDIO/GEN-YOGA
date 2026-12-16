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

- **Apple:** la versión **18.11 (build 298)** está `WAITING_FOR_REVIEW` (enviada el 16 dic) con la ficha antigua. Apple **no permite crear la versión 18.12** mientras tanto (409 `ENTITY_ERROR.RELATIONSHIP.INVALID`). En cuanto la 18.11 salga de revisión, ejecutar en orden:
  1. `node scripts/update-store-listing.mjs apple --version 18.12` (crea versión, textos ES/EN y sube los 3 sets × 2 idiomas).
  2. `node scripts/submit-testflight.mjs --version 18.12 --build 299 --whats-new "…"` (o el workflow «Submit iOS to Review (auto)») para asociar el build 299 (ya VALID) y enviar a revisión.
- **Google Play:** ✅ ficha nueva aplicada el 16 dic (listings es-ES/en-US, 5 capturas por idioma y feature graphic) y **binario 18.12 (299) promovido de internal a producción** en el mismo edit. Todo queda en revisión de Google; la ficha pública cambiará al aprobarse (la producción tenía la 18.8/293).
