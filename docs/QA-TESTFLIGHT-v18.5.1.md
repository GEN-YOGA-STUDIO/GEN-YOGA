# Guía QA manual · GEN Yoga v18.5.1 (Build 289) — TestFlight

Tiempo estimado: **5 minutos**. Necesitas: iPhone físico con TestFlight, una cuenta de prueba con bono, y (opcional) una segunda cuenta o el modo avión.

## 0. Antes de empezar (30 s)

- [ ] En App Store Connect: la build **289** aparece como "Procesando" → "Lista para pruebas".
- [ ] Instala la build en el iPhone y ábrela en **modo avión OFF** (necesitas red para login).

## 1. Arranque en frío y horario (60 s)

- [ ] Cierra la app del selector de apps (desliza hacia arriba y suelta).
- [ ] Ábrela: el splash no debe quedarse colgado; el home aparece en **< 2 s** con el logo y "Clases de hoy" cargando.
- [ ] Baja por el horario semanal: las tarjetas de clase muestran el badge 🎟 con el bono que se consumirá. Sin saltos de layout ni imágenes rotas.

## 2. Reserva + confirmación + calendario (90 s)

- [ ] Reserva una clase regular con tu cuenta de prueba.
- [ ] Se abre el **sheet de confirmación**: clase, profesor/a, fecha/hora, dirección y **saldo de bono restante** correctos.
- [ ] Pulsa **"Añadir al calendario"** → se abre la hoja de compartir de iOS → elige **Calendario** → la clase aparece con alarma 1 h antes.
- [ ] Pulsa **"Ver mis reservas"** → tu reserva aparece destacada con badge **PRÓXIMA** y el texto de cancelación gratuita hasta cierta hora.
- [ ] Intenta reservar la **misma clase otra vez** → debe rechazar con "Ya tienes una reserva" (doble clic / reintento).

## 3. Cancelación (60 s)

- [ ] En "Mis reservas" → "Ver detalles" → cancela la reserva dentro de plazo → el bono **vuelve a tu saldo** (verifica en Perfil → bonos).
- [ ] Si tienes una reserva a < 2 h de su inicio, al cancelar debe avisar que **no devuelve crédito**.

## 4. Offline / mala cobertura (60 s)

- [ ] Activa **modo avión** con la app abierta en el horario.
- [ ] Debe aparecer el aviso discreto de "Sin conexión" **sin pantalla en blanco** y el horario cacheado sigue visible.
- [ ] Desactiva el modo avión → banner de "Conexión recuperada" y los datos se revalidan solos.
- [ ] (Extra) Con modo avión, intenta reservar → debe mostrar error amable, nunca quedarse colgado.

## 5. Compra / pagos (45 s)

- [ ] Ve a Tarifas/Ofertas → inicia una compra de bono o bono de clases → Stripe Checkout se abre **dentro del flujo** y vuelve a la app a `success.html` tras pagar (usa tarjeta de prueba de Stripe si está en sandbox, o verifica solo que la pantalla de checkout carga sin errores).
- [ ] NO completes un pago real si la build apunta a producción — con que cargue el checkout basta para esta pasada.

## 6. Cambios de idioma y cierre (30 s)

- [ ] Perfil → cambia ES ↔ EN → los textos del flujo de reserva (sheet, "PRÓXIMA", "Añadir al calendario") cambian de idioma sin etiquetas rotas.
- [ ] Cierra sesión y vuelve a entrar → la sesión persiste correctamente.

## Resultado

- Si todo pasa → en App Store Connect: **"Enviar a revisión"** con el changelog de `CAMBIOS-APPS.md` (v18.5.1).
- Si algo falla → captura pantalla + hora aproximada y repórtalo antes de enviar.
