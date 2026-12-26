# Registro de cambios · GEN Yoga

Desde el **30 sep 2026**, todo cambio que se ejecute en la web queda registrado aquí: versión, fecha y tipo de cambio. El detalle commit a commit de la historia anterior (v1 → v17.1) está en [`docs/HISTORIAL_VERSIONES.html`](docs/HISTORIAL_VERSIONES.html), generado desde `git log --all`.

**Tipos de cambio:**

| Tipo | Qué es | Versión | Validación | Deploy |
|---|---|---|---|---|
| **Desarrollo** (cambio mayor) | funcionalidad nueva, rediseño, decisión de producto | minor+1 → `17.1.0` ⇒ `17.2.0` | `npm test` completo (22 checks) | cert (auto) → pro con `npm run publicar` + apps |
| **Incidencia** (cambio menor) | bug, error en producción, arreglo puntual | patch+1 → `17.1.0` ⇒ `17.1.1` | `release` + `regression` + `web` + `twins` + `sync` + `deploy` + `cambios` | cert (auto) → pro con `npm run publicar`, solo web |

Un único comando lo ejecuta todo (bump → `sync_apps.py` → validación → entrada aquí → control económico → commit → historial → tag anotado → **informe** → push → apps):

```bash
npm run cambio -- desarrollo "descripción del cambio" --scope perfil --importe 100
npm run cambio -- incidencia "descripción del arreglo" --scope consultas
```

- **`npm run check:cambios`** (incluido en `npm test`) bloquea si a la versión vigente le falta su entrada aquí, su tag o su **informe** en `docs/informes/`.
- **`npm run contabilidad`** muestra el estado del control económico (documento privado, fuera del repo).
- **`npm run publicar`** es el único paso que lleva una versión a producción: valida el registro y lanza el workflow de Pages. Hasta entonces, el push solo publica en cert.

---

<!-- entradas-nuevas: las inserciones nuevas van justo debajo de esta línea (lo hace scripts/registrar-cambio.mjs) -->

## v19.2.2 — 26 dic 2026 · Incidencia

- **Descripción:** Permitir Cloudflare Web Analytics en la CSP de las 15 páginas para eliminar errores de consola en producción (ámbito: seguridad)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v19.2.2`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v19.2.2.md`

### Sin cambio de versión web (herramientas de QA)

- Incorporado sistema propio de **Auditoría Web 360° continua** (`scripts/audit-360.mjs`, `scripts/audit-360-report.mjs`, `scripts/audit-360-ai.mjs`, `.github/workflows/audit-360.yml` y `axe-core` en `devDependencies`) cubriendo 6 pilares (Core Web Vitals + PSI opcional, WCAG 2.2 con `axe-core`, SEO/AEO, UX/CRO, Visual/Marca/Confianza y Seguridad Web), capturas anotadas `#1, #2…`, Issue Lifecycle Ledger e informe HTML interactivo autocontenido (`nightly-reports/auditoria-web-latest.html`).
- Integrado en el bucle nocturno (`check-nightly-production.mjs`, `nightly-intelligence.mjs`, `nightly-step-summary.mjs`, `analizar-informe-diario.mjs`, `plan-issue.mjs`) y documentado en `docs/NIGHTLY_LOOP.md`. Sin cambios en archivos web desplegables ni en la versión `19.2.2`.

## v19.2.1 — 25 dic 2026 · Incidencia

- **Descripción:** Ajustes visuales tras auditoría QA en vivo (retratos Silvia y Ángel, logo centrado, rejilla sin huérfana, 7 días sin recorte, paleta cálida y calendario web) (ámbito: ui)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v19.2.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v19.2.1.md`

## v19.2.0 — 25 dic 2026 · Desarrollo

- **Descripción:** Unificación tipográfica a Montserrat (3 niveles), limpieza de textos y rediseño UX de app según review (ámbito: ui)
- **Validación:** npm test
- **Tag:** `v19.2`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v19.2.0.md`

## v19.1.0 — 24 dic 2026 · Desarrollo

- **Descripción:** Permitir a administradores cancelar y gestionar la autorrenovacion Stripe de bonos y blindar webhook ante facturas impagadas (ámbito: bonos)
- **Validación:** npm test
- **Tag:** `v19.1`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v19.1.0.md`

## v19.0.0 — 24 dic 2026 · Desarrollo

- **Descripción:** Parche integral de ciberseguridad v19: blindaje Supabase RLS/RPC/Storage, Edge Functions, CSP, XSS, apps moviles y CI/CD (ámbito: seguridad)
- **Validación:** npm test
- **Tag:** `v19.0`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v19.0.0.md`

## v18.32.0 — 23 dic 2026 · Desarrollo

- **Descripción:** aviso de bono agotado al reservar y desactivacion automatica de la renovacion anterior al comprar un bono nuevo (sin doble cobro) (ámbito: bonos)
- **Validación:** npm test
- **Tag:** `v18.32`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.32.0.md`

## v18.31.0 — 23 dic 2026 · Desarrollo

- **Descripción:** aviso al comprar un bono teniendo ya otro activo: bonos vigentes, fecha de renovación y clases disponibles, sin bloquear la compra (ámbito: bonos)
- **Validación:** npm test
- **Tag:** `v18.31`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.31.0.md`

## v18.30.1 — 21 dic 2026 · Incidencia

- **Descripción:** Autorrenovación Stripe (Dahlia invoice.status + sync en vivo al día 30) y cancelación de suscripción desde perfil (ámbito: bonos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.30.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.30.1.md`

## v18.30.0 — 19 dic 2026 · Desarrollo

- **Descripción:** Dashboard (ocupación de pago Yoga, tasa repite y abandono Bienvenida vs Global), notificaciones inteligentes de retorno, sistema RGPD digital y papel, navegación multi-semana en Clases, calendario y reserva de huecos en Consultas, sesiones Isabel como Consulta Nutrición y reproductor de vídeo vertical/horizontal sin barra duplicada (ámbito: app-dashboard)
- **Validación:** npm test
- **Tag:** `v18.30`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.30.0.md`

## v18.29.0 — 16 dic 2026 · Desarrollo

- **Descripción:** Biblioteca de Clases Online estilo Down Dog/Alo/Glo (constructor de practica, filtros, colecciones, favoritas y progreso), pestana Online con Bono Digital en Tarifas y modalidad presencial/online en Consultas (ámbito: clases)
- **Validación:** npm test
- **Tag:** `v18.29`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.29.0.md`

### 16 dic 2026 · Datos (sin cambio de versión web)

- **Regularización de bonos recurrentes (mismo patrón que Eulalia)**: Eva María Martínez García (renovación de diciembre cobrada, pero su perfil mostraba bono inactivo y 0 clases restantes reales — le queda 1 de 8 en diciembre tras realinear su periodo a su ciclo de suscripción 01 06:46 → 01 06:46), Lisa Mullineux (suscripción mensual activa sin periodo de diciembre: creado desde la suscripción, 8/8 disponibles; además tiene su Bono Inicial agotado 4/4) y Helena Sánchez González (su renovación del 02 dic falló: suscripción `past_due` con 8 reintentos hasta el 15 dic; **no** se le ha creado periodo de diciembre porque no hay pago — conserva su pack de 4 con 2 clases). Causa raíz: `limpiar_meses_caducados` solo sincronizaba el perfil desde periodos ilimitados (18 perfiles con periodo vigente y flag en falso) y `stripe_sync_subscription` no creaba el periodo de renovación si no llegaba `invoice.paid` (las suscripciones migradas en lote el 03 nov solo registran `customer.subscription.updated`). Arreglo en la migración `202612161830_sincronizar_perfil_bono_mensual.sql` (aplicada en producción): purga/sincronización desde la unión de periodos vigentes, creación de periodo también por `subscription.updated` con derecho (un impago nunca crea periodo) y flags del perfil recalculados desde los periodos. Verificado tras aplicar: 0 perfiles desincronizados. **Acción para el estudio:** contactar con Helena para que actualice el método de pago en Stripe; si paga, el periodo de diciembre se crea solo.

## v18.28.2 — 16 dic 2026 · Incidencia

- **Descripción:** Automatismos: la puerta de producción espera hasta 35 min a cert (antes 5, fallaba con cert en curso) y jerarquía de títulos a11y corregida en tarifas (M01/M04) (ámbito: ci)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.28.2`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.28.2.md`

## v18.28.1 — 16 dic 2026 · Incidencia

- **Descripción:** Revisión general: suscripción tolerante a ids obsoletos y sin contar canceladas, checkout del Bono Inicial valida su suscripción y el análisis económico usa días de Madrid (ámbito: dashboard)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.28.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.28.1.md`

## v18.28.0 — 16 dic 2026 · Desarrollo

- **Descripción:** Gestión de bonos: mostrar las clases restantes reales de cada bono de 30 días (Eulalia: 3/4 tras consumir la clase del 15 dic) (ámbito: bonos)
- **Validación:** npm test
- **Tag:** `v18.28`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.28.0.md`

## v18.27.0 — 16 dic 2026 · Desarrollo

- **Descripción:** Apps 18.12 (build 299) con el reproductor de Clases Online corregido y la gestión de la suscripción desde el perfil (ámbito: apps)
- **Validación:** npm test
- **Tag:** `v18.27`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.27.0.md`

## v18.26.0 — 16 dic 2026 · Desarrollo

- **Descripción:** Suscripción: el botón de cancelar solo aparece si hay una suscripción real, cancelar consulta Stripe antes y cert no marca cancelada una suscripción inexistente (ámbito: perfil)
- **Validación:** npm test
- **Tag:** `v18.26`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.26.0.md`

## v18.25.0 — 16 dic 2026 · Desarrollo

- **Descripción:** Ajustes de Perfil: gestionar la suscripción recurrente (cancelar, reactivar o comprobar en Stripe) junto a la Zona de Peligro (ámbito: perfil)
- **Validación:** npm test
- **Tag:** `v18.25`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.25.0.md`

## v18.24.0 — 16 dic 2026 · Desarrollo

- **Descripción:** Clases Online: reproductor más usable (avance/retroceso 10 s, controles táctiles en pantalla completa, área segura y pantalla encendida durante la reproducción) (ámbito: clases-online)
- **Validación:** npm test
- **Tag:** `v18.24`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.24.0.md`

## v18.23.0 — 16 dic 2026 · Desarrollo

- **Descripción:** Perfil: cancelar o reactivar la renovación de los bonos recurrentes desde el perfil, con consulta real a Stripe y simulación en cert (ámbito: perfil)
- **Validación:** npm test
- **Tag:** `v18.23`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.23.0.md`

## v18.22.0 — 16 dic 2026 · Desarrollo

- **Descripción:** Clases Online estable (fin del bucle de renders y reproductor con respaldo de gesto), Dashboard con selector de periodo amigable, métricas reales separadas por profesor y nueva pestaña de Análisis Económico, y apps nativas 18.11 (build 298) (ámbito: dashboard)
- **Validación:** npm test
- **Tag:** `v18.22`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.22.0.md`

## v18.21.0 — 16 dic 2026 · Desarrollo

- **Descripción:** Reorganizar la barra de administración: Sesiones fusiona Crear Sesiones e Inscribir Alumnos y Farmacia Q19 pasa dentro de Configuración (ámbito: perfil)
- **Validación:** npm test
- **Tag:** `v18.21`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.21.0.md`

## v18.20.1 — 16 dic 2026 · Incidencia

- **Descripción:** La renovación cobrada en Stripe entrega el bono del nuevo ciclo también en el Ilimitado y sin duplicar periodos (ámbito: bonos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.20.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.20.1.md`

## v18.20.0 — 16 dic 2026 · Desarrollo

- **Descripción:** Cancelar o reactivar la renovación automática de Stripe desde el perfil y crear el periodo solo con el pago confirmado (ámbito: perfil)
- **Validación:** npm test
- **Tag:** `v18.20`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.20.0.md`

## v18.19.2 — 12 dic 2026 · Incidencia

- **Descripción:** Interacciones: arreglar gráfico al cambiar de modo — el toggle ahora recarga datos (antes re-renderizaba caché del rango anterior) y el modo Completa fija su inicio en el 12 dic (activación del tracking) en vez de 'hoy' dinámico, que mañana habría borrado los datos de hoy; modo por defecto ahora Comparable para que la gráfica sea buena nada más entrar (ámbito: dashboard)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.19.2`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.19.2.md`

## v18.19.1 — 12 dic 2026 · Incidencia

- **Descripción:** Interacciones: afinar tracking engagement — evaluación inicial de scroll (scroll restaurado/página corta) y disparo de sesión ≥30s a los 35s aunque la pestaña nunca se oculte (ámbito: analytics)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.19.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.19.1.md`

## v18.19.0 — 12 dic 2026 · Desarrollo

- **Descripción:** Interacciones: nuevas señales de engagement real — scroll depth (hitos 25/50/75/100%) y sesión visible ≥30s, activas en web y en las apps (WebView), para medir profundidad de uso real y no solo reservas/aperturas (ámbito: analytics)
- **Validación:** npm test
- **Tag:** `v18.19`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.19.0.md`

## v18.18.0 — 12 dic 2026 · Desarrollo

- **Descripción:** Interacciones: fórmula Interaction Score v2 afinada (share 3, CTA 4, reserva 8, alta 6, compra 15) calculada desde conteos en v_daily_interactions + botón info con explicación completa de pesos y su justificación (ámbito: dashboard)
- **Validación:** npm test
- **Tag:** `v18.18`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.18.0.md`

## v18.17.1 — 12 dic 2026 · Incidencia

- **Descripción:** Interacciones modo Completa: el gráfico queda obligado a mostrar solo datos de hoy en adelante (el tracking completo se implementó hoy); el histórico solo visible en modo Comparable (ámbito: dashboard)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.17.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.17.1.md`

## v18.17.0 — 12 dic 2026 · Desarrollo

- **Descripción:** Dashboard ejecutivo: rango temporal personalizado (Desde/Hasta) además de presets, y el rango ahora filtra de verdad las series temporales (altas diarias, ocupación por día, franjas horarias, citas de consultas y rendimiento por profesor) con fecha inicio y fin (ámbito: dashboard)
- **Validación:** npm test
- **Tag:** `v18.17`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.17.0.md`

## v18.16.1 — 12 dic 2026 · Incidencia

- **Descripción:** Fix dashboard Interacciones: ReferenceError setKpi al cambiar a modo Comparable (KPIs re-render) (ámbito: dashboard)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.16.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.16.1.md`

## v18.16.0 — 12 dic 2026 · Desarrollo

- **Descripción:** Dashboard Interacciones: doble vista de la gráfica — modo Comparable (solo señales presentes en toda la historia: aperturas app, altas, reservas, compras) y modo Completa (las 9 señales con tracking en vivo). KPIs, desglose y tooltip se adaptan al modo (ámbito: dashboard)
- **Validación:** npm test
- **Tag:** `v18.16`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.16.0.md`

## v18.15.0 — 12 dic 2026 · Desarrollo

- **Descripción:** Dashboard admin: sección Interacciones con rango propio (presets + fechas) y indicadores reales trazables (altas, reservas, compras, aperturas app iOS/Android, descargas) vía vista v_daily_interactions (ámbito: dashboard)
- **Validación:** npm test
- **Tag:** `v18.15`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.15.0.md`

## v18.14.3 — 12 dic 2026 · Incidencia

- **Descripción:** Fix dashboard: ReferenceError countBienvenida rompía cargarDashboardAdmin (error boundary + sección Interacciones vacía); backfill histórico de interacciones desde cold_start/perfiles/reservas/compras reales (ámbito: dashboard)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.14.3`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.14.3.md`

## v18.14.1 — 12 dic 2026 · Incidencia

- **Descripción:** Fix dashboard Interacciones: error boundary por .gte() encadenado tras .order() en supabase-js (q.gte is not a function) + catch en carga de eventos y marcadores (ámbito: dashboard)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.14.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.14.1.md`

## v18.14.0 — 12 dic 2026 · Desarrollo

- **Descripción:** Dashboard admin: nueva sección Interacciones con gráfica diaria (page_view/click/CTA/share/descarga ponderados), tracker interactions.js en web+apps y marcadores manuales de eventos (ámbito: dashboard)
- **Validación:** npm test
- **Tag:** `v18.14`
- **Contabilidad B:** Pendiente 25
- **Informe:** `docs/informes/v18.14.0.md`

## v18.12.1 — 11 dic 2026 · Incidencia

- **Descripción:** Reproductor de Clases Online: página puente `online-player.html` servida desde genyoga.studio para que YouTube reciba un Referer válido y no muestre el error 153 dentro de la app (ámbito: clases)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.12.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.12.1.md`

## v18.12.0 — 10 dic 2026 · Desarrollo

- **Descripción:** Reproductor propio de Clases Online: interfaz GEN sin UI de YouTube, ID ofuscado y formato vertical/horizontal (ámbito: clases)
- **Validación:** npm test
- **Tag:** `v18.12`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.12.0.md`

> **Sin cambio de versión web (herramientas, v18.12.0):** `scripts/submit-testflight.mjs` elige el build por número **y** tren de versión (18.10/297 vs 18.9/297) y deja de interpretar un 409 de Apple como «ya vinculado». Se usó para reparar el envío iOS 18.10: la versión tenía asociado el build 297 del tren 18.9 (estado INVALID_BINARY); ahora tiene el 297 del tren 18.10 y la entrega está en revisión. No afecta a la web.

## v18.11.0 — 10 dic 2026 · Desarrollo

- **Descripción:** Clases Online restringidas a clientes con bono activo (Ilimitado, Mensual o Inicial con cupo) y no solo con cuenta (ámbito: clases)
- **Validación:** npm test
- **Tag:** `v18.11`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.11.0.md`

> **Sin cambio de versión web (herramientas, v18.11.0):** scripts `alta:clase-online` y `verificar:clases-online` + `docs/CLASES-ONLINE.md`. Permiten dar de alta un vídeo de YouTube «no listado» de Yanira con un solo comando (ventana 7–17 enero 2027, profesora por defecto) y comprobar que no es privado y que el acceso por bono activo sigue vigente. No afecta a la web ni a las apps.

## v18.10.0 — 10 dic 2026 · Desarrollo

- **Descripción:** Seccion Clases Online en la app: clases grabadas en zona privada con cuenta, ventana de publicacion y gestion desde el panel de admin (ámbito: clases)
- **Validación:** npm test
- **Tag:** `v18.10`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.10.0.md`

## v18.9.1 — 10 dic 2026 · Incidencia

- **Descripción:** Corregir enlaces de Farmacia Q19 (Maps y WhatsApp propios) y dirección a Joaquín Quijada 19 (ámbito: farmacia)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.9.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.9.1.md`

## v18.9.0 — 8 dic 2026 · Desarrollo

- **Descripción:** Pantalla propia de Farmacia Q19 en la app con publicaciones editables desde el panel de admin (ámbito: clases)
- **Validación:** npm test
- **Tag:** `v18.9`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.9.0.md`

## v18.8.0 — 8 dic 2026 · Desarrollo

- **Descripción:** Tarifas y bonos como pantalla propia dentro de la app (ya no es hoja desplegable) con el Bono Ilimitado incluido (ámbito: clases)
- **Validación:** npm test
- **Tag:** `v18.8`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.8.0.md`

## v18.7.0 — 8 dic 2026 · Desarrollo

- **Descripción:** Mostrar bono agotado al gastar las clases del Bono Inicial o Mensual y limpiar el horario de la app sin consultas ni recuento de plazas (ámbito: bonos)
- **Validación:** npm test
- **Tag:** `v18.7`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.7.0.md`

## v18.6.2 — 3 dic 2026 · Desarrollo

- **Descripción:** Nuevo orden de navegacion: el boton Clases de la landing abre directamente el calendario publico (clases.html#calendario-publico), el boton de atras del calendario vuelve a la landing y la pestana Ver sesiones lleva a la vista clasica de clases (ámbito: clases)
- **Validación:** npm test
- **Tag:** `v18.6.2`
- **Contabilidad B:** línea «Pendiente 25» añadida
- **Informe:** `docs/informes/v18.6.2.md`

## v18.6.1 — 1 dic 2026 · Incidencia

- **Descripción:** Blindaje de seguridad: revocacion de RPCs privilegiadas, PII fuera del anon en profesionales, fix keystore Android en CI, CORS estricto en list-stripe-products y banner cert (ámbito: seguridad)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.6.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.6.1.md`

## v18.6.0 — 1 dic 2026 · Desarrollo

- **Descripción:** Co-docencia (2 profesores en clases nuevas y actuales), duraciones personalizadas (p. ej. 2h 30min) e inscripcion manual gratuita (ámbito: clases)
- **Validación:** npm test
- **Tag:** `v18.6`
- **Contabilidad B:** línea «Pendiente 150» añadida
- **Informe:** `docs/informes/v18.6.0.md`

## v18.5.15 — 1 dic 2026 · Incidencia

- **Descripción:** Permitir crear clases regulares de yoga tambien los sabados y domingos sin restriccion de lunes a viernes (ámbito: clases)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.5.15`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.5.15.md`

## v18.5.14 — 1 dic 2026 · Incidencia

- **Descripción:** Evitar solapamiento del boton Inicio con el titulo en movil y abrir Tarifas en la pestana Clases por defecto (ámbito: ui)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.5.14`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.5.14.md`

### 19 nov 2026 · Datos (sin cambio de versión web)

- **Regularización de bonos de 30 días en producción**: 9 periodos de Bono Inicial/Mensual que se crearon con la lógica antigua de mes natural (01/11/2026 → 01/12/2026) se han reajustado a 30 días naturales desde la fecha real de compra (`purchased_at + 30 days`), coherente con la migración `202611160001_bonos_30_dias_desde_compra.sql`. Incluye a ENCARNACIÓN ESCRIBANO LÓPEZ (compra 12/11/2026 19:29 → nueva caducidad 12/12/2026 19:29). No había Bono Ilimitado legacy. Migración: `supabase/migrations/202611190001_regularizar_bonos_30_dias_legacy.sql` (idempotente). Verificado en producción: 11 bonos vigentes, 0 desincronizados. Sin cambios en la web, por lo que no procede bump de versión ni `npm run publicar`.

## v18.5.13 — 18 nov 2026 · Incidencia

- **Descripción:** Corregir ReferenceError safeStoreValue y compatibilidad de talleres en success.html (ámbito: success)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.5.13`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.5.13.md`

## v18.5.12 — 18 nov 2026 · Incidencia

- **Descripción:** Ajustar precio dinamico en badge de pago para talleres segun tarifa oficial (ej: 10 € en talleres de formacion) (ámbito: talleres)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.5.12`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.5.12.md`

## v18.5.11 — 17 nov 2026 · Incidencia

- **Descripción:** Correccion integral cancelacion especial, renovacion stripe y textos 30 dias (ámbito: bonos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.5.11`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.5.11.md`

## v18.5.10 — 17 nov 2026 · Incidencia

- **Descripción:** Garantizar periodo unico de 30 dias para Bono Ilimitado sin duplicidad de meses ni clases especiales (ámbito: bonos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.5.10`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.5.10.md`

## v18.5.9 — 16 nov 2026 · Incidencia

- **Descripción:** Garantizar periodo exacto de 30 dias para Bono Ilimitado desde fecha de compra o asignacion (ámbito: bonos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.5.9`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.5.9.md`

## v18.5.8 — 16 nov 2026 · Incidencia

- **Descripción:** Mostrar correctamente los tags de Pagado con Bono Inicial, Mensual e Ilimitado en panel de admin (ámbito: bonos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.5.8`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.5.8.md`

## v18.5.7 — 16 nov 2026 · Incidencia

- **Descripción:** Mostrar fecha límite y días restantes para gastar bonos en detalle de usuario y panel admin (ámbito: bonos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.5.7`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.5.7.md`

## v18.5.6 — 16 nov 2026 · Incidencia

- **Descripción:** Garantizar fechas de 30 días al comprar bonos con tarjeta en certificación (ámbito: bonos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.5.6`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.5.6.md`

## v18.5.5 — 16 nov 2026 · Incidencia

- **Descripción:** Eliminar duplicidad en bonos de 30 días y corregir gestión de clases especiales en admin (ámbito: bonos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.5.5`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.5.5.md`

## v18.5.4 — 16 nov 2026 · Incidencia

- **Descripción:** Evitar duplicidad de badges de bonos en cabecera de perfil y cert proxy (ámbito: bonos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.5.4`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.5.4.md`

## v18.5.3 — 16 nov 2026 · Incidencia

- **Descripción:** Corrección y robustez en baja de bonos y clases especiales en admin y cert (ámbito: bonos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.5.3`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.5.3.md`

## v18.5.2 — 16 nov 2026 · Incidencia

- **Descripción:** Consistencia total de bonos en admin y perfiles: sincronización de bonos ilimitado, mensual e inicial en BD y UI con fechas de vigencia
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.5.2`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.5.2.md`

## v18.5.1 — 16 nov 2026 · Incidencia

- **Descripción:** mostrar los 3 bonos en perfil y ajuste footer landing en cert (ámbito: bonos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.5.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.5.1.md`

## v18.5.0 — 16 nov 2026 · Desarrollo

- **Descripción:** Actualización de los bonos (inicial, mensual e ilimitado) a 30 días naturales desde la compra (ámbito: bonos)
- **Validación:** npm test
- **Tag:** `v18.5`
- **Contabilidad B:** línea «Pendiente 100» añadida
- **Informe:** `docs/informes/v18.5.0.md`

## v18.4.14 — 13 nov 2026 · Incidencia

- **Descripción:** Mostrar inicial estilizada en circulo si profesor no tiene foto y evitar icono de imagen rota
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.4.14`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.4.14.md`

## v18.4.13 — 13 nov 2026 · Incidencia

- **Descripción:** Asegurar visibilidad de talleres y tarifa de 10 euros en dropdown de edicion y perfil de usuario
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.4.13`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.4.13.md`

## v18.4.12 — 13 nov 2026 · Incidencia

- **Descripción:** Vincular taller 8061 a tarifa Stripe de 10 euros, ocultar Manuela de maestros y fallback de avatar (ámbito: talleres)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.4.12`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.4.12.md`

## v18.4.11 — 13 nov 2026 · Incidencia

- **Descripción:** Habilitar tipo de taller Taller de formacion vinculado al producto Stripe prod_VcUrMnsweZMxrl (ámbito: talleres)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.4.11`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.4.11.md`

## v18.4.10 — 11 nov 2026 · Incidencia

- **Descripción:** Completar las traducciones al ingles de los avisos de registro y recuperacion de contrasena y corregir llamada a t() con texto literal (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.4.10`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.4.10.md`

## v18.4.9 — 11 nov 2026 · Incidencia

- **Descripción:** Incluir version.json en el build de cert para que el pie muestre la version tambien en certificacion (ámbito: web)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.4.9`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.4.9.md`

## v18.4.8 — 11 nov 2026 · Incidencia

- **Descripción:** Mostrar siempre la version completa desplegada (p. ej. v18.4.8) en el pie de todas las paginas, actualizada automaticamente en cada cambio via version.json y version-badge.js (ámbito: web)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.4.8`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.4.8.md`

## v18.4.7 — 11 nov 2026 · Incidencia

- **Descripción:** Eliminar escrituras directas del frontend a profiles: la sincronizacion de bonos mensuales caducados usa la RPC canonica limpiar_meses_caducados (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.4.7`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.4.7.md`

## v18.4.6 — 11 nov 2026 · Incidencia

- **Descripción:** Traducir los avisos del inicio de sesion (cargando, credenciales incorrectas, reintentar, olvidaste tu contrasena) (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.4.6`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.4.6.md`

## v18.4.5 — 11 nov 2026 · Incidencia

- **Descripción:** Quitar required fijo del campo telefono oculto en registro por email que bloqueaba el envio del formulario en Chrome (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.4.5`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.4.5.md`

## v18.4.4 — 11 nov 2026 · Incidencia

- **Descripción:** Traducir el aviso de contrasenas no coincidentes en la recuperacion de contrasena (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.4.4`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.4.4.md`

## v18.4.3 — 11 nov 2026 · Incidencia

- **Descripción:** Restaurar claves i18n del campo de confirmacion de contrasena y traducir el aviso de contrasenas no coincidentes (registro y recuperacion) (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.4.3`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.4.3.md`

## v18.4.2 — 11 nov 2026 · Incidencia

- **Descripción:** Restaurar claves i18n del campo de confirmacion de contrasena y traducir el aviso de contrasenas no coincidentes (registro y recuperacion) (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.4.2`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.4.2.md`

## v18.4.1 — 10 nov 2026 · Incidencia

- **Descripción:** Purga automatica de meses caducados y correccion de bonos pasados (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.4.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.4.1.md`

## v18.4.0 — 10 nov 2026 · Desarrollo

- **Descripción:** Subdivisión de tarifas en 4 páginas independientes con enlaces directos (ofertas, clases_yoga, consultas, eventos) (ámbito: tarifas)
- **Validación:** npm test
- **Tag:** `v18.4`
- **Contabilidad B:** línea «Pendiente 25» añadida
- **Informe:** `docs/informes/v18.4.0.md`

## v18.3.3 — 4 nov 2026 · Incidencia

- **Descripción:** Sincronizar precio de talleres en calendario público con su tarifa Stripe asignada (ámbito: talleres)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.3.3`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.3.3.md`

## v18.3.2 — 4 nov 2026 · Incidencia

- **Descripción:** Sincronizar precio y checkout Stripe de talleres con la tarifa seleccionada por los administradores (35 € / 25 €) (ámbito: talleres)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.3.2`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.3.2.md`

## v18.3.1 — 3 nov 2026 · Incidencia

- **Descripción:** Auditoría legal RGPD y LSSICE verificada en formularios, cookies y textos legales
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.3.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.3.1.md`

## v18.3.0 — 3 nov 2026 · Desarrollo

- **Descripción:** Modelo mensual de 8 clases para Bono Mensual y 4 clases para Bono Inicial sin límite semanal
- **Validación:** npm test
- **Tag:** `v18.3`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.3.0.md`

## v18.2.2 — 3 nov 2026 · Incidencia

- **Descripción:** Carga y visualizacion de periodos de Bono Mensual e Ilimitado en modales de asignacion de alumnos
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.2.2`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.2.2.md`

## v18.2.1 — 3 nov 2026 · Incidencia

- **Descripción:** Corrección urgente de fulfillment y activación de Bono Mensual en Stripe
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.2.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.2.1.md`

## v18.2.0 — 3 nov 2026 · Desarrollo

- **Descripción:** Permitir edicion libre de titulo y descripcion en creacion y edicion de talleres y eventos (ámbito: eventos)
- **Validación:** npm test
- **Tag:** `v18.2`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.2.0.md`

## v18.1.0 — 28 oct 2026 · Desarrollo

- **Descripción:** Robustecimiento de CI/CD: empaquetado de manifest y favicon en Pages, resiliencia de CLI en autofix y monitoreo de activos y drift en el chequeo de produccion (ámbito: ci)
- **Validación:** npm test
- **Tag:** `v18.1`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v18.1.0.md`

### 29 oct 2026 · Automatización (sin cambio de versión web)

- **Subida programada CERT → PRO**: Configuración de ejecución programada (schedule) en .github/workflows/deploy-pages.yml para las 00:01 CET (Madrid) del 1 de noviembre de 2026 (23:01 UTC del 31 de octubre). Incluye ventana de seguridad a las 00:15 CET, gestión de espera desatendida para cert-health y tarea programada de respaldo local en Windows Task Scheduler (scripts/deploy_scheduled_nov1.ps1).

## v18.0.13 — 28 oct 2026 · Incidencia

- **Descripción:** Segunda pasada QA adversarial: anillo de foco de teclado WCAG 2.4.7 en las 9 paginas (contorno oscuro + halo claro con contraste >=3:1), WhatsApp del menu nativo alineado al oficial, aliases de hash/semana del calendario, textos de packs sincronizados ES/EN, aria-label en ojo de contrasena y subpestanas, contraste de carpetas claras; verificado consola/red, viewports 320-768px, enlaces, EN y teclado (ámbito: qa)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.0.13`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.0.13.md`

## v18.0.12 — 27 oct 2026 · Incidencia

- **Descripción:** Evitar corte del borde izquierdo del boton de bono recurrente al hacer hover en la barra de bonos (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.0.12`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.0.12.md`

## v18.0.11 — 27 oct 2026 · Incidencia

- **Descripción:** Corregir alternancia de bono mensual a bono inicial en la 3a reserva semanal (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.0.11`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.0.11.md`

## v18.0.10 — 27 oct 2026 · Incidencia

- **Descripción:** Eliminar precio en confirmacion de reserva con bono inicial o mensual (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.0.10`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.0.10.md`

## v18.0.9 — 27 oct 2026 · Incidencia

- **Descripción:** Ocultar aviso sin bonos si el alumno tiene bono inicial o clases especiales (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.0.9`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.0.9.md`

## v18.0.8 — 27 oct 2026 · Incidencia

- **Descripción:** Mostrar tags de bonos mensuales en admin y desglose semanal de bono mensual para el alumno (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.0.8`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.0.8.md`

## v18.0.7 — 27 oct 2026 · Incidencia

- **Descripción:** Unificar gestion de bonos mensuales al inicio del modal de administracion (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.0.7`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.0.7.md`

## v18.0.6 — 27 oct 2026 · Incidencia

- **Descripción:** Sustitucion de Yoga Restaurativo por Yoga Integral Adaptado en pestanas y calendario (ámbito: clases)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.0.6`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.0.6.md`

## v18.0.5 — 27 oct 2026 · Incidencia

- **Descripción:** Ajuste de tamano de letra en pestanas de carpetas de clases (ámbito: clases)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.0.5`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.0.5.md`

## v18.0.4 — 26 oct 2026 · Incidencia

- **Descripción:** Reestructuracion de cabecera: boton de bono recurrente ampliado en eje X con mes activo y separador a clases corporativas (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.0.4`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.0.4.md`

## v18.0.3 — 26 oct 2026 · Incidencia

- **Descripción:** Cambio de mes autoservicio en bonos mensuales si 0 clases consumidas sin recepcion y eliminacion de llamadas llamativas (ámbito: bonos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.0.3`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.0.3.md`

## v18.0.2 — 26 oct 2026 · Incidencia

- **Descripción:** Retirada de opción de bonos de meses anteriores y eliminación de textos de exclusividad residuales (ámbito: bonos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.0.2`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.0.2.md`

## v18.0.1 — 26 oct 2026 · Incidencia

- **Descripción:** Texto blanco en botones de tarifas (Ofertas, Clases, Consultas, Eventos) para máxima legibilidad (ámbito: tarifas)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v18.0.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v18.0.1.md`

## v18.0.0 — 26 oct 2026 · Desarrollo

- **Descripción:** Nuevos bonos mensuales (Inicial y Mensual), modalidades simultáneas, selector recurrente y tarifas (ámbito: bonos)
- **Validación:** npm test
- **Tag:** `v18.0`
- **Contabilidad B:** línea «Pendiente 150» añadida
- **Informe:** `docs/informes/v18.0.0.md`

## v17.28.0 — 26 oct 2026 · Desarrollo

- **Descripción:** Soporte de múltiples bonos mensuales en el mismo mes con prioridad por precio y desglose en botón de clases (ámbito: bonos)
- **Validación:** npm test
- **Tag:** `v17.28`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.28.0.md`

## v17.27.0 — 26 oct 2026 · Desarrollo

- **Descripción:** Exclusividad mensual entre bonos, selector recurrente (bronce, plata, dorado) y política de cambios (ámbito: bonos)
- **Validación:** npm test
- **Tag:** `v17.27`
- **Contabilidad B:** línea «Pendiente 150» añadida
- **Informe:** `docs/informes/v17.27.0.md`

## v17.26.0 — 26 oct 2026 · Desarrollo

- **Descripción:** Vinculación Stripe prod_VVkU2penYA08Qe para Bono Inicial y reordenación de bonos en tarifas (ámbito: tarifas)
- **Validación:** npm test
- **Tag:** `v17.26`
- **Contabilidad B:** línea «Pendiente 150» añadida
- **Informe:** `docs/informes/v17.26.0.md`

## v17.25.0 — 26 oct 2026 · Desarrollo

- **Descripción:** Vinculación de producto Stripe prod_VVkT3C71EAUJmt para Bono Mensual (65 €) (ámbito: stripe)
- **Validación:** npm test
- **Tag:** `v17.25`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.25.0.md`

## v17.24.0 — 26 oct 2026 · Desarrollo

- **Descripción:** Incorporación de Bono Inicial (40 € · 1 clase/semana) y ordenación de bonos mensuales (ámbito: tarifas)
- **Validación:** npm test
- **Tag:** `v17.24`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.24.0.md`

## v17.23.0 — 26 oct 2026 · Desarrollo

- **Descripción:** Retirada de pack 6 clases e incorporación de Bono Mensual (65 € · 2 clases/semana) (ámbito: tarifas)
- **Validación:** npm test
- **Tag:** `v17.23`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.23.0.md`

## v17.22.5 — 23 oct 2026 · Incidencia

- **Descripción:** arregla el modal de consulta en movil (botones alcanzables, sin solape del selector de idioma) y completa las traducciones del perfil (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.22.5`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.22.5.md`

## v17.22.4 — 23 oct 2026 · Incidencia

- **Descripción:** Corrige los avisos toast de SweetAlert2, que se mostraban como modales bloqueantes: el traductor de i18n forzaba el contexto de Swal y perdía las opciones del mixin. Afectaba sobre todo al aviso tras cancelar una reserva. (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.22.4`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.22.4.md`

## v17.22.3 — 23 oct 2026 · Incidencia

- **Descripción:** Elimina la opción duplicada «Clases completas» del filtro del perfil y completa las traducciones EN del área de cliente (saldos, packs y caducidades, bonos especial e ilimitado, estados vacíos y pie de página). (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.22.3`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.22.3.md`

## v17.22.2 — 23 oct 2026 · Incidencia

- **Descripción:** Corrige el refresco tras cancelar una reserva: urlParams no definido en checkProfile y la UI se quedaba mostrando la reserva hasta recargar (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.22.2`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.22.2.md`

## v17.22.1 — 23 oct 2026 · Incidencia

- **Descripción:** QA exhaustiva: i18n completa de success y calendario, accesibilidad de pestañas y modal, talleres dinamicos sin datos caducados, verificaciones de 9 paginas y versionado real de incidencias (ámbito: qa)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.22.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.22.1.md`

## v17.22.0 — 23 oct 2026 · Incidencia

- **Descripción:** Auditoria QA completa de genyoga.studio: contraste WCAG AA, targets <24px, landmarks y h1, metas SEO, i18n ES/EN, fechas caducadas y xlsx bajo demanda; anadidos 404.html, favicon.ico y manifest.json (ámbito: qa)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.22`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.22.0.md`

## v17.21.0 — 22 oct 2026 · Desarrollo

- **Descripción:** Eliminado el aviso de caducidad 60 dias bajo los botones de otorgar bonos en el modal de gestion del admin (ámbito: bonos)
- **Validación:** npm test
- **Tag:** `v17.21`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.21.0.md`

## v17.20.0 — 22 oct 2026 · Desarrollo

- **Descripción:** Solo bonos activos visibles: bonos gastados, caducados o finalizados ocultos en alumno y admin (historico en BD para reclamaciones) (ámbito: bonos)
- **Validación:** npm test
- **Tag:** `v17.20`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.20.0.md`

## v17.19.0 — 22 oct 2026 · Desarrollo

- **Descripción:** Bonos otorgados por admin con caducidad de 60 dias visible en la UI: aviso en gestion de bonos y toast con fecha de caducidad al otorgar (ámbito: bonos)
- **Validación:** npm test
- **Tag:** `v17.19`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.19.0.md`

## v17.18.0 — 22 oct 2026 · Desarrollo

- **Descripción:** Clase suelta (1 clase, 15 EUR) disponible en el modal de compra de packs de profile (ámbito: bonos)
- **Validación:** npm test
- **Tag:** `v17.18`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.18.0.md`

## v17.17.0 — 22 oct 2026 · Desarrollo

- **Descripción:** Visibilidad de la caducidad de cada bono: desglose por packs con fecha de caducidad para alumno y admin, desplegables y consumo FEFO (ámbito: bonos)
- **Validación:** npm test
- **Tag:** `v17.17`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.17.0.md`

## v17.16.0 — 21 oct 2026 · Incidencia

- **Descripción:** Filtro y navegacion de clase especial o taller al pulsar Ver en Horario (ámbito: calendario)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.16`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.16.0.md`

## v17.14.0 — 21 oct 2026 · Incidencia

- **Descripción:** Reserva directa sin doble verificación en clases especiales desde tarifas y tras pago (ámbito: clases-especiales)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.14`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.14.0.md`

## v17.13.0 — 21 oct 2026 · Incidencia

- **Descripción:** Auto-reserva de plaza en clases especiales tras compra y regularizacion de Estefania Dominguez (ámbito: clases-especiales)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.13`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.13.0.md`

## v17.12.0 — 14 oct 2026 · Incidencia

- **Descripción:** Sincronización atómica de packs en ajuste de saldo y regularización de Encarnación Escribano (ámbito: bonos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.12`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.12.0.md`

## v17.11.0 — 13 oct 2026 · Desarrollo

- **Descripción:** Simplificación de las apps: navegación 5 pestañas estilo Ami (Sesión 29:9:2026) con conexión a Supabase real (ámbito: apps)
- **Validación:** npm test
- **Tag:** `v17.11`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.11.0.md`

## v17.10.0 — 13 oct 2026 · Desarrollo

- **Descripción:** mejora Ampliación del chequeo nocturno: validación de privacidad en navegador, layout escritorio, cabeceras MIME, assets de branding y seguridad de almacenamiento (ámbito: nightly)
- **Validación:** npm test
- **Tag:** `v17.10`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.10.0.md`

## v17.9.0 — 13 oct 2026 · Incidencia

- **Descripción:** Mejoras en suite nocturna: detección de desbordamiento horizontal móvil, tokens corruptos, enlaces rotos y validación de formularios (ámbito: nightly)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.9`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.9.0.md`

## v17.8.0 — 13 oct 2026 · Incidencia

- **Descripción:** Publicar en cert mejoras del proceso nocturno, robots.txt y corrección de sondas de integridad Supabase (ámbito: nightly)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.8`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.8.0.md`

## v17.7.0 — 8 oct 2026 · Incidencia

- **Descripción:** Unificar visualización de versión en footers web y adoptar incremento exclusivo de segundo número (v17.7) (ámbito: web)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.7`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.7.0.md`

## v17.6.5 — 8 oct 2026 · Incidencia

- **Descripción:** Habilitar flujo de pago y retornos en entorno de certificación (CERT) (ámbito: stripe)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.6.5`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.6.5.md`

## v17.6.4 — 8 oct 2026 · Incidencia

- **Descripción:** Corregir resolución de lookupKey en Stripe para clases especiales (Flow y Meditación) en tarifas y perfil (ámbito: stripe)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.6.4`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.6.4.md`

## v17.6.3 — 8 oct 2026 · Incidencia

- **Descripción:** corregir condición de carrera y fallback en límite de reserva de clases (ámbito: reservas)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.6.3`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.6.3.md`

## v17.6.2 — 8 oct 2026 · Incidencia

- **Descripción:** eliminar solapamiento entre la barra de bonos y el menu de seleccion en el perfil (ámbito: perfil)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.6.2`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.6.2.md`

## v17.6.1 — 8 oct 2026 · Incidencia

- **Descripción:** iniciar sesion en tarifas de eventos lleva a login y enfoca clase concreta (ámbito: eventos)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.6.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.6.1.md`

## v17.6.0 — 6 oct 2026 · Desarrollo

- **Descripción:** ocultar bono ilimitado de meses pasados en tags y filtros de cliente (ámbito: admin)
- **Validación:** npm test
- **Tag:** `v17.6`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.6.0.md`

## v17.5.0 — 6 oct 2026 · Desarrollo

- **Descripción:** optimizar contraste y estados hover y activo en filtros rapidos de bonos (ámbito: admin)
- **Validación:** npm test
- **Tag:** `v17.5`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.5.0.md`

## v17.4.1 — 3 oct 2026 · Incidencia

- **Descripción:** limpiar sesion local en logout para evitar 403 en verificacion nocturna de cert (ámbito: auth)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.4.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.4.1.md`

## v17.4.0 — 2 oct 2026 · Desarrollo

- **Descripción:** unificar visualizacion de sesiones y alumnos, filtro por bonos VIP y clase especial automatica con bono ilimitado (ámbito: admin)
- **Validación:** npm test
- **Tag:** `v17.4`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.4.0.md`

## v17.3.1 — 2 oct 2026 · Incidencia

- **Descripción:** opcion para editar o eliminar series recurrentes de clases en administracion v17.3.1 (ámbito: admin)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.3.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.3.1.md`

## v17.3.0 — 2 oct 2026 · Desarrollo

- **Descripción:** unificar recuento de reservas en panel admin (todas, consultas y talleres) via RPC segura v17.3 (ámbito: admin)
- **Validación:** npm test
- **Tag:** `v17.3`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.3.0.md`

## v17.2.2 — 30 sep 2026 · Incidencia

- **Descripción:** calendario publico no hereda modo entre aperturas; briefing FALLOS_PARA_IA como paso 0 de la IA (ámbito: calendario)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.2.2`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.2.2.md`

## v17.2.1 — 30 sep 2026 · Incidencia

- **Descripción:** acabar mejoras a medias: fusion de perfiles reembolsa duplicadas y suma saldos gratuitos (migracion 202610010001), admin_eliminar_clase cerrado a anon, botones informe conciliacion con guardas y antidoble-clic, invitado elige otra clase sin repagar, cancel.html traducido (ámbito: antierrores)
- **Validación:** npm run check:release · npm run check:regression · npm run check:web · npm run check:twins · npm run check:sync · npm run check:deploy · npm run check:cambios
- **Tag:** `v17.2.1`
- **Contabilidad B:** sin línea propia (mantenimiento mensual)
- **Informe:** `docs/informes/v17.2.1.md`

## v17.2.0 — 30 sep 2026 · Desarrollo

- **Descripción:** sistema antierrores v17.2: locks anti-doble-clic en reservas cancelaciones y compras, doble-cargo checkout bloqueado, registro con confirmacion de email, recuperacion honesta, credito de taller en tarifas, storage de invitado unificado, i18n y back nativo (ámbito: antierrores)
- **Validación:** npm test
- **Tag:** `v17.2`
- **Contabilidad B:** sin importe (0)
- **Informe:** `docs/informes/v17.2.0.md`

## v17.1.0 — 30 sep 2026 · Desarrollo

- **Descripción:** corregir el `ReferenceError: tagOnlineBadge` en consultas con rama llena (release v17.1).
- **Commits:** `fix(consultas): corregir ReferenceError tagOnlineBadge en rama llena + release v17.1` (65 ficheros sincronizados web + apps).
- **Validación:** `npm test` completo (21 checks en ese momento).
- **Tag:** `v17.1` (línea base del registro de versiones).
- **Contabilidad B:** sin línea nueva (la versión 17.1.0 ya estaba facturada en el documento; el vínculo automático empieza en la próxima release).
- **Informe:** `docs/informes/v17.1.0.md`

### 30 sep 2026 · Proceso (sin cambio de versión web)

- **`docs/HISTORIAL_VERSIONES.html`**: historial completo v1 → v17.1 con cada versión mayor desplegable, sus subversiones, cada commit (asunto, ficheros y cuerpo) y los tramos sin registro documentados con su evidencia. Generado por `scripts/generar-historial-versiones.mjs` (`npm run historial`).
- **`CAMBIOS.md`** (este fichero): registro obligatorio de todo cambio a partir de ahora.
- **Flujo de versionado nuevo**: `npm run cambio` clasifica el cambio (mayor/desarrollo o menor/incidencia), lo numera, valida, registra, commitea y etiqueta. `check:cambios` se añade a `npm test`.
- **`HISTORIAL_VERSIONES.html` movido de la raíz a `docs/`**: la raíz es el artefacto desplegable y `check:web` exige exactamente 8 páginas HTML.
- **Contabilidad B fuera del repo público** (`docs/contabilidad b.md` dejó de estar trackeado y el historial ya publicado se purgó con `git filter-repo`): el documento vive solo en disco + copias privadas en `APLICACIONES/contabilidad-b/`, y `npm run contabilidad` muestra su estado.
- **Informe automático por cambio**: cada release genera `docs/informes/v<versión>.md` con commits, dif, checks, despliegue y control económico; `check:cambios` lo exige.
- **Flujo cert → pro**: `Pages` pasó a fuente *Actions*, el push a `main` publica en <https://gen-yoga-studio.github.io/GEN-YOGA-CERT/> (repo espejo `GEN-YOGA-CERT`) y **producción solo se toca con `npm run publicar`**.
