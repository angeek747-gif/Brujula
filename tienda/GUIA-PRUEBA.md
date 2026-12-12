# Cómo dejar ¿Cuánto es? en prueba cerrada en Google Play

Todo lo técnico ya está listo. Estos son los pasos que solo puedes hacer tú con tu cuenta.

## 1. Activar la firma fija (una sola vez, en GitHub)
Repo **brujula** (el repositorio conserva su nombre) → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**
- Name: `BRUJULA_KEY_PASS`
- Secret: la contraseña que te pasó Claude en el chat

A partir de ahí, cada versión sale firmada siempre con la misma llave. Así las actualizaciones se instalan encima y en *Releases* aparece también **CuantoEs.aab**, que es el archivo para Google Play.

Huella SHA-256 de la llave de subida (para comprobar en Play Console):
`9C:A9:21:47:47:DB:85:87:B8:D9:3C:74:D0:FE:C6:03:2D:B1:21:B2:AA:2E:58:1E:D0:0A:88:C6:7E:73:BA:BD`

## 2. Crear tu cuenta de desarrollador
1. Entra en https://play.google.com/console con tu cuenta de Google.
2. Elige cuenta **Personal**. Pago único de 25 USD.
3. Verifica tu identidad (documento) y tu teléfono. Google también te pedirá confirmar que tienes un Android, con la app Play Console.

## 3. Crear la app
1. **Crear app** → nombre `¿Cuánto es? Dólar, Euro, USDT` → idioma **Español (Latinoamérica)** → **App** → **Gratis**.
2. Llena **Contenido de la app** y **Ficha de Play Store** con lo que está en `tienda/FICHA.md`.
3. Sube las imágenes de `tienda/play/`.

## 4. Prueba cerrada (obligatoria: 12 personas durante 14 días)
1. **Pruebas → Prueba cerrada → Crear canal** (o usa el canal "Alpha").
2. **Países:** Venezuela (y otros donde tengas probadores).
3. **Probadores:** crea una lista con los correos Gmail de **al menos 12 personas** (mejor 15 a 20, por si alguien se sale).
4. **Crear versión:** sube `CuantoEs.aab` desde https://github.com/angeek747-gif/Brujula/releases/latest
   - Acepta **Firma de apps de Google Play** (Google guarda la llave final; la tuya es solo para subir).
   - Notas de la versión: "Primera versión de prueba de ¿Cuánto es?."
5. Envía a revisión. Cuando la aprueben (unas horas o días), copia el **enlace para unirse** y mándaselo a tus probadores.
6. Cada probador debe: abrir el enlace → **Convertirse en probador** → instalar desde Play Store → **no salirse durante 14 días**.

Consejos:
- No subas versiones nuevas durante esos 14 días si no es necesario.
- Pídeles que la abran varias veces y que te escriban qué mejorarían. Eso te sirve para el siguiente paso.

## 5. Pedir acceso a producción
Pasados los 14 días con 12 o más probadores activos, en el **Panel** aparece **Solicitar acceso a producción**. Responde con detalle, porque las respuestas vagas suelen ser rechazadas:
- **Cómo reclutaste probadores:** familia, amigos y compañeros de trabajo que usan tasas a diario.
- **Qué te dijeron y qué cambiaste:** anota cada comentario y el cambio que hiciste.
- **Para quién es la app:** personas y comercios en Venezuela que manejan bolívares, dólares, euros y USDT.
- **Qué la hace útil:** tasas al momento, calculadora, "¿qué me conviene pagar?", alertas, widget, sin conexión y sin publicidad.

## Qué NO hacer
- No decir en ningún lado que es una app "oficial" del BCV ni de Binance.
- No usar el logo del BCV ni el de Binance.
- No subir el archivo `.apk` a Play: Play usa el `.aab`.
