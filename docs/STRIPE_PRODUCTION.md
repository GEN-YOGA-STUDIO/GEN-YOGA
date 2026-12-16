# Stripe en producción

Esta aplicación crea las sesiones de Stripe Checkout desde Supabase Edge
Functions. Las claves secretas nunca deben añadirse al HTML, al repositorio ni a
una aplicación móvil. El frontend no necesita una clave publicable de Stripe.

## 1. Preparar Stripe en modo live

En el Dashboard de Stripe, desactiva el modo de prueba y comprueba que la cuenta
puede aceptar cobros reales. Crea o selecciona estos Prices activos:

- `STRIPE_PRICE_CLASE_SUELTA`: pago único de 15 EUR.
- `STRIPE_PRICE_PACK_4`: pago único de 50 EUR para 4 clases.
- `STRIPE_PRICE_PACK_6`: pago único de 65 EUR para 6 clases (retirado; sustituido por Bono Mensual).
- `STRIPE_PRICE_PACK_10`: pago único de 95 EUR para 10 clases.
- `STRIPE_PRICE_BONO_INICIAL`: pago único de 40 EUR para un mes natural (1 clase regular/semana; Product ID: `prod_VVkU2penYA08Qe`).
- `STRIPE_PRICE_BONO_MENSUAL`: pago único de 65 EUR para un mes natural (2 clases regulares/semana; Product ID: `prod_VVkT3C71EAUJmt`).
- `STRIPE_PRICE_BONO_ILIMITADO`: pago único de 90 EUR para un mes natural.
- Price legacy de suscripción mensual (90 EUR): se conserva para validar renovaciones automáticas de clientes históricos.

Los packs, bonos y consultas se validan además contra sus productos live de Stripe:

- 4 clases: `prod_V0ITB6mD71fwnD`.
- 6 clases: `prod_V0IUpyuvd7uX00` (retirado / 410 Gone; sustituido por Bono Mensual).
- 10 clases: `prod_V0IUYoGJJbX7FW`.
- Bono Inicial (40 € · 1 clase/semana): `prod_VVkU2penYA08Qe`.
- Bono Mensual (65 € · 2 clases/semana): `prod_VVkT3C71EAUJmt`.
- Miriam Acompañamiento 1ª sesión (75 €): `prod_V1pKHgtMwPkCpC`.
- Miriam Acompañamiento siguientes (65 €): `prod_V1pLmzpCRU8ZpL`.
- Miriam Terapia de pareja 1ª sesión (120 €): `prod_V1pLCY3t5sprlK`.
- Miriam Terapia de pareja siguientes (100 €): `prod_V1pLWNLzr9Vb3g`.
- Isabel PNI 1ª consulta (80 €): `prod_V1ppAeiDF9dlkZ`.
- Isabel PNI consulta sucesiva (60 €): `prod_V1pqPF6rtJf0SW`.

Cada producto de consulta con ID canónico debe tener un Price LIVE activo, de
pago único y en EUR por el importe indicado. Checkout resuelve el Price por
Product ID y el webhook vuelve a validar producto, moneda e importe antes de
registrar la compra o acreditar saldo.

La clase suelta y los tres packs caducan 60 días naturales después del evento
de compra confirmado. El Bono Ilimitado se compra para un mes natural elegido:
empieza el día 1 y termina al acabar el último día de ese mes en la zona horaria
de Madrid. Cubre clases regulares sin límite, una clase especial y un invitado
a una clase regular durante ese mes, además del beneficio del 30% en la primera
consulta de nutrición o psicología.

Configura también el Customer Portal en modo live si se va a ofrecer al cliente
la consulta de sus facturas o la gestión de suscripciones antiguas.

### Renovación automática y cancelación (v18.20)

Los bonos actuales (Inicial, Mensual e Ilimitado) se compran como **pago
único de 30 días**: al caducar no se hace ningún cargo automático. Lo único
recurrente que puede existir en Stripe son suscripciones legacy (p. ej. el
antiguo Bono Mensual de 90 €/mes). Para esas, `profile.html` ofrece cancelar
—o reactivar— la renovación automática sin salir del perfil, mediante la
Edge Function `cancel-subscription`:

- La cancelación se hace con `cancel_at_period_end=true` en Stripe: **nunca
  inmediata**. El usuario conserva el acceso hasta el final del periodo ya
  pagado y a partir de ahí no hay más cargos.
- Si el usuario no tiene ninguna suscripción recurrente, la función responde
  `hasRecurringSubscription=false` y no toca nada: su bono de pago único ya
  está pagado hasta su caducidad y no habrá cargos futuros.
- La elegibilidad tras una renovación recurrente depende de Stripe, no de un
  calendario local: solo un `invoice.paid` crea el periodo del nuevo ciclo
  (`stripe_sync_subscription` con `p_purchase_type`, migraciones
  `202612160001` y `202612160002`). Para Inicial/Mensual crea la fila en
  `monthly_membership_periods` (con guarda de solape para no duplicar el
  primer ciclo del checkout); para Ilimitado crea la fila en
  `unlimited_membership_periods` (`checkout_session_id` NULL) y la clase
  especial del nuevo mes. Un impago (`invoice.payment_failed`/`past_due`)
  no crea ningún periodo: el acceso caduca en el `ends_at` del último
  periodo pagado. Si la suscripción se cancela al final del periodo, Stripe
  no emite el `invoice.paid` del ciclo siguiente y no se entrega bono nuevo.
- Al cancelar en Stripe llega `customer.subscription.updated` con
  `cancel_at_period_end=true` (se conserva el acceso hasta el fin del
  periodo) y después `customer.subscription.deleted`; GenYoga sincroniza
  `stripe_cancel_at_period_end`, `stripe_current_period_end` y el flag del
  Ilimitado mediante esa misma RPC.

## 2. Configurar secretos en Supabase

El proyecto enlazado es `jkjifmrrlyncuwpjhxvk`. En Supabase Dashboard abre
**Edge Functions > Secrets** y configura las variables documentadas en
`supabase/functions/.env.example`:

- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `STRIPE_PORTAL_CONFIGURATION`
- `STRIPE_PRICE_CLASE_SUELTA`
- `STRIPE_PRICE_PACK_4`
- `STRIPE_PRICE_PACK_6`
- `STRIPE_PRICE_PACK_10`
- `STRIPE_PRICE_BONO_ILIMITADO`
- `STRIPE_PRICE_BONO_MENSUAL`
- `SITE_URL`
- `ALLOWED_ORIGINS`
- `PAYMENT_ALLOWED_ORIGINS`

`SITE_URL` debe ser la base HTTPS pública exacta que contiene `success.html`,
`cancel.html` y `profile.html`, sin barra final. Para el despliegue actual es
`https://genyoga.studio`. No hay que copiar
`SUPABASE_SERVICE_ROLE_KEY`: Supabase la proporciona a las Edge Functions.

`ALLOWED_ORIGINS` es una lista separada por comas con los demás orígenes HTTPS
desde los que se publica exactamente el frontend de producción. En producción
usa únicamente el dominio `www` alternativo:

```text
https://www.genyoga.studio
```

El origen de `SITE_URL` se permite siempre de forma automática. No uses `*`, no
añadas GitHub Pages y no autorices dominios de certificación en el proyecto de
producción.

`PAYMENT_ALLOWED_ORIGINS` determina desde qué orígenes se pueden crear o consultar pagos LIVE y abrir Customer Portal. Por defecto autoriza los orígenes productivos y el entorno de certificación para pruebas:

```text
https://genyoga.studio,https://www.genyoga.studio
```

El entorno de certificación (`https://gen-yoga-studio.github.io/GEN-YOGA-CERT/`) está autorizado en código en `CERT_PAYMENT_ORIGINS` para permitir validar el flujo completo de Stripe Checkout en las pruebas pre-producción. Los retornos redirigen al entorno correspondiente (producción o certificación).

Como alternativa al Dashboard, crea localmente
`supabase/functions/.env.production.local` a partir del ejemplo y ejecuta:

```powershell
npx supabase@latest login
npx supabase@latest link --project-ref jkjifmrrlyncuwpjhxvk
npx supabase@latest secrets set --env-file supabase/functions/.env.production.local --project-ref jkjifmrrlyncuwpjhxvk
```

El archivo local queda excluido por `.gitignore`. No pases valores secretos como
argumentos de consola, ya que podrían quedar en el historial.

## 3. Ejecutar la migración y desplegar

Después de revisar todas las migraciones de `supabase/migrations`, aplícalas en
orden al proyecto enlazado antes de activar los cobros. Crean las tablas privadas
de Stripe, las RPC atómicas de compras, reservas de consultas y saldos, y el
bloqueo transaccional usado durante la eliminación de cuentas. No se debe
conceder escritura pública directa sobre esas tablas mediante RLS.

```powershell
npx supabase@latest db push --linked
$stripeFunctions = @(
  'create-checkout-session',
  'get-checkout-session',
  'book-guest-class',
  'book-unlimited-guest',
  'create-portal-session',
  'create-kiosk-user',
  'delete-account',
  'cancel-subscription',
  'stripe-webhook'
)
foreach ($stripeFunction in $stripeFunctions) {
  npx supabase@latest functions deploy $stripeFunction --project-ref jkjifmrrlyncuwpjhxvk
}
```

`supabase/config.toml` deja sin verificación JWT únicamente las funciones que el
flujo actual necesita invocar como invitado y el webhook externo. Esto no elimina
la obligación de validar dentro de cada función la firma, el pago, el Price y la
propiedad del recurso.

`delete-account` mantiene `verify_jwt = true` y vuelve a validar el token dentro
de la función. Solo permite borrar la cuenta propia o, si el perfil solicitante
es administrador, otra cuenta. Antes de eliminar datos consulta Stripe y bloquea
la operación mientras exista una suscripción que no esté terminada. Al comenzar,
marca el perfil con un identificador exclusivo de eliminación; mientras esa marca
exista, `create-checkout-session` rechaza nuevos pagos y vuelve a comprobarla
después de crear cada sesión, expirando la sesión si detecta una carrera. La
función de borrado también expira Checkouts abiertos y espera si existe un pago
recién completado cuyo webhook todavía no se ha consolidado.

La migración `202607210003_account_deletion_guard.sql` instala además un trigger
en `profiles`. Si un webhook intenta conceder bonos, saldos o renovar el plan
mensual mientras la cuenta está marcada para borrado, la transacción falla y el
webhook responde con error para que Stripe lo reintente. Si la eliminación no se
completa, la función libera la marca con el mismo identificador exclusivo. Por
eso esta migración debe desplegarse antes que las versiones nuevas de
`create-checkout-session` y `delete-account`. La misma RPC serializa el borrado
de administradores y evita en base de datos que dos solicitudes concurrentes
eliminen entre ambas la última cuenta administradora.

## 4. Registrar el webhook live

En **Stripe Dashboard > Developers > Webhooks**, en modo live, registra este
endpoint exacto:

```text
https://jkjifmrrlyncuwpjhxvk.supabase.co/functions/v1/stripe-webhook
```

Selecciona únicamente estos eventos:

- `checkout.session.completed`
- `invoice.paid`
- `invoice.payment_failed`
- `customer.subscription.updated`
- `customer.subscription.deleted`

Copia el signing secret generado por ese endpoint en
`STRIPE_WEBHOOK_SECRET`. El secreto live es distinto del secreto de pruebas. La
función debe rechazar cualquier petición sin una firma válida.

## 5. Comprobación antes de abrir al público

1. Publica también `success.html`, `cancel.html` y `profile.html` bajo
   `SITE_URL` y verifica que todos los retornos usan HTTPS.
2. Realiza con una tarjeta propia una compra real de clase suelta.
3. Comprueba en Stripe que cada pack concede exactamente 4, 6 o 10 clases con
   una caducidad de 60 días, incluso al reenviar el mismo evento.
4. Compra un mes ilimitado, comprueba que puedes elegir el mes y que Supabase
   registra exactamente sus límites naturales, la clase especial y el invitado.
5. Si todavía existen suscripciones antiguas, prueba cancelación, renovación e
   impago y confirma que se sincronizan mediante los eventos configurados.
6. Abre Customer Portal y comprueba que vuelve a `SITE_URL`.
7. Reembolsa las compras reales de validación desde Stripe Dashboard y verifica
   el resultado antes de habilitar los botones para clientes.
8. Revisa los logs de Stripe Webhooks y Supabase Edge Functions; no continúes si
   hay eventos fallidos, duplicados o Prices desconocidos.

Mantén separados los secretos y Prices de test y live. Para volver a probar sin
dinero real, usa otro proyecto/entorno de Supabase con las credenciales de prueba;
no intercambies modos en el entorno de producción.
