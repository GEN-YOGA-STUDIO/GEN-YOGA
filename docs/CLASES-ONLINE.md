# Clases Online · procedimiento de alta

La sección **Clases Online** de la app está lista. Cuando Manu pase el enlace del vídeo de Yanira, **solo hace falta dar el enlace**: no hay que tocar código, migraciones ni redesplegar.

## 1. Requisito del vídeo en YouTube

- Subirlo con visibilidad **«No listado»**.
- **No «Privado»**: los vídeos privados no se pueden incrustar y exigen invitar cuentas de Google una a una; en la app daría "vídeo no disponible".
- **No «Público»**: aparecería en búsquedas.
- En YouTube Studio → Configuración → **Restringir cómo se puede incrustar**: dejarlo permitido para todos los dominios (o incluir `https://genyoga.studio`). No limitarlo solo a dominios, porque la app móvil usa otro origen.
- No compartir el enlace fuera del panel de administración: "no listado" significa que cualquiera con el enlace podría verlo.

## 2. Alta (un solo comando)

```bash
npm run alta:clase-online -- "https://youtu.be/ID_DEL_VIDEO"
```

Opciones (todas opcionales): `--titulo "..."`, `--descripcion "..."`, `--fecha 2027-01-08`, `--duracion 60`, `--profesora Yanira`, `--desde 2027-01-07T00:00:00+01:00`, `--hasta 2027-01-17T23:59:59+01:00`, `--dry-run`.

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

## 5. Migración futura a privacidad real

La tabla tiene `origen` (`youtube` | `storage`) y `storage_path`. Si se quiere privacidad real con URLs firmadas que caducan, se cambia el origen de las filas y el reproductor de la app sin cambiar el resto del sistema.
