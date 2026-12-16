# Análisis de apps de referencia (Down Dog · Alo Wellness Club · Glo) y escenario ideal GEN

_Pedido por Manu (16 dic 2026): “imaginando un escenario ideal en que el cliente tiene en la app la posibilidad de comprar bonos físicos (los actuales) y digitales (para ver clases en la app) y también puede elegir pasar consulta física (en GEN) u online (en la app)”._

Fuentes: fichas públicas de App Store (ES) de las tres apps, consultadas el 16 dic 2026.

## 1. Yoga | Down Dog (Yoga Buddhi Co.)

Su propuesta: **nunca hay dos sesiones iguales**. Al pulsar “Empezar” generas una práctica nueva según:

- **Nivel** (de Principiante 1 a avanzado), **objetivo/foco** (19 zonas del cuerpo: columna, caderas, abdomen…) con foco principal + secundario.
- **Duración y estilo** (+10 estilos: Vinyasa, Restaurativo, Yin, Matutino…), **voz** del instructor a elegir (6 voces).
- **Gustos por postura**: “me gusta” → aparece más; “no me gusta” → se salta.
- **Constancia**: objetivos diarios/semanales/mensuales, logros y rachas.
- Kit completo en una suscripción: yoga + meditación + pilates + HIIT; sincroniza con Apple Health; 13 idiomas.

Idea clave para GEN: **constructor de práctica** (objetivo + tiempo + nivel → clase recomendada) y **racha semanal**.

## 2. ALO Wellness Club (Alo)

- Biblioteca on-demand enorme (4.000+ clases, 300+ programas), gratis con cuenta.
- **Filtros por estilo, dificultad, tiempo e instructor** + **encuesta inicial (onboarding)** que personaliza recomendaciones.
- Instructores “VIP” y médicos; bienestar 360° (pilates, mindfulness, sueño, nutrición).
- **Descarga offline**, multi-dispositivo (iPhone/iPad/Apple TV/Watch) y SharePlay.

Idea clave para GEN: **biblioteca filtrable + recomendación al entrar** (“para ti”).

## 3. Glo | Yoga and Meditation (YogaGlo)

- 25+ estilos, sesiones de 5 a 90 minutos, todos los niveles y etapas vitales (pre/postnatal, menopausia, seniors).
- **Programas guiados** (90+): series multicreses que progresan semana a semana hacia un objetivo (sueño, espalda, energía, recuperación…).
- **Personalización**: clases favoritas, **colecciones propias**, **seguimiento de actividad**.
- Prueba gratis de 7 días; comunidad.

Idea clave para GEN: **colecciones por objetivo, favoritas y progreso (“seguir viendo” + minutos practicados)**.

## 4. Mapa a GEN (qué hemos montado en esta primera iteración)

| Patrón de referencia | En GEN (app, v18.29 en desarrollo) |
|---|---|
| Down Dog: constructor de práctica | **“Crea tu práctica de hoy”** en Clases Online: objetivo (Energía, Relajarme, Espalda, Fuerza, Equilibrio) + minutos → clase recomendada al instante |
| Down Dog: constancia/racha | **“Tu semana de práctica”**: círculos L–D con los días en que has practicado (se marca al reproducir) |
| Alo: filtros estilo/tiempo/profe | Buscador + chips de estilo (Vinyasa, Hatha/Suave, Pilates, Yin/Calma), duración y profesora, derivados del catálogo real |
| Alo: onboarding/recomendación | Colecciones “Para ti”: 🌱 Para empezar · 🦴 Espalda sana · ⚡ Energía · 🌙 Relax y sueño · 💪 Fuerza y core |
| Glo: favoritas | **♥ Favoritas** por clase (guardadas en el dispositivo) + filtro “Mis favoritas” |
| Glo: progreso/actividad | **Seguir viendo** con barra de progreso; el reproductor retoma el minuto exacto guardado |
| Manu: bonos físicos vs digitales | **Tarifas con pestañas Presencial / Online.** Presencial = bonos actuales. Online = **Bono Digital Mensual (25 €/30 días)** y **Clase Online suelta (8 €/48 h)** en “muy pronto” con captación por WhatsApp |
| Manu: consulta física u online | **Consultas con selector En el estudio / Online (videollamada)**: cambia el mensaje de reserva y avisa de que el enlace llega al confirmar. Mismo precio |
| Acceso digital independiente | Migración `202612161230_bono_digital_clases_online.sql`: `profiles.bono_digital_hasta` + acceso a Clases Online con bono digital (sin tocar la lógica presencial), protegido por trigger |

El bono presencial activo sigue incluyendo las Clases Online, como hasta ahora.

## 5. Lo que falta para cerrar el círculo (roadmap idílico → real)

1. **Stripe (dashboard, acción manual del estudio):** crear los productos
   - “Bono Digital Mensual” — 25 €, pago único 30 días (futuro: suscripción recurrente)
   - “Clase Online suelta” — 8 €, acceso 48 h
   y conectar el fulfillment: al pagar, fijar
   `bono_digital_hasta = greatest(bono_digital_hasta, now() + interval '30 days')` (o 48 h).
   Mientras tanto, un admin puede conceder el acceso fijando la columna (ver la migración).
2. **Consultas online operativas:** al confirmar una cita online, enviar el enlace de videollamada (email/WhatsApp) y guardar la modalidad en la reserva.
3. **Contenido:** más clases grabadas con metadatos (nivel, objetivo) en el alta de admin para que “Crea tu práctica” y las colecciones sean finos; programas/series (estilo Glo) como listas ordenadas del estudio.
4. **Offline:** YouTube no permite descarga; si el estudio graba con medios propios, alojar en Supabase Storage (el reproductor ya soporta `origen=storage`) sería el paso a offline real.
5. **Directos:** clase online en directo semanal con recordatorio y “añadir al calendario” (patrón Alo/Glo live).
6. **Salud:** sincronizar minutos de práctica con Apple Health / Google Fit.
