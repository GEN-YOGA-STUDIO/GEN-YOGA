# Clases Online · procedimiento de alta

La sección **Clases Online** de la app está lista. Cuando Manu pase el enlace del vídeo de Yanira, **solo hace falta dar el enlace**: no hay que tocar código, migraciones ni redesplegar.

## 1. Requisito del vídeo en YouTube

- Subirlo con visibilidad **«No listado»**.
- **No «Privado»**: los vídeos privados no se pueden incrustar y exigen invitar cuentas de Google una a una; en la app daría "vídeo no disponible".
- **No «Público»**: aparecería en búsquedas.
- En YouTube Studio → Configuración → **Restringir cómo se puede incrustar**: dejarlo permitido para todos los dominios (o incluir `https://genyoga.studio`). La app reproduce el vídeo a través de `online-player.html`, una página puente servida desde `genyoga.studio`, así que YouTube ve ese dominio como embedder y no el origen local del WebView.
- No compartir el enlace fuera del panel de administración: "no listado" significa que cualquiera con el enlace podría verlo.

## 2. Alta (un solo comando)

```bash
npm run alta:clase-online -- "https://youtu.be/ID_DEL_VIDEO"
```

Opciones (todas opcionales): `--titulo "..."`, `--descripcion "..."`, `--fecha 2027-01-08`, `--duracion 60`, `--profesora Yanira`, `--desde 2027-01-07T00:00:00+01:00`, `--hasta 2027-01-17T23:59:59+01:00`, `--vertical`, `--dry-run`.

- `--vertical`: vídeo grabado en vertical (9:16, típico de un Short). El reproductor de la app muestra la caja vertical. Sin esta opción se usa 16:9 horizontal.
- `--dry-run`: enseña el SQL que se ejecutaría **sin tocar la base de datos**.

Por defecto:
- profesora **Yanira**;
- ventana **7–17 de enero de 2027** (fuera de ella la app no muestra la clase, lo aplica la base de datos);
- título leído del vídeo vía oEmbed;
- origen `youtube`, activa = true.

Se pueden pasar varios enlaces en un mismo comando.

Si el vídeo está "privado" o el ID está mal, el script avisa: YouTube no devuelve metadatos.

## 3. Verificación

```bash
npm run verificar:clases-online
```

Comprueba que las funciones y la política RLS exigen **bono activo**, que cada clase está dentro de su ventana y que YouTube expone el vídeo (detecta vídeos privados).

## 4. Cómo se aplica la restricción

- La app llama a `puede_ver_clases_online()` al entrar en la pantalla.
- La política `clases_online_select` usa `tiene_bono_activo(auth.uid())`, por lo que **ni accediendo directamente a la API** se pueden ver los vídeos sin bono.
- Cuentan: Bono Ilimitado vigente, Bono Mensual (8 clases) o Bono Inicial (4) con cupo sin agotar.
- **No cuentan**: cuenta gratis, clases sueltas ni packs.
- La ventana de fechas se evalúa en el servidor (`now()`), no en el móvil.

## 5. Cómo se protege el enlace en la app

- El ID del vídeo **nunca se escribe en claro** en la pantalla: viaja ofuscado en el marcado y se decodifica en memoria solo al pulsar reproducir.
- El reproductor tiene **portada, barra y controles propios de GEN Yoga**: no se muestra el título de YouTube, ni el botón de compartir, ni «Ver en YouTube», ni recomendaciones.
- No se usan miniaturas de YouTube (`i.ytimg.com`): su URL contiene el ID. Si no hay imagen propia se muestra una portada de GEN Yoga.
- El iframe se crea al darle a reproducir y se destruye al cerrar el reproductor, sin dejar el enlace en el DOM.
- **Por qué hay una página puente:** YouTube exige un `Referer` HTTP válido para incrustar vídeos (error 153 si falta). El WebView de la app carga el contenido desde un origen local (`capacitor://localhost` / `https://localhost`) que no envía ese `Referer`, así que el vídeo se incrusta en `online-player.html` (servida desde `genyoga.studio`) y la app la controla por `postMessage`. El ID del vídeo se envía por mensaje, nunca en la URL de la página puente.
- La pantalla bloquea el menú contextual y la selección de texto sobre el reproductor.

## 6. Límite real (importante) y migración futura

Con YouTube «no listado», el vídeo se carga desde YouTube en el dispositivo del alumno: alguien con conocimientos técnicos (inspección de red del WebView) **podría ver la petición igualmente**, y cualquiera con el enlace puede verlo fuera de la app. La app lo hace difícil pero no imposible.

Para privacidad real: la tabla ya tiene `origen` (`youtube` | `storage`) y `storage_path`. Cuando el vídeo esté en **Supabase Storage** con URLs firmadas que caducan, se cambia el origen de la fila y el reproductor; así no existe un enlace público que extraer. Grabar la pantalla tampoco se puede impedir en ningún caso.
