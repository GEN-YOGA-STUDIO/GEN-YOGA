# Fallos pendientes para la IA (autogenerado)

Generado: 2026-12-03T10:31:36.788Z. Lo regenera cada `check:nightly` / `check:cert`.

## 🔴 1 fallo(s) pendientes (0 alta severidad)

Orden: alta severidad primero. Reglas: cambios mínimos; si tocas .html/.js/.css replica en `ultima version/` (+ `app */www`); no toques el espejo de cert; no escribas secretos; verifica cada fix antes de darlo por cerrado.

### CERT-01 [medium] [certificacion] contenido · excepción del escenario

- Detalle: locator.click: Timeout 8000ms exceeded.
- Dónde: https://gen-yoga-studio.github.io/GEN-YOGA-CERT/clases.html
- Mirar: `clases.html`, `tarifas.html`, `maestros.html`, `index.html`, `public-calendar.js`
- Repro:
  1. Abrir la página indicada en móvil 390px
  2. Reproducir el paso indicado con la consola abierta
- Captura: `img\contenido-1796293388192.png` (artefacto CI)
- Pista: Reproducir con los pasos; la captura está en `nightly-reports/img/` del artefacto. Cambios mínimos y verificar.
- Verificar: `npm run check:cert` (acepta PROD_BASE_URL local para iterar)
