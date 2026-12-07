# Hogareña

Contabilidad del hogar con **partida doble**, para la PC y el celular. Gastos, ingresos, tarjetas, préstamos, libro diario, libro mayor con conciliación, balance mensual, estado patrimonial, indicadores, arqueo, cierre de mes y descarga de compensaciones en .xlsx. Gratis: la base de datos es una planilla de Google Sheets propia y la app se publica en GitHub Pages.

## Instalación (una sola vez)

1. **Publicar la app**: en GitHub, *Settings → General → Danger Zone → Change visibility → Public* (Pages es gratis solo en repos públicos; los datos quedan en la planilla, no acá). Después *Settings → Pages → Source: GitHub Actions*. La app queda en `https://euge-skill-bit.github.io/Hogarena/`.
2. **Crear la planilla**: en Google Drive, una planilla nueva llamada "Hogareña".
3. **Pegar el script**: en la planilla, *Extensiones → Apps Script*. Nombrar el proyecto "Hogareña API", borrar lo que haya y pegar todo `apps-script/Code.gs`. Guardar.
4. **Correr `setup`**: elegir la función `setup` arriba y tocar *Ejecutar*. Autorizar los permisos (planilla, Drive para el respaldo y activadores). En el registro aparece la **clave familiar**: anotarla.
5. **Implementar**: *Implementar → Nueva implementación → Tipo: Aplicación web*. Ejecutar como: **yo**. Quién tiene acceso: **Cualquier usuario**. Copiar la dirección que termina en `/exec`.
6. **Conectar**: abrir la app → *Ajustes → Conexión*: tu nombre, la dirección y la clave. La primera vez se abre la bienvenida para armar rubros, medios de pago y saldos iniciales.
7. **Segundo dispositivo**: en *Ajustes → Personas y permisos* entrar con el PIN y tocar *Copiar link de invitación*; abrirlo en el otro celular o PC.
8. **Instalar en el celular**: en Chrome, menú ⋮ → *Agregar a la pantalla principal*.

## Actualizar el script

Pegar el `Code.gs` nuevo en el mismo proyecto → *Implementar → Gestionar implementaciones → ✏ → Versión: Nueva versión → Implementar*. **No** correr `setup` de nuevo ni crear otra implementación (cambiaría la dirección).

## Probar en la computadora

```bash
node dev/servidor.js          # http://127.0.0.1:8080  (URL de la API: http://127.0.0.1:8080/api, clave: prueba)
node dev/probar-contable.js   # pruebas de las reglas contables
```

El instructivo completo está dentro de la app (botón *Ayuda*).
