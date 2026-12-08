# Hogareña: contabilidad del hogar (contexto para Claude)

App web para PC y celular (Android) que lleva la contabilidad de la casa con **partida doble**: movimientos, libro diario, libro mayor, balance mensual, estado patrimonial, indicadores, cierre de mes, conciliación y arqueo. La usan **dos personas** sobre una misma planilla de Google Sheets. El README.md explica la instalación y el uso; este archivo es lo que hay que saber para **modificar** la app.

Se construye igual que **Provista** (repo `euge-skill-bit/Inventario`): misma técnica, mismas reglas de trabajo. Ante la duda sobre cómo resolver algo técnico (cola sin conexión, opId, simulador, service worker), mirar cómo lo hace Provista y copiar el patrón.

Plan completo: documento "Hogareña: plan de la app". Mockup de todas las pantallas: "Mockup Hogareña". Logo: `web/icons/` (icon.svg, icon-192.png, icon-512.png, logo-horizontal.svg).

## Reglas de trabajo (importante)

- **Idioma**: todo el texto visible y los comentarios en **español rioplatense** (vos, "tocá", "cargá"). Sin anglicismos innecesarios. Montos en pesos con formato argentino: `$ 48.199,00` (punto de miles, coma decimal), **siempre con dos decimales** en pantalla, aunque sean `,00`.
- **Gratis y simple de mantener**: la usuaria no tiene servidor propio ni quiere costos. No agregar dependencias de pago, bases de datos, servicios de IA ni build.
- **Vanilla JS, sin build, sin framework, sin npm.** Los archivos se sirven tal cual desde `web/`. La voz usa la Web Speech API del navegador (gratis, sin clave) y la interpretación es con reglas propias en `web/voz.js`.
- **En cada cambio de la app**: subir `VERSION` en `web/app.js` y el número de `CACHE` en `web/sw.js` (arrancan en `0.1.0` y `hogarena-v1`). Sin esto los celulares no se actualizan.
- **Si se toca `apps-script/Code.gs`**: subir `version` en `estado()` (arranca en **1**) y que la app avise si el script publicado es viejo (`VERSION_SCRIPT` en app.js y aviso `#aviso-script`). Después hay que **decirle a la usuaria que pegue el script**: ella lo hace a mano, no hay deploy automático. Verificar con ella que lo pegó antes de asumirlo.
- **Compatibilidad hacia atrás**: puede haber un dispositivo con app vieja y script nuevo (o al revés). Las columnas nuevas van **siempre al final** de `HOJAS[...].cols`; las hojas nuevas se crean solas (`hoja(k)`).
- **Datos reales**: la planilla tiene la contabilidad real de la casa. Nunca borrar ni pisar masivamente, nunca reescribir asientos existentes desde código; probar con `dev/servidor.js`.
- **No tocar Provista** (repo Inventario ni su planilla).
- Commits en español, descriptivos, con versión (ej. "Arqueo con asiento de ajuste (app 0.2.0, script v3)"). Se publica sola al pushear a `main`.

## Estructura

```
apps-script/Code.gs   Backend: Apps Script pegado a la planilla (doPost + ACCIONES)
apps-script/appsscript.json
web/index.html        Una sola página con pestañas (Movimientos, Balance, Indicadores, Ajustes) y diálogos
web/app.js            Lógica principal (secciones con "// ───")
web/contable.js       Reglas contables puras: armar asientos por tipo, saldos, mayor, balance, patrimonio
web/xlsx.js           Escritor mínimo de .xlsx (compensaciones), sin librerías
web/ticket.js         Tickets: `Ticket.leerQr` (QR fiscal de ARCA, lógica pura) y `Ticket.escanear` (cámara: BarcodeDetector + html5-qrcode de respaldo, patrón de Provista; también "Desde una foto")
web/voz.js            Dictado: Web Speech API + interpretación de la frase (monto, concepto, medio, fecha)
web/styles.css
web/sw.js             Service worker (cache de la app)
web/icons/            Logo e íconos de la PWA
dev/servidor.js       Servidor local que corre el MISMO Code.gs con una planilla simulada
.github/workflows/pages.yml  Publica web/ en GitHub Pages
```

Repo previsto: `euge-skill-bit/Hogarena` (sin ñ en el nombre), publicado en `https://euge-skill-bit.github.io/Hogarena/`. Tiene que ser **público** para que GitHub Pages sea gratis; los datos quedan en la planilla, no en el repo.

## Arquitectura

- **Cliente → script**: `POST` JSON con `Content-Type: text/plain` (evita el preflight CORS que Apps Script no soporta) a la URL `/exec`: `{ accion, datos, opId, clave, usuario }`. Respuesta `{ ok, ... }`.
- **Seguridad**: la "clave familiar" (propiedad `CLAVE`) valida cada pedido; la implementación es "Cualquier usuario". **PIN de administración**: propiedad `ADMIN_PIN` (acción `adminEntrar`; la primera persona que manda un PIN lo fija). Conexión, clave y link de invitación solo se ven con el PIN (`conexionBloqueada()`: con URL y clave cargadas y conectados; si falta algo o no conecta, se muestran para poder corregir). La sección Conexión arranca plegada si ya hay conexión.
- **Sesión** (desde 2.3.2, como Provista): arriba a la derecha el chip con la inicial y el nombre (`config.nombre`, por dispositivo); tocándolo, `#dlg-sesion` permite cambiar el nombre, entrar o salir de administración con el PIN (`adminEntrar`, PIN en sessionStorage) y "Salir" (borra el nombre y el PIN del dispositivo, no la conexión, y vuelve a pedir el nombre). Sin nombre, el diálogo se abre al iniciar y no se puede cerrar. No hay contraseñas por persona: la seguridad es la clave familiar.
- **Permisos (dos personas)**: Las dos personas cargan, editan y consultan. **Con PIN**: cerrar y reabrir meses, cambiar la conexión, borrar o editar asientos de un mes cerrado (en realidad se hace con asiento de ajuste). Cada acción con PIN explica qué pasa antes de confirmar.
- **Sin conexión**: las escrituras de movimientos (set `ENCOLABLES` en app.js: asientos, conciliar, atajos) se muestran al instante (`aplicarLocal`) y, sin internet, van a una cola en localStorage (`hog.cola`) que se reenvía en orden. Cada operación lleva `opId`; el script anota los ya aplicados (`leerPedidos/anotarPedido`, límite ~9 KB de propiedad) para **no duplicar al reintentar**. El `id` del asiento lo genera la app, así no hacen falta ids temporales. Cuentas, cierres y respaldo necesitan conexión. Arriba se ve cuántos movimientos esperan.
- **Carga por mes**: la planilla va a crecer año a año. El cliente pide los asientos **del mes que se mira** (acción `estado` con `{ mes }`) más un resumen de saldos por cuenta y por mes calculado en el script (`resumen`), no la planilla entera. Guardar en `hog.cache` por mes.
- **Toda acción nueva** requiere tocar: `ACCIONES` en Code.gs, el set `ENCOLABLES` (y `aplicarLocal`) en app.js si se puede hacer sin conexión, el simulador si hace falta, y subir `version`.
- **Concurrencia**: `LockService` en `doPost` (todo pedido es serial).
- **localStorage**: `hog.config` (url, clave, nombre); el PIN queda solo en sessionStorage (`hog.pin`), `hog.cache`, `hog.cola`, filtros y atajos de teclado **por dispositivo**.
- **Respaldo**: trigger mensual (día 1) creado por `setup` que copia la planilla a una carpeta de Drive (`Hogareña respaldos`). Botón "Respaldar ahora" en Ajustes.

## Hojas (definidas en `HOJAS`)

- **Cuentas**: plan de cuentas. `codigo, nombre, tipo, padre, uso, activa, cierre, vencimiento, orden, actualizado, usuario, fijo, moneda`. `uso` ∈ medio (plata disponible), tarjeta, prestamo, inversion (desde 2.1.0, script v7: plazos fijos, fondos, acciones; activo) o vacío. **Inversiones**: se aporta y retira con Transferencia, los intereses son Ingreso a la inversión y el cambio de valor de mercado es un ajuste (`C.lineasValuacion`) contra "Resultados de inversiones (ganancia)" en 4 o "(pérdida)" en 5, creadas por la app. `estado.inversiones` = `{ cuenta: { aportes, retiros } }` (transferencias y apertura); `C.rendimientoInversion` = valor − aportado. Se ve en Indicadores › Inversiones y en Saldos de cuentas (grupo propio, no suma al Disponible). `tipo` ∈ activo, pasivo, patrimonio, ingreso, gasto. `cierre`/`vencimiento` son días del mes, solo para tarjetas.
- **Asientos**: **una fila por línea de asiento**. `id, numero, linea, fecha, concepto, cuenta, debe, haber, tipo, cuotas, notas, usuario, conciliado, origen, creado, actualizado, vencimiento`. `vencimiento` = fecha de vencimiento de la factura (Imp-Serv), para las compensaciones. `tipo` ∈ gasto, ingreso, pago_tarjeta, transferencia, prestamo, apertura, ajuste, arqueo. `origen` ∈ manual, voz, ticket, atajo, sistema.
- **Cierres**: `mes (AAAA-MM), cerrado, usuario, fecha`.
- **Moneda extranjera** (desde 2.0.0, script v5): columna `moneda` al final de Cuentas ('' pesos, 'USD', 'EUR'; solo activo/pasivo con uso; no se cambia si la cuenta tiene movimientos) y `moneda, montoOrig, cotizacion` al final de Asientos, en las líneas de esas cuentas. **La partida doble sigue en pesos** (`debe`/`haber`); `C.anotarMoneda` marca las líneas y `C.aPesos` calcula pesos = monto × cotización. `estado.monedas` = `{ cuenta: { moneda, saldo, pesos } }` (saldo en la moneda y costo en pesos). Cotizaciones: acción `cotizaciones` (DolarAPI vía `UrlFetchApp`, caché 30 min, última buena en la propiedad `COTIZ`; si falla, la guardada) y `estado.cotizaciones`; configuración de la familia en `estado.config` (`cotizacion`: bolsa = MEP por defecto, oficial, blue o manual; `manual`: valores), acción `configGuardar`. `probarCotizaciones()` se corre una vez desde el editor para autorizar la conexión a internet. El simulador devuelve cotizaciones de ejemplo (`SIN_COTIZ=1` simula la falla). Cotización por defecto: **dólar oficial Banco Nación** (decisión de la usuaria), venta para valuar. Revaluación (decidido: suma al resultado del mes, contabilidad clásica): acción `revaluar` `{ fecha, cotizaciones: { USD, EUR } }` (script v6) arma un asiento `tipo = ajuste`, `origen = sistema`, que lleva cada cuenta a saldo en moneda × cotización contra "Diferencias de cambio (ganancia)" en 4 o "(pérdida)" en 5 (se crean solas); misma lógica en `C.lineasRevaluacion` (probada). Pantalla (2.0.2): Balance › "Revaluar US$ y €" (diálogo con fecha, cotización venta editable y vista previa con `C.lineasRevaluacion`); el script hace la cuenta definitiva. Avisos y "Cerrar mes" recuerdan revaluar si el mes no tiene un ajuste "Diferencia de cambio" (`revaluadoEn`).
- **Presupuesto** (desde 0.2.1, script v4): `mes, cuenta, monto, usuario, actualizado`. Una fila por mes y cuenta (rubro o categoría de gasto o ingreso). Acción `presupuestoGuardar` `{ mes, montos: { cuenta: monto } }` (0 borra). `estado.presupuesto` trae todas las filas. `C.presupuestoVsReal`: el rubro usa su propio monto o, si no tiene, la suma de sus categorías. Se ve en Balance › Presupuesto (con diálogo de carga y "Copiar del mes anterior"), en un tile de Indicadores y en Avisos (rubros pasados).
- **Cronogramas** (desde 2.3.0, script v10): `prestamo, cuota, vencimiento, monto, actualizado, usuario`. Cronograma de cuotas de un préstamo como lo da el banco (solo vencimiento y monto total). Acción `cronogramaGuardar` `{ prestamo, cuotas: [{ vencimiento, monto }] }` reemplaza las filas de ese préstamo (no toca asientos). `estado.cronogramas`. `C.amortizacion(prestado, montos)` separa capital e intereses con sistema francés (tasa implícita por bisección, la última cuota ajusta centavos) y `C.proximaCuota(tabla, devuelto)` da la próxima según el capital ya devuelto (`movPrestamo` suma Debe/Haber de toda la historia desde `resumen`). Se ve en Indicadores › Préstamos (capital pendiente, próxima cuota, "📅 Cronograma", "Pagar cuota N" que completa el formulario con capital, intereses y k/N) y en Avisos (cuota a 7 días o vencida). Menú ⋯ del préstamo en Ajustes › "Cronograma de cuotas".
- **Atajos**: `id, nombre, tipo, categoria, medio, concepto, orden` (`categoria` es la tarjeta o cuenta destino en pagos y transferencias).
- **Historial**: `fecha, accion, usuario, detalle` (lo que se borra o ajusta, para rastrear).
- Columnas de texto (`texto: [...]`) se fuerzan como texto: códigos de cuenta (`5.1.1` no tiene que convertirse en fecha ni número), `fecha`, `mes`, ids.

## Plan de cuentas codificado

| Código | Tipo | Ejemplos |
| --- | --- | --- |
| 1 | Activo | 1.1 Disponibilidades (1.1.1 Efectivo, 1.1.2 Cta. Banco, 1.1.3 Billetera virtual), 1.5 Préstamos dados |
| 2 | Pasivo | 2.1 Tarjetas de crédito (2.1.1 Visa, 2.1.2 Mastercard), 2.5 Préstamos recibidos |
| 3 | Patrimonio | 3.1 Saldos iniciales, 3.2 Resultados de meses anteriores |
| 4 | Ingresos | 4.1 Ingresos persona 1, 4.2 Ingresos persona 2, 4.3 Reintegros y promociones, 4.9 Diferencias de arqueo (sobrante) |
| 5 | Gastos | 5.1 Gtos Hogar, 5.2 Imp-Serv, 5.3 Transporte, 5.4 Educación, 5.5 Varios, 5.6 Intereses y comisiones, 5.9 Diferencias de arqueo (faltante) |

Rubro = primer nivel (`5.1 Gtos Hogar`), categoría = segundo nivel (`5.1.1 Super/Almacén`). La app asigna los códigos; los rubros y categorías los define la familia.

- **Numeración**: mientras la hoja Asientos está vacía, `renumerar()` rearma los códigos según el orden a mano (sin huecos, saltando los `.9` de primer nivel y las cuentas fijas) cada vez que se agrega, ordena (`cuentasOrdenar`) o elimina una cuenta. Desde el primer movimiento los códigos quedan fijos; lo nuevo toma el siguiente libre. El orden en pantalla (A–Z, por código o a mano; `hog.ordenCuentas` por dispositivo) es aparte. En Ajustes el plan de cuentas es un solo árbol a todo el ancho, de arriba abajo, con una caja plegable por cuenta de primer nivel (1 Activo, 2 Pasivo, 3 Patrimonio solo lectura y plegada de entrada, 4 Ingresos, 5 Gastos) con contador; cada fila lleva su código a la izquierda, el chip de movimientos (`usos` de `estado`, script v3: "sin uso", "N mov.", ★ el 20 % más usado; en grupos, la suma) y el menú ⋯ (Modificar / Dar de baja / Eliminar). Tocar el nombre lo modifica. Buscador por nombre o código e interruptor "Mostrar dadas de baja" (`hog.verBajas`); los grupos se pliegan tocando la flecha del código. Cada vez que se entra a Ajustes (`irA`) el plan arranca todo contraído (`contraerPlan`, estado en memoria, no se recuerda) y las secciones de Ajustes plegadas (Conexión abierta solo si no hay conexión); botones "Expandir todo" / "Contraer todo"; al buscar se despliega lo que coincide. Orden por defecto: por código. 4.9 y 5.9 no se muestran.
- **Baja** (⊘): `activa = no`, se oculta al cargar y conserva lo cargado. **Eliminar** (🗑, `cuentaBorrar`): sin movimientos se borra (con sus subcuentas); con movimientos exige `reemplazo` del mismo tipo y sin subcuentas, pasa las líneas a esa cuenta y deja rastro en Historial. Se rechaza si hay movimientos en meses cerrados o si es un rubro con categorías usadas.

## Reglas contables que no hay que romper

- **Partida doble siempre**: cada asiento tiene Σ debe = Σ haber, con al menos dos líneas. El script **rechaza** un asiento desbalanceado (no lo "arregla"). Montos con 2 decimales; comparar en centavos enteros para evitar errores de redondeo.
- **Convención clásica**: gasto y aumento de activo al Debe; ingreso, aumento de pasivo y patrimonio al Haber. La persona **nunca elige Debe o Haber**: elige el tipo y `contable.js` arma el asiento:
  - Gasto: categoría de gasto (D) / medio de pago (H). **Devolución** (desde 2.2.1): en Gasto e Ingreso el monto puede venir negativo; `armarLineas` invierte el asiento con montos positivos (gasto: medio D / categoría H; ingreso: categoría D / medio H) y `leerLineas` lo lee con monto negativo y `devolucion: true`. Nunca hay líneas negativas (el script las rechaza).
  - Ingreso: cuenta que recibe (D) / categoría de ingreso (H).
  - Pago de tarjeta: tarjeta (D) [+ impuestos del resumen 5.6 (D)] / cuenta que paga (H).
  - Transferencia: cuenta destino (D) / cuenta origen (H).
  - Préstamo (en el formulario "¿Qué pasó?": Pedimos un préstamo / Pagamos una cuota o devolvimos / Le prestamos plata a alguien / Nos devolvieron plata; "＋ Nuevo préstamo…" en la lista crea la cuenta del lado que corresponde sin ir a Ajustes). Préstamo dado: 1.5 Préstamos dados (D) / cuenta (H). Préstamo recibido: cuenta (D) / 2.5 (H). Las devoluciones, al revés. Desde 2.2.5 el préstamo lleva Cuotas (informativo: "12" al pedirlo, "3/12" al pagar) y la cuota pagada puede llevar intereses: préstamo (D, capital) + intereses 5.x (D) / cuenta (H, total); `leerLineas` lo lee con `impuestos`/`cuentaImpuestos`.
- **Tarjetas**: la compra va **completa en la fecha de compra** (el gasto cuenta ese mes), aunque sea en cuotas. El pago del resumen cancela el pasivo. Desde la 0.2.0, `cuotas` (cantidad, "3" o "1 de 3") y el cierre/vencimiento de la tarjeta se usan **solo para mostrar** qué hay que pagar en cada resumen (`C.resumenesTarjeta` en contable.js: compra hasta el día de cierre → resumen de ese mes, si no el siguiente; vence ese mes si el día de vencimiento es mayor al de cierre, si no el siguiente; cuotas repartidas en centavos, el resto en la primera; pagos FIFO al resumen más viejo; lo pendiente suma la deuda). El script v4 manda en `estado.tarjetas` las líneas de tarjetas de los últimos 18 meses (`desdeTarjetas`); lo anterior entra como "Saldo anterior" calculado con `resumen`. **Balance por cuota** (2.4.0, script v11, decisión de la usuaria: botón, no cambia la contabilidad): `estado.tarjetas` trae en cada compra en cuotas `gastos: [[cuenta, monto]]` y `C.gastosPorCuota` mueve el gasto del mes de la compra al mes de vencimiento de cada resumen (cuando se paga; decisión de la usuaria) (`repartirCuotasBalance`, botón "Compras completas / Por cuota", `hog.balanceCuotas`); Movimientos y Estado patrimonial siguen con la compra completa. Se ve en Indicadores › Tarjetas a pagar, en Avisos y (desde 2.2.2) en Movimientos › "Cuotas de este mes" (`renderCuotasMes`: cuotas de compras de meses anteriores en los resúmenes que cierran en el mes, solo informativo). La compra en cuotas se carga una vez con el monto total; "N", "1/N" y "k/N" reparten en N resúmenes desde el de la fecha de compra (qué hacer con "k/N", k>1, está pendiente de definir con la usuaria). Desde 2.0.1 (script v6) hay **fechas reales por resumen**: hoja `Resumenes` (`tarjeta, mes, cierre, vencimiento, actualizado, usuario`), acción `resumenGuardar` (las dos vacías borran la fila), `estado.resumenes`; `C.fechasResumen(t, mes)` usa la real o la estimada con el día fijo (`cierreEstimado`/`venceEstimado`) y `C.mesResumenDe(fecha, t)` asigna cada compra al primer resumen que cierra en esa fecha o después. Fechas de tarjetas en pantalla como dd/mm/aa (`fechaDMA`); en el árbol de Ajustes se ve el cierre y vto del resumen abierto hoy. Diálogo "Fechas de los resúmenes" desde Tarjetas a pagar o el menú ⋯ de la tarjeta. Cada resumen (salvo los de cuotas futuras) tiene "💳 Registrar pago" (`pagarResumen`): abre Pago de tarjeta con la tarjeta, lo pendiente y la fecha de vencimiento editable.
- **Asiento de apertura**: al empezar, cuentas de activo y pasivo con su saldo contra 3.1 Saldos iniciales. Es el asiento n.º 1; se edita solo con PIN mientras el primer mes esté abierto.
- **Cierre de mes**: un mes cerrado (hoja Cierres) **no admite altas, ediciones ni borrados** con fecha en ese mes; el script lo valida, no solo la app. Las correcciones van en el mes abierto como asiento `tipo = ajuste` que referencia al original en `notas`. Reabrir requiere PIN y queda en Historial. Al cerrar, el resultado del mes se considera parte de 3.2 Resultados de meses anteriores (se calcula, no se genera un asiento de refundición en la 0.1).
- **Nunca pisar un asiento**: editar un movimiento de un mes abierto reemplaza sus líneas y anota el antes/después en Historial. Borrar también deja rastro en Historial.
- **Conciliación**: `conciliado` es por línea y solo cambia la marca, no los montos. Se tilda desde el libro mayor de la cuenta.
- **Arqueo**: se carga el saldo real de cada cuenta; la diferencia contra el saldo calculado se ajusta con un asiento `tipo = arqueo`: faltante → 5.9 (D) / cuenta (H); sobrante → cuenta (D) / 4.9 (H). Nunca modifica asientos viejos.
- **Balance**: ingresos y gastos por rubro y mes; resultado del mes = ingresos − gastos ("Saldo mensual"); saldo acumulado.
- **Estado patrimonial**: Activo − Pasivo = Patrimonio neto = 3.1 Saldos iniciales + Resultados de meses anteriores + Resultado del mes. **Tiene que cuadrar** con el Balance: si no cuadra hay un bug. Ganancia en azul con +, pérdida en rojo con −.
- **Libro mayor**: saldo inicial (acumulado hasta el día anterior al período) + movimientos con saldo corrido. En pasivos el saldo se muestra como "a pagar" (positivo).
- **Numeración**: `numero` de asiento correlativo, lo asigna el script (no el cliente) dentro del lock.

## Pantallas (ver el mockup)

- **Movimientos**: en la PC una sola pantalla para cargar y consultar, como la planilla. Tipo elegido arriba (Gasto / Ingreso / Pago de tarjeta / Transferencia / Préstamo), primera fila de la tabla = carga (Tab, Enter), conceptos que recuerdan rubro, categoría y medio, atajos de un toque, Dictar. Filtros + botón Buscar + chips de filtros aplicados con ×. Vistas **Planilla / Diario / Mayor**. Montos con signo y color (− gasto, + ingreso, ⇄ entre cuentas; el color nunca va solo). "Guardado · Deshacer". Después de guardar (alta, edición o dictado) el formulario queda vacío (`limpiarForm`): se conservan solo el tipo y la fecha, y el cursor vuelve al concepto. En el celular: lista por día + botón "+" (formulario) + micrófono.
- **Balance**: rubros × meses, columna y encabezado fijos, mes actual resaltado. Tocar un rubro o monto abre Movimientos filtrado por ese rubro y mes, con "Volver al Balance". Saldos de cuentas, estado patrimonial, arqueo, "Cerrar mes".
- **Indicadores** (desde 0.2.2 también "Contra el año anterior" con `C.comparacionAnual` y "Gastos fijos y variables" con `C.fijosVariables`: una cuenta de gasto es fija si ella o su rubro tienen `fijo = 'si'`, casilla "Gasto fijo" en el diálogo de cuenta; en el árbol de Ajustes las fijas llevan la etiqueta "fijo" y las tarjetas "cierre N · vto N" o qué día falta): número principal (saldo del mes), tasa de ahorro, gasto por día, variación mensual, tarjetas a pagar, proyección, ingresos vs gastos 12 meses, gasto por categoría, avisos.
- **Ajustes**: secciones plegables (plan de cuentas, medios de pago, personas y permisos, carga, cierres, datos y respaldo, conexión).
- **Descargar compensaciones (.xlsx)**: botón en Movimientos. Toma el **mes filtrado** y el rubro **5.2 Imp-Serv** y arma un .xlsx con tres columnas: `Vencimiento` (dd/mm/aaaa), `IMPUESTOS / SERVICIOS` y `Valor factura`. El vencimiento sale de la columna `vencimiento` de Asientos (al final de la hoja), que se carga en el formulario: el campo "Vencimiento" aparece solo si la categoría es de Imp-Serv. Si hubo más de un pago en el mes se usa el vencimiento más reciente. Una fila por categoría de Imp-Serv, en el orden a mano de Ajustes (el que pide la oficina donde se presentan). Valor = suma del Debe de esa categoría en el mes; sin pagos queda vacío y se avisa antes de descargar. Nombre: `compensaciones-AAAA-MM.xlsx`. El .xlsx se genera en el navegador con `web/xlsx.js`, un escritor propio mínimo (zip sin compresión + CRC32 + XML de SpreadsheetML, montos como número con formato `"$" #,##0.00`), sin librerías externas. Los nombres reales de impuestos y cuentas de la familia viven solo en su planilla: no ponerlos en el repo (es público).
- **Instructivo**: botón "Ayuda" arriba; 12 temas con buscador. **Al cambiar cómo funciona algo, actualizar el instructivo** en el mismo commit.
- **Primera vez**: asistente de 4 pasos (ustedes, rubros, medios de pago, saldos iniciales) y pantallas vacías con guía.
- **Encabezado**: logo, selector de mes con candado (abierto/cerrado) igual en todas las pestañas. Desde 2.0.3, tocar el nombre del mes abre `#selector-meses` (año con ‹ › y grilla 4×3; elegido resaltado, actual con borde, cerrados con 🔒, punto en los meses con movimientos según `resumen`, más de 3 meses adelante atenuados; "Ir a este mes"; flechas del teclado, Enter, Esc). En el celular es una hoja desde abajo con fondo. Alt+← / Alt+→ cambian de mes fuera de los campos.
- **Accesibilidad**: toques de 44 px mínimo, textos de 13 px o más en el celular, contraste 4,5:1, elementos reales (`button`, `a`, `label`).
- **Teclado en la PC**: N nuevo, / buscar, Ctrl+Z deshacer.

## Voz

- `SpeechRecognition` con `lang = 'es-AR'`. Si el navegador no lo tiene (Firefox), el botón Dictar no se muestra.
- Interpretación con reglas: monto (números y palabras: "dos mil cien", "2.100", "2100 pesos"), concepto/categoría (coincidencia con conceptos y categorías ya usados, sin acentos ni mayúsculas), medio de pago ("con la Visa", "con Mercado Pago", "en efectivo"), fecha ("hoy", "ayer", "el viernes", "el 3").
- **Siempre** muestra el asiento armado con lo entendido resaltado y pide confirmar; cada dato se toca para corregir. Nunca guarda solo. `origen = voz`.

## Probar

```bash
node dev/servidor.js     # sirve la app y simula la planilla con el mismo Code.gs
```

- Conexión en Ajustes: URL `http://127.0.0.1:8080/api`, clave `prueba`. Datos en `dev/datos-prueba.json` (ignorado por git; borrarlo para empezar de cero).
- En el navegador integrado de Claude `localhost` está bloqueado: usar `http://127.0.0.1:8080`, y **borrar el service worker y los caches antes** de recargar, si no sirve la versión vieja.
- No hay test suite automatizada para la interfaz. `web/contable.js` es lógica pura: probarla con `node dev/probar-contable.js` (asientos por tipo, balanceo, mayor, balance y patrimonio que cuadran, cierre, arqueo).
- Al tocar carga, cola o cierre, probar: alta, edición, deshacer, offline → online, reintento duplicado, intento de editar un mes cerrado, y que Balance y Estado patrimonial sigan cuadrando.

## Publicar y actualizar

- **App**: `git push` a `main` → el workflow publica `web/` en GitHub Pages. Si falla un deploy, reintentar con `workflow_dispatch`; **no** usar `gh run rerun --failed` (duplica el artifact).
- **Script**: la usuaria pega `Code.gs` en el **mismo** proyecto de Apps Script (*Hogareña API*) → *Implementar → Administrar implementaciones → ✏ → Nueva versión*. **No** correr `setup` de nuevo ni hacer "Nueva implementación" (cambiaría la URL, o crearía otra clave).
- **Primera instalación**: planilla nueva → Extensiones → Apps Script → pegar `Code.gs` → correr `setup` (crea hojas, clave familiar y trigger de respaldo) → Implementar como app web ("Cualquier usuario") → pegar la URL en Ajustes.

## Versiones

- **0.1**: planilla y plan de cuentas codificado, asiento de apertura, Movimientos (PC y celular), voz, libro diario, libro mayor con conciliación, Balance con estado patrimonial (ganancia/pérdida) y arqueo con ajuste, descarga de compensaciones en .xlsx, Indicadores básicos, cierre mensual, respaldo, Ajustes, Instructivo, bienvenida, clave familiar y PIN, sin conexión.
- **0.2**: lector del QR fiscal de ARCA en tickets (reusar el lector de Provista), vencimientos y cuotas por tarjeta según cierre, presupuesto contra real, comparación con el mismo mes del año anterior, gastos fijos contra variables.
- **2**: registro de inversiones (plazos fijos, fondos, acciones y rendimiento), moneda extranjera (USD y €) con cotización, comparación por inflación. Hecho en 2.0.0–2.2.0. **Inflación (2.2.0, script v8)**: acción `inflacion` trae el IPC nivel general nacional del INDEC por la API de Series de Tiempo de datos.gob.ar (serie `148.3_INIVELNAL_DICI_M_26`, base dic-2016 = 100) con caché de 12 h y último bueno en la propiedad `IPC`; `estado.ipc` = `{ fuente, actualizado, serie: { 'AAAA-MM': índice } }`; los meses que el INDEC todavía no publicó se cargan a mano en Ajustes (`config.ipcManual`, % mensual, acción `configGuardar`). `C.indicesIPC`, `C.enPesosDe`, `C.inflacionMensual/Entre`, `C.variacionReal`. Se ve en Balance ("Pesos de cada mes" / "Pesos de <mes>"), Indicadores › Inflación y la columna "Real" de "Contra el año anterior". `probarInflacion()` comprueba la fuente desde el editor. **La fuente no se pudo probar desde la PC de desarrollo** (la red estaba bloqueada): verificar con `probarInflacion` al pegar el script; si la serie cambia de id, actualizar `URL_IPC`.

## Estado

Versiones 0.2 y 2 publicadas (app 2.4.2, `CACHE` hogarena-v41, script v11). Repo `euge-skill-bit/Hogarena`, público con Pages activo. Se trabaja en la carpeta local de la usuaria y se sube a GitHub desde ahí. Cotizaciones: DolarAPI (oficial BNA por defecto), probadas desde el script real el 7/12/2026. IPC: datos.gob.ar y, si falla (dio 521 desde Apps Script), ArgentinaDatos (`FUENTES_IPC`). El manifiesto de la usuaria tiene `oauthScopes` explícitos (spreadsheets, drive, script.scriptapp, script.external_request): si el script usa un servicio nuevo, hay que pedirle que agregue el scope. Script v10 pegado (cargó un cronograma real el 7/12); falta que pegue la v11 (gastos de las compras en cuotas en `estado.tarjetas`). Pendiente: probar con la planilla real y el lector de QR con un ticket real; (login hecho en 2.3.2, ver Sesión).
