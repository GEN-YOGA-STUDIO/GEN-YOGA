# Registro de cambios y versiones de Apps Móviles · GEN Yoga (iOS / Android)

Historial independiente de versiones de las aplicaciones nativas para **Google Play** y **Apple App Store**. Las versiones de las aplicaciones móviles siguen su propio ciclo de vida y numeración, desacopladas de las actualizaciones y el versionado de la web pública (`CAMBIOS.md`).

## Normas de versionado de Apps

| Tipo | Qué es | Incremento | Validación | Despliegue |
|---|---|---|---|---|
| **Mayor (Rediseño / Cambio estructural)** | Cambio masivo de arquitectura, rediseño completo de navegación | `2.0.0` ⇒ `3.0.0` | `npm test` completo (batería nativa + twins + links) | Google Play (`production`) + App Store Connect |
| **Menor (Nueva funcionalidad nativa)** | Nueva pantalla, nuevo soporte de hardware o plugin | `2.0.0` ⇒ `2.1.0` | `npm test` completo | Google Play (`production`) + App Store Connect |
| **Parche (Incidencia / Corrección)** | Bugfix puntual en WebView móvil o ajuste de estilos | `2.0.0` ⇒ `2.0.1` | `npm test` completo | Google Play (`production`) + App Store Connect |

> **Nota sobre números de Build**:
> El número de compilación interno (`versionCode` en Android y `CURRENT_PROJECT_VERSION` en iOS) es un entero estrictamente monótono creciente compartido entre ambas tiendas (actualmente Build #280).

---

<!-- entradas-nuevas: las inserciones nuevas van justo debajo de esta línea -->

## v18.16.1 (Build 306) — 26 dic 2026 · Parche / Hotfix

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Unificar nombre exacto a Gen Yoga en iOS, Android, manifest y fichas oficiales (App Store y Google Play)
- **Build:** #306 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.


## v18.16.0 (Build 305) — 26 dic 2026 · Nueva funcionalidad

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Cambio de nombre visible de la app a GEN Yoga en iOS, Android y fichas de tienda (App Store y Google Play)
- **Build:** #305 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.


## v18.15.2 (Build 304) — 26 dic 2026 · Parche / Hotfix

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Publicación directa en producción (Google Play production + Apple App Store Review v18.15 build 304)
- **Build:** #304 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.


## v18.15.1 (Build 303) — 25 dic 2026 · Parche / Hotfix

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Ajustes visuales tras QA en vivo: retratos Silvia/Ángel, logo centrado, rejilla Inicio, 7 días sin recorte y paleta cálida
- **Build:** #303 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.


## v18.15.0 (Build 302) — 25 dic 2026 · Nueva funcionalidad

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Unificación tipográfica a Montserrat, fotos reales en app, perfil limpio, widget de racha y acceso directo a bonos
- **Build:** #302 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.


## v18.14.0 (Build 301) — 19 dic 2026 · Nueva funcionalidad

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Navegación multi-semana en Clases, calendario y reserva directa de huecos en Consultas, reproductor de vídeo vertical/horizontal sin barra duplicada ni solapamientos, notificaciones inteligentes de retorno y consentimiento RGPD
- **Build:** #301 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.


## v18.13.0 (Build 300) — 16 dic 2026 · Nueva funcionalidad

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Biblioteca de Clases Online renovada (constructor de practica, filtros, colecciones, favoritas, progreso y racha semanal), pestana Online con Bono Digital en Tarifas y modalidad presencial/online en Consultas
- **Build:** #300 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.


## v18.12.0 (Build 299) — 16 dic 2026 · Nueva funcionalidad

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Incluye el reproductor de Clases Online estabilizado (fin del bucle de repintado que congelaba la app, conservación del minuto visto, cierre con el botón atrás, controles ±10 s, pantalla completa táctil y respaldo de gesto cuando el WebView bloquea el play automático) y la gestión de la suscripción desde Ajustes de Perfil (cancelar o reactivar la renovación de Stripe, consultando primero el estado real y conservando el periodo ya pagado).
- **Build:** #299 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.

## v18.11.0 (Build 298) — 16 dic 2026 · Nueva funcionalidad

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Clases Online estabilizadas: se elimina el bucle de repintado que congelaba la app al abrir la pantalla (comprobación de acceso repetida en cada render), el reproductor conserva el minuto visto al repintarse, el botón atrás cierra primero el vídeo y, si el WebView bloquea el play automático, se cede el toque al reproductor de YouTube para arrancar con un gesto real. Nueva versión nativa 18.11 porque Google Play ya usó el versionCode 297 y App Store cerró el tren 18.10.
- **Build:** #298 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.

## v18.10.0 (Build 297) — 11 dic 2026 · Nueva funcionalidad

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Reproductor de Clases Online arreglado dentro de la app: el vídeo se incrusta a través de la página puente `online-player.html` servida desde genyoga.studio, que aporta el Referer HTTP válido que YouTube exige (error 153). Se mantiene la interfaz GEN, el ID ofuscado y la imposibilidad de compartir desde el reproductor. Se abre la versión 18.10 porque App Store Connect cerró el tren de la 18.9.
- **Build:** #297 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.

## v18.9.2 (Build 296) — 11 dic 2026 · Parche / Hotfix

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Reproductor de Clases Online arreglado dentro de la app: el vídeo se incrusta a través de la página puente `online-player.html` servida desde genyoga.studio, que aporta el Referer HTTP válido que YouTube exige (error 153). Se mantiene la interfaz GEN, el ID ofuscado y la imposibilidad de compartir desde el reproductor.
- **Build:** #296 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.

## v18.9.1 (Build 295) — 10 dic 2026 · Parche / Hotfix

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Clases Online restringidas a clientes con bono activo
- **Build:** #295 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.


## v18.9.0 (Build 294) — 10 dic 2026 · Nueva funcionalidad

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Seccion Clases Online en la app (clases grabadas en zona privada)
- **Build:** #294 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.


## v18.8.0 (Build 293) — 8 dic 2026 · Nueva funcionalidad

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Pantalla propia de Farmacia Q19 con publicaciones editables desde el panel de admin
- **Build:** #293 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.


## v18.7.0 (Build 292) — 8 dic 2026 · Nueva funcionalidad

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Tarifas y bonos como pantalla propia de la app con el Bono Ilimitado incluido
- **Build:** #292 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.


## v18.6.0 (Build 291) — 8 dic 2026 · Nueva funcionalidad

- **Ámbito:** Apps móviles independientes (Android e iOS) con la web v18.7.0.
- **Descripción:** Bono agotado al consumir todas las clases del Bono Inicial/Mensual, consultas fuera del horario de CLASES y estados DISPONIBLE/COMPLETO sin recuento de plazas.
- **Build:** #291 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.

## v18.5.1 (Build 289) — 12 ene 2026 · Parche / Rendimiento y suite de pruebas

- **Ámbito:** Apps móviles nativas iOS y Android (assets web) + suite de pruebas de backend.
- **Rendimiento:** `loading="lazy" decoding="async"` añadido a avatares/fotos cargadas dinámicamente en `profile.html` y `maestros.html` (las imágenes principales de `index.html` ya estaban optimizadas con preload + lazy).
- **Suite de pruebas de "dolor de usuario real" (`npm run test:pain`):** 17 tests automatizados contra la base de datos real que validan concurrencia de última plaza (1 éxito/1 rechazo, sin overbooking ni doble descuento), doble clic en reservar, reglas de 1ª clase gratis (regular sí, taller/especial no, no reutilizable), cancelación dentro/fuera de plazo con bordes de ±2 min, webhooks de pago (firma inválida, idempotencia, pago no completado) y recuperación offline/sesión caducada en UI real. **17/17 en verde.**
- **Build:** #289 (`versionCode` 289 en Android, `CURRENT_PROJECT_VERSION` 289 en iOS, `MARKETING_VERSION` 18.5).
- **Tiendas:** Preparado para Google Play y Apple TestFlight.

## v18.5.0 (Build 288) — 12 ene 2026 · Parche / Hardening de seguridad

- **Ámbito:** Apps móviles nativas iOS y Android + perfil web + Edge Function `send-email-notification` (desplegada en producción).
- **Seguridad:** la función `send-email-notification` era un relay de correo abierto (cualquier portador de la anon key podía enviar emails arbitrarios desde `hola@genyoga.studio`). Ahora exige JWT de usuario válido, solo permite destinatarios registrados en `profesionales` salvo staff/admin, fuerza remitente `@genyoga.studio` y escapa HTML en los campos de datos de la notificación.
- **Privacidad:** eliminados 22 `console.log` de depuración de la agenda de profesor que imprimían emails, nombres y roles de usuarios en producción.
- **Auditoría RLS verificada:** `profiles` (UPDATE por columnas: bonos/saldos no escribibles, `rol`/`email` protegidos por trigger), `reservas_yoga` (solo SELECT para usuarios; mutaciones vía RPC `SECURITY DEFINER` con validación de aforo y créditos), tablas de bonos/membresías (solo lectura propia).
- **Build:** #288 (`versionCode` 288 en Android, `CURRENT_PROJECT_VERSION` 288 en iOS, `MARKETING_VERSION` 18.5).
- **Tiendas:** Preparado para Google Play y Apple TestFlight.

## v18.4.0 (Build 287) — 12 ene 2026 · Menor / Nueva funcionalidad

- **Ámbito:** Apps móviles nativas iOS y Android + perfil web (reserva y calendario).
- **Confirmación de reserva inolvidable:** tras reservar desde la app nativa aparece un resumen completo (clase, profesor/a, fecha/hora, dirección del estudio y saldo de bono restante) con botón de un toque **"Añadir al calendario"** (exportación `.ics` con recordatorio 1 h antes, compatible con iOS Calendar/Google Calendar vía share sheet nativo o descarga web) y acceso directo a "Mis reservas".
- **Calendario en web:** el SweetAlert de reserva confirmada de `profile.html` ahora incluye botón "Añadir al calendario" que descarga el mismo `.ics`.
- **Transparencia antes del clic:** las tarjetas de clase (home y horario semanal) muestran ahora qué bono/sesión se consumirá (Bono Mensual, 1 bono con saldo restante, 1ª Clase Gratis) y la ficha de detalle aclara el crédito que se utilizará antes de confirmar; la etiqueta "DISPONIBILIDAD" queda internacionalizada.
- **Mis próximas clases:** la siguiente reserva se destaca con badge "PRÓXIMA", muestra la hora límite de cancelación con devolución de crédito (`cancelFreeUntil` / `cancelNoRefund` según corresponda) y acceso directo a "Ver detalles".
- **i18n ES/EN:** nuevas claves en `NATIVE_I18N` (index.html) e `i18n.js` (profile.html) para todo el flujo de reserva confirmada y calendario; textos hardcodeados del modal de éxito migrados a `profileT()`.
- **Plugins nativos nuevos:** `@capacitor/filesystem` + `@capacitor/share` (v8) para compartir el `.ics` por la hoja de compartir nativa en iOS/Android.
- **Build:** #287 (`versionCode` 287 en Android, `CURRENT_PROJECT_VERSION` 287 en iOS, `MARKETING_VERSION` 18.4).
- **Tiendas:** Preparado para Google Play y Apple TestFlight.

## v18.3.5 (Build 286) — 1 dic 2026 · Parche / Hotfix

- **Ámbito:** Apps móviles nativas iOS y Android (pulido de experiencia móvil tipo app nativa).
- **Safe areas y viewport:** respecto sistemático de `env(safe-area-inset-*)` en cabeceras fijas, sheets inferiores, modales centrados, toasts y contenedores SweetAlert; la Dynamic Island y el indicador home de iOS ya no tapan controles.
- **Ergonomía táctil:** inputs con font-size 16px en punteros táctiles (sin zoom involuntario de Safari/WKWebView), objetivos táctiles mínimos de 44pt en controles pequeños, `touch-action: manipulation` y cierre del teclado al tocar fuera de un campo.
- **Defectos web iOS eliminados:** tap highlight invisible, `:hover` ya no queda "pegado" tras el tap (todos los hovers de Tailwind y CSS propio limitados a `@media (hover:hover) and (pointer:fine)`), scroll horizontal accidental bloqueado y scroll chaining contenido en modales/sheets.
- **Feedback háptico:** nuevo plugin `@capacitor/haptics` con fallback silencioso (`navigator.vibrate` solo tras gesto del usuario); hápticos en reservas, compras, toasts de éxito/error y cambio de pestaña del tabbar nativo.
- **Teclado:** `Keyboard.resize=native` + `resizeOnFullScreen` y `style: dark` en iOS; `interactive-widget=resizes-content` en el viewport para que los botones de confirmación nunca queden tapados.
- **Microinteracciones:** transiciones del tabbar limitadas a propiedades compositables (60fps), feedback `:active` en pestañas y sheets.
- **Build:** #286 (`versionCode` 286 en Android, `CURRENT_PROJECT_VERSION` 286 en iOS, `MARKETING_VERSION` 18.3).
- **Tiendas:** Preparado para Google Play y Apple TestFlight.

## v18.3.4 (Build 285) — 1 dic 2026 · Parche / Hotfix

- **Ámbito:** Apps móviles nativas iOS y Android.
- **Conectividad y recuperación:** Banner offline no bloqueante, reintentos seguros solo en lecturas, timeouts controlados y resincronización de sesión, saldo, reservas y parrilla de horarios al volver a primer plano.
- **Estabilidad:** Boundary global con reintento seguro, estados de carga y vacíos orientativos, y validación de plaza/horario antes de reservar para evitar reservas de clases pasadas o llenas.
- **Build:** #285 (`versionCode` 285 en Android, `CURRENT_PROJECT_VERSION` 285 en iOS, `MARKETING_VERSION` 18.3).
- **Tiendas:** Preparado para Google Play y Apple TestFlight.

## v18.3.3 (Build 284) — 11 nov 2026 · Parche / Hotfix

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Castellano por defecto en app nativa y selector de idioma en configuración
- **Build:** #284 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.


## v18.3.2 (Build 283) — 11 nov 2026 · Parche / Hotfix

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Descripción:** Añadido logo oficial GEN en cabecera de iOS y eliminado texto duplicado GEN; actualizadas splash screens oficiales
- **Build:** #283 (versionCode / CURRENT_PROJECT_VERSION)
- **Tiendas:** Preparado para subida a Google Play y Apple TestFlight.


## v18.3.1 (Build 282) — 03 nov 2026 · Parche / Hotfix

- **Ámbito:** Apps móviles nativas (Android e iOS) y pipelines CI/CD.
- **Alineación de versiones App Store Connect & Google Play:**
  - `MARKETING_VERSION` en iOS re-sincronizada a `18.3` (Build 282) superando la cota obligatoria de App Store Connect (`>17.11`).
  - `versionCode` en Android incrementado a `282` (`versionName: "18.3"`), resolviendo la colisión de versión previa en Play Console.
- **Correcciones en CI/CD:**
  - Verificación estricta de subida en `deploy-ios.yml` con control de errores en `xcrun altool`.
  - Corrección de evaluación de secreto `PLAY_SERVICE_ACCOUNT_JSON` en `deploy-android.yml`.
  - Orden de `actions/checkout` corregido en `nightly-autofix.yml`.
  - Manejo de banners de consentimiento y accesibilidad táctil blindados en `cert-health.yml`.
- **Build:** #282 (`versionCode` 282 en Android, `CURRENT_PROJECT_VERSION` 282 en iOS, `MARKETING_VERSION` 18.3).
- **Tiendas:** Compilación y despliegue a Google Play (internal) y Apple App Store Connect / TestFlight.

## v2.0.1 (Build 281) — 26 oct 2026 · Parche / Hotfix

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Corrección de compra de bonos en iOS:**
  - Enrutamiento nativo de llamadas a Edge Functions de Supabase (`create-checkout-session`) vía `CapacitorHttp.request` en iOS/Android. Resuelve el bloqueo de CORS en WKWebView (`capacitor://localhost`) estableciendo `Origin: https://genyoga.studio` nativo mediante URLSession.
  - Activado `CapacitorHttp: { enabled: true }` de forma idéntica y gemela en iOS y Android.
- **Cancelación y recuperación de bonos al desapuntarse:**
  - Botón prominente "DESAPUNTARME" / "Desapuntarme" en rojo accesible directamente en todas las vistas de clases reservadas y modales de detalle.
  - Devolución inmediata del bono de clase en la cuenta del usuario.
  - Blindaje con `try ... finally` en `cancelar(reservaId)` para eliminar cualquier bloqueo permanente del UI.
  - Ventana de gracia de 60 minutos para reservas hechas recientemente y límite por defecto ajustado a 2 horas.
- **Build:** #281 (`versionCode` 281 en Android, `CURRENT_PROJECT_VERSION` 281 en iOS, `MARKETING_VERSION` 2.0).
- **Tiendas:** Compilación y despliegue directo a Apple App Store Connect / TestFlight.


## v2.0.0 (Build 280) — 13 oct 2026 · Rediseño Mayor

- **Ámbito:** Apps móviles independientes (Android e iOS).
- **Desacoplamiento:** Inicio de numeración independiente para apps móviles (la web permanece en v17.11).
- **Diseño & Navegación:** Rediseño simplificado integral basado al 100% en el criterio de la sesión del 29/09/2026:
  - Barra de navegación flotante inferior estilo Ami con 5 pestañas: `HOME`, `CLASES`, `CONSULTAS`, `EVENTOS`, `PERFIL`.
  - Paleta cromática cálida corporativa GEN: fondo `#F7F4EF`, tarjetas `#FFFDF9`, texto y acentos en cacao `#26150F`.
  - Blindaje Safe-Area para iOS (Home Indicator y Notch) y teclado Android (`adjustResize`).
- **Conexión nativa Supabase:**
  - Carga en tiempo real de horarios y profesores.
  - Cálculo de ocupación vía RPC `obtener_ocupacion_clases`.
  - Reserva y cancelación directa con bonos/créditos (`reservar_con_bono`, `cancelar_con_bono`).
  - Histórico de reservas y estado de saldo en la pestaña Perfil.
- **Tiendas:**
  - **Google Play:** Paquete `gen.yoga.app` (versionName `2.0`, versionCode `280`) en canal `production`.
  - **Apple App Store:** Bundle `com.genyoga.app` (MARKETING_VERSION `2.0`, CURRENT_PROJECT_VERSION `280`) en TestFlight y App Store Connect.
