'use strict';

// ───────────────────────── Instructivo (la pantalla Ayuda), rehecho en 2.60.0 ─────────────────────────
//
// Pedido de la usuaria: la Ayuda era una pared de texto. Ahora los temas van por grupo; cada uno abre con lo esencial y el resto queda en
// preguntas plegadas. Reglas para escribir acá (español rioplatense):
//   - Una idea por renglón y frases cortas. Si una viñeta pasa de unas 45 palabras, partirla.
//   - Primero qué hacer; después, si hace falta, el porqué. Lo que se usa poco va en una pregunta (##).
//   - Cada dato se explica en un solo tema; desde los otros se enlaza con @id.
//   - Los nombres de botones y pantallas van en **negrita**, tal como se ven en la app.
// Marcas: "## " pregunta plegada · "1. " paso · "- " viñeta · "> " consejo · "! " cuidado · "= " criterio contable ·
//         "| a | b" fila de tabla · "@id" enlace a otro tema · lo demás, párrafo.

const INSTRUCTIVO = [
  { id: 'empezar', nombre: 'Empezar', temas: [
    { id: 'inicio', t: 'Primeros pasos', r: 'Qué es Hogareña y por dónde arrancar.', x: `
Hogareña lleva las cuentas de la casa: en qué gastan, cuánto tienen y cuánto deben. Vos contás qué pasó y la app arma la contabilidad sola.
1. La primera vez, la bienvenida te pide los nombres, los rubros, los medios de pago y el saldo de cada cuenta.
2. Cargá los movimientos a medida que pasan: @cargar
3. Anotá lo que hay que pagar, con su vencimiento: @facturas
4. A fin de mes, controlá los saldos contra el banco y cerrá el mes: @cierre
> ¿Ves un **?** al lado de un título? Tocalo: explica en pocas líneas para qué sirve esa parte.
## ¿Puedo volver a abrir la bienvenida?
Sí, desde **Ajustes › Datos**. Y todo lo que cargaste ahí se cambia después: @plan` },
    { id: 'conectar', t: 'Conectar un celular o una PC', r: 'Usar la app en otro dispositivo.', x: `
Lo más fácil es abrir el **link de invitación** en el dispositivo nuevo: queda conectado solo.
También podés completar a mano la dirección del script, la clave familiar y tu nombre en **Ajustes › Conexión**.
! El link lleva la clave familiar adentro. Mandalo solo en privado a quien use la app.
## Dice que el dispositivo no está conectado
Si arriba aparece **"Este dispositivo no está conectado a la planilla"** o **"no se pudo conectar"**, el problema es de ese navegador, no de la planilla. Abrí ahí mismo el link de invitación.
## ¿Dónde veo la dirección y la clave?
Una vez conectados quedan ocultas. Para verlas o cambiarlas hay que entrar con el PIN de administración.` },
    { id: 'personas', t: 'Personas y PIN', r: 'Quién cargó cada cosa y qué necesita permiso.', x: `
Las dos personas pueden cargar, editar y consultar. Cada movimiento guarda quién lo cargó.
Tu nombre está arriba a la derecha. Tocalo para:
- cambiarlo;
- entrar o salir de administración, con el PIN;
- **Salir**, para que otra persona use este dispositivo con su nombre.
## ¿Para qué se pide el PIN?
- Cerrar y reabrir meses o el ejercicio.
- Ver la clave familiar y el link de invitación.
- Cargar o corregir saldos iniciales y asientos manuales.
- Cambiar el código de una cuenta o vaciar los movimientos.
El PIN lo define la primera persona que escribe uno.
## ¿Quién borró o cambió algo?
En **Ajustes › Datos y respaldo**, tocá **Historial de cambios**. Ves qué se editó, borró, anuló o cerró, quién y cuándo, y cómo estaba antes.
Podés buscar por concepto, cuenta o número, y filtrar por persona o por tipo de cambio.
Lo que se carga por primera vez no aparece ahí: se ve en Movimientos.` },
    { id: 'pantalla', t: 'Moverse por la app', r: 'Cambiar de mes, ver el año, usar las listas, colores y aspecto.', x: `
- **Volver al inicio:** tocá el logo o el nombre Hogareña. Te lleva a la Planilla del mes de hoy, sin filtros.
- **Cambiar de mes:** usá las flechas ‹ › o tocá el nombre del mes para abrir el calendario. **Ir a este mes** vuelve al actual.
- **En el calendario:** un punto marca los meses con movimientos y un candado, los cerrados.
## Del resumen al detalle
Lo que lleva un **›** se puede tocar y te muestra de dónde sale.
| Un cuadro de Indicadores | La tarjeta o pantalla con el detalle
| Un aviso | Lo que hay que resolver: la factura, el resumen, la cuota
| Un gasto o rubro | Sus movimientos del mes
| Una cuenta | Su Mayor
Arriba aparece **‹ Volver a…**, que te deja en el mismo lugar. El botón **Atrás** del celular o del navegador hace lo mismo en toda la app; si hay un cartel abierto, primero lo cierra.
## Ver todo el año junto
En el calendario tocá **Ver todo 2026**. La Planilla, el Diario y el Mayor muestran de enero a diciembre (en el año en curso, hasta hoy), con los filtros y la descarga de siempre.
Es solo para consultar. Para cargar, corregir o conciliar, tocá **Volver al mes**.
**A pagar** tiene su propio filtro de mes y el **Balance** ya muestra 6 o 12 meses.
## Modo claro u oscuro
Se elige en **Ajustes › Aspecto**: según el sistema, siempre claro o siempre oscuro. Vale solo para ese dispositivo.
## Elegir de una lista escribiendo (PC)
En cualquier lista, parate encima y escribí algunas letras de cualquier parte del nombre. Se va filtrando.
| Enter | Elige la marcada
| Tab | Elige la marcada y pasa al campo siguiente
| ↑ y ↓ | Mueven la marca
| Esc | Cierra sin cambiar nada
No importan los acentos ni las mayúsculas. Con el mouse, un clic abre la lista completa. En el celular se usa la lista del teléfono.
## Actualizar la app
Cuando sale una versión nueva, aparece **Actualizar** resaltado: a la derecha de Ayuda en la PC, abajo a la izquierda en el celular. Tocalo: se recarga y te deja en la misma pantalla.
En la PC el ícono está siempre, por si querés buscar si hay algo nuevo. La versión que tenés figura abajo a la izquierda.
## Qué significa cada ícono
| ↘ naranja | Gasto
| ↗ azul | Ingreso
| ⇄ gris | Entre cuentas: transferencias, pagos de tarjeta y préstamos
| ✎ azul | Modificar
| 🗑 rojo | Borrar
| ⊘ naranja | Anular
| ↻ verde | Repetir
| ⧉ violeta | Clonar
| Botón amarillo | Pagar, confirmar un débito o registrar un pago
## Atajos de teclado en la PC
| N | Nuevo movimiento
| / | Ir al buscador
| Ctrl + Z | Deshacer
| Alt + ← y Alt + → | Mes anterior y siguiente
| Esc | Cerrar o cancelar` },
    { id: 'arranque', t: 'Empezar a registrar desde un mes', r: 'Arrancar con los saldos reales, sin cargar la historia.', x: `
Sirve para arrancar, por ejemplo, en diciembre sin cargar los meses anteriores. Pide el PIN y se puede deshacer.
1. Andá a **Ajustes › Datos y respaldo › Empezar a registrar desde un mes…**
2. Elegí el mes.
3. Poné el saldo real de cada cuenta al último día del mes anterior.
La app carga el día 1 un asiento de apertura. Así el mes arranca con los saldos reales y su resultado es solo lo de ese mes.
! Desde ahí no cargues nada con fecha anterior: ya está adentro del saldo inicial.
## ¿Qué saldo pongo en cada cuenta?
- **Bancos, billeteras y efectivo:** lo que había.
- **Tarjetas:** toda la deuda, o sea el último resumen, las cuotas que faltan y lo comprado después del cierre. Restá las devoluciones que falten acreditar.
- **Préstamos:** el capital que falta pagar.
- **Dólares y euros:** van aparte, con **⊕ Saldo inicial**. @saldoini
## Tarjetas: cargar por resumen (recomendado)
Si la tarjeta está en $ 0,00, tocá **Cargar por resumen** y copiá lo que se paga en cada uno:
- en el primero, el total del último resumen que cerró;
- en los siguientes, las cuotas a vencer de compras anteriores, sin compras nuevas.
Así **Tarjetas a pagar** coincide con tus resúmenes desde el primer mes. Lo que ya habías cargado antes en esa tarjeta deja de contar ahí, porque queda incluido.
## ¿Y las cuotas viejas?
No se cargan: ya están en la deuda inicial. Cuando llega cada resumen cargás solo el pago.
Las compras nuevas se cargan completas, en su fecha y con sus cuotas.
## ¿Se puede hacer de a una cuenta?
Sí: hoy la tarjeta, otro día el banco. Cada vez se agrega otro asiento de apertura, sin tocar los anteriores.
La columna **Según la app** ya incluye lo que cargaste antes. Si repetís el mismo saldo no se duplica, y si ponés otro se carga solo la diferencia.
## El asiento contable
= La apertura va contra 3.1 Saldos iniciales, por la diferencia entre el saldo real y el que la app ya tenía. Lo anterior queda en el patrimonio inicial, no en el resultado.
## Volver a empezar de cero
Si la carga quedó muy enredada: **Ajustes › Datos › 🧹 Vaciar los movimientos…** Te muestra cuánto hay y pide escribir VACIAR y el PIN.
- **Borra:** todos los asientos (también los saldos iniciales), las facturas a pagar y los cierres de mes.
- **Conserva:** el plan de cuentas, los instrumentos de pago, los atajos, el presupuesto, los cronogramas y las fechas de los resúmenes.
Antes de borrar guarda sola una copia de la planilla en Drive, en la carpeta "Hogareña respaldos", y lo anota en el Historial.
! No se puede deshacer desde la app: solo volviendo a esa copia.
Conviene descargar antes la Planilla o el Libro diario. Después corregí el plan, cargá los saldos, anotá las facturas y volvé a cargar los movimientos.` },
    { id: 'saldoini', t: 'Saldo inicial de una cuenta', r: 'Agregar una cuenta que ya tenía plata o deuda.', x: `
Una caja de ahorro vieja, un auto o una deuda anterior no son ingresos ni gastos de este mes. Se cargan como saldo inicial.
1. En **Ajustes**, abrí el menú **⋯** de la cuenta.
2. Tocá **⊕ Saldo inicial**.
3. Poné la fecha y el saldo. Pide el PIN.
Si el saldo era al revés (un descubierto, una deuda con saldo a favor), ponelo con signo menos.
En dólares o euros cargás el saldo en esa moneda y la cotización. La app calcula los pesos.
= Es un asiento de apertura contra 3.1 Saldos iniciales: el activo va al Debe y el pasivo, al Haber. Cambia el patrimonio, pero no el resultado del mes.` },
  ] },

  { id: 'cargar-g', nombre: 'Cargar', temas: [
    { id: 'cargar', t: 'Cargar un movimiento', r: 'Gastos, ingresos, transferencias y todo lo demás.', x: `
1. Elegí el tipo.
2. Completá el concepto, el monto y el medio de pago.
3. Tocá **Agregar**.
Si ya usaste ese concepto, la categoría y el medio se completan solos.
| Gasto | Algo que consumieron: el súper, la luz, la nafta
| Ingreso | Plata que ganaron: sueldo, reintegros
| Pago de tarjeta | Pagaste el resumen
| Transferencia | Plata que pasa entre cuentas de ustedes
| Préstamo | Pidieron, prestaron o devolvieron plata
En la PC cargás en la primera fila de la lista: @grilla. En el celular, con el botón **+**.
## Me equivoqué, ¿cómo lo corrijo?
- **Recién cargado:** tocá **Deshacer** en el aviso.
- **Editar:** doble clic en el movimiento. En el celular, tocalo.
- **Borrar:** 🗑.
Si el mes está cerrado, no se borra: se anula. @cierre
## Me pregunta algo antes de guardar
La app avisa cuando algo puede estar mal. Vos decidís: **Cancelar** para corregir o **Cargar igual**.
| Ya estaba cargado | Hay otro con la misma fecha y el mismo importe, o lo cargó la otra persona hasta 3 días antes o después
| Ya está en Facturas a pagar | El gasto se contó al anotar la factura. Pagala desde ahí: @facturas
| La fecha no llegó | Un movimiento se registra cuando pasa
| Queda en negativo | Puede ser otro medio de pago o faltar el saldo inicial: @arranque
## Me devolvieron una compra
Cargala como **Gasto** con el monto en negativo, tal como figura en el resumen: **−25.209,30**.
Baja ese gasto y vuelve la plata, o baja la deuda de la tarjeta. En la lista se ve con + y la palabra "devolución".
## Hacer cuentas en el monto
En cualquier importe escribí **=** y la cuenta. Al salir del campo queda el resultado.
| =2+3 | 5,00
| =1.500,50*3 | 4.501,50
| =(12.000+8.500)/2 | 10.250,00
| =1000*21% | 210,00
Podés usar + − * / ( ) y %. En el celular, si el teclado numérico no tiene = o +, cambiá al de letras.
## Usar el formulario
En la PC, elegí **Cargar en: Formulario** y tocá **＋ Nuevo movimiento** o la tecla **N**. En el celular siempre se usa el formulario.
- **Tab** pasa de campo y **Enter** agrega.
- **Guardar y otro** lo deja abierto, con el mismo tipo y fecha, para cargar varios seguidos.
- Para cerrarlo sin guardar: la ×, Esc o el mismo botón.
En el Diario y el Mayor el botón no aparece: tocá N o volvé a la Planilla.
## Apareció un aviso amarillo arriba del formulario
Lo completó la app, por ejemplo desde **Pagar cuota** o **Registrar pago**. Todavía no se guardó nada: revisalo y tocá **Agregar**, o **Descartar**.
## Cargar de un toque lo de siempre
Con **Guardar como atajo** la combinación queda como botón. Si además se repite todos los meses: @repiten` },
    { id: 'grilla', t: 'Cargar en la grilla (PC)', r: 'Escribir directo en la lista, como en una hoja de cálculo.', x: `
La primera fila de la Planilla es la de carga.
1. Escribí el concepto y tocá **Enter**: pasa al monto.
2. Escribí el monto y tocá **Enter**: agrega el movimiento y vuelve al concepto.
Para el siguiente quedan puestos el tipo, la fecha y el medio. **Tab** pasa de columna.
En las listas alcanza con escribir unas letras: @pantalla
Al bajar por la Planilla, los títulos y la fila de carga quedan siempre a la vista.
> El botón 🧹 deja la fila en blanco si vas a cargar algo distinto.
## Editar uno que ya está
Hacé doble clic en su fila o tocá ✎. **Enter** guarda y **Esc** lo deja como estaba.
El tipo no se puede cambiar: borralo y volvé a cargarlo.
## Rubro y categoría
Si elegís el rubro, la categoría muestra solo las de ese rubro. Si elegís la categoría, el rubro se completa solo.
## Lo que no entra en la fila
Para dólares o euros, intereses de una cuota, impuestos del resumen o el vencimiento de una factura, tocá **⋯** ("Más…"). Pasa lo que escribiste al formulario completo.
## Prefiero el formulario
Cambialo arriba de la lista, en **Cargar en: Grilla | Formulario**. Se recuerda en esa computadora. **Ticket** y **Dictar** abren siempre el formulario.` },
    { id: 'repiten', t: 'Movimientos que se repiten', r: 'Alquiler, expensas, sueldo: cargarlos una vez y confirmarlos cada mes.', x: `
1. Cargá el movimiento y tocá **Guardar como atajo**.
2. Marcá **Se repite todos los meses** y poné el día y el monto previsto.
3. Cada mes aparece en **A pagar › Para confirmar este mes**. Tocá **Cargar**, revisá el monto y tocá **Agregar**.
Nunca se carga solo. **Avisos** te recuerda los que vencen en 3 días o ya pasaron.
Para cambiarlo: **Ajustes › Atajos**, ✎.
## ¿Cómo sabe que ya lo cargué?
Busca en el mes un movimiento del mismo tipo, con las mismas cuentas y un concepto que empiece igual.
También lo da por cargado si anotaste una factura de esa categoría que vence en el mes.` },
    { id: 'qr', t: 'Tickets con QR', r: 'Leer la fecha y el monto con la cámara.', x: `
1. Tocá **Ticket** (en el celular, el botón del QR) y apuntá al código. Si no lo lee, usá **Desde una foto**.
2. Se completan la fecha y el monto. El comprobante y el CUIT quedan en las notas.
3. Revisá y tocá **Agregar**: nunca guarda solo.
## ¿Por qué no aparece el nombre del comercio?
Porque el QR de ARCA no lo trae. La primera vez escribí el concepto y elegí la categoría y el medio. La próxima, con el mismo comercio, se completan solos para las dos personas.
## Tickets en otra moneda y notas de crédito
Si el ticket está en otra moneda, se pasa a pesos con la cotización del ticket. Si es una nota de crédito, te avisa para que la cargues como devolución.` },
    { id: 'voz', t: 'Dictar por voz', r: 'Decirlo en vez de escribirlo.', x: `
Tocá **Dictar** o el micrófono y decí, por ejemplo: *"panadería 2.100 pesos con Mercado Pago ayer"*.
La app resalta lo que entendió: monto, categoría, medio y fecha. Revisalo, corregí lo que haga falta y confirmá.
Funciona en Chrome, en el celular y en la PC. No usa inteligencia artificial ni tiene costo.` },
    { id: 'sinconexion', t: 'Sin conexión', r: 'Qué pasa si no hay internet.', x: `
Podés seguir cargando. Los movimientos quedan guardados en el dispositivo y se mandan solos cuando vuelve internet. Arriba ves cuántos esperan.
Necesitan conexión: crear cuentas, anotar facturas, cerrar meses y hacer respaldos.` },
  ] },

  { id: 'buscar-g', nombre: 'Buscar y descargar', temas: [
    { id: 'buscar', t: 'Buscar y filtrar', r: 'Encontrar un movimiento o una factura.', x: `
Escribí en el buscador o elegí tipo, rubro, categoría, medio o persona. La lista cambia al instante.
Cada filtro puesto aparece como una etiqueta: la × lo quita y **Limpiar filtros** los quita todos.
> ¿No encontrás algo? Fijate si quedó un filtro puesto.
En el celular los filtros se abren con el botón **Filtros**, que dice cuántos tenés puestos.` },
    { id: 'ordenar', t: 'Ordenar las grillas', r: 'Por fecha, monto o cualquier columna.', x: `
Tocá el título de una columna:
- la primera vez ordena de menor a mayor (↑);
- la segunda, de mayor a menor (↓);
- la tercera vuelve al orden original.
Vale en toda la app, también en los informes. En **Facturas a pagar** el clic alterna solo ↑ y ↓.
## Ordenar por más de una columna
Mantené apretada **Shift** y tocá otro título. Un número al lado de la flecha dice la prioridad.
Por ejemplo: clic en **Categoría** y Shift + clic en **Monto** muestra cada categoría con sus montos ordenados.
Otro Shift + clic en la misma columna invierte su sentido, y el siguiente la saca. Un clic común vuelve a ordenar por una sola.
## Detalles
- Los totales y los títulos de sección no se mueven. Lo vacío queda al final.
- En el Diario cada asiento se mueve entero. Arranca del más nuevo al más viejo.
- El orden se mantiene mientras usás la app, aunque cambies de mes.
- En el celular la Planilla es una lista por día, sin títulos para ordenar.` },
    { id: 'descargar', t: 'Descargar a Excel', r: 'Bajar los movimientos o el Libro diario.', x: `
1. En **Movimientos** tocá **⬇ Descargar…** (también está en **Ajustes › Datos**).
2. Elegí desde y hasta qué mes, hasta 36.
3. Elegí qué bajar y el formato, Excel o CSV.
| Planilla | Los movimientos, con las columnas que ves en pantalla
| Libro diario | Cada asiento con sus líneas, Debe y Haber
Si hay filtros puestos, podés bajar solo lo que coincide.
Los informes del Balance y el plan de cuentas tienen su propio botón de descarga. Para tener todo el año en un solo archivo: @ejercicio` },
  ] },

  { id: 'pagar-g', nombre: 'Facturas, tarjetas y préstamos', temas: [
    { id: 'facturas', t: 'Facturas a pagar', r: 'Anotar lo que vence, pagarlo y ver qué falta.', x: `
Está en **Movimientos › A pagar**, junto con las tarjetas, las cuotas de préstamos y lo que falta confirmar. **Contraer todo** las pliega.
1. Tocá **＋ Anotar factura** y poné concepto, categoría, monto y vencimiento.
2. Cuando la pagás, tocá **Pagar** y elegí la fecha y con qué la pagaste.
Al anotarla se registra el gasto. Al pagarla se cancela la deuda, sin contar el gasto otra vez.
! El resumen de la tarjeta no se anota acá: la deuda ya se arma sola con cada compra. @tarjetas
## Qué muestra la grilla
Al entrar ves las que faltan pagar y vencen en el mes elegido arriba. Para ver también las pagadas, tocá **Limpiar filtros**.
- **Monto total** y **Mi parte** solo difieren en las facturas compartidas.
- **Medio de pago** es el previsto; en las pagadas, el que usaste de verdad.
- Las vencidas van en rojo. El pie suma lo que se ve.
- De las pagadas se muestran las que vencían desde hace dos meses.
El **número rojo** de la pestaña cuenta las facturas, los resúmenes de tarjeta y las cuotas de préstamos del mes, lo atrasado y lo que falta confirmar.
Además, **Avisos** te las recuerda 3 días antes.
## Los estados
| Pendiente | Todavía no venció
| Vencida | Pasó la fecha y no está pagada
| Débito a confirmar | Se paga sola y ya venció: falta tu confirmación
| Pagada | Ya registraste el pago
| La paga la otra persona | Es compartida y no la pagás vos
El filtro **Sin pagar** junta las pendientes y las vencidas.
## Débito automático
Al anotarla, tildá **Se paga sola por débito automático** y elegí la cuenta o tarjeta donde se debita.
El día del vencimiento queda como **Débito a confirmar**. Cuando lo veas en el extracto, tocá **Confirmar débito**, o **✓ Confirmar débitos** arriba para hacer todos juntos.
El pago queda con la fecha del vencimiento o, si ese mes está cerrado, con la de hoy.
No se confirma solo a propósito: el débito puede rebotar o venir por otro monto. Si cambió, corregilo antes con ✎.
Estas facturas llevan la etiqueta **débito aut.** y tienen su propio filtro.
## Pagué tarde y me cobraron recargo
Al pagar, ponelo en **Recargo por mora**. Va a intereses, en el mismo asiento.
## La pagué con tarjeta
Elegí la tarjeta al pagar. La deuda pasa a la tarjeta y entra en su resumen.
## Corregir o borrar
- Usá ✎ o 🗑 de esta lista, no los de la Planilla, para no desarmar la factura.
- **Deshacer o borrar el pago** la deja pendiente otra vez.
- **Borrar una sin pagar** borra también su gasto.
- **Si su gasto es de un mes cerrado**, se anula con un contraasiento de hoy. De esa factura solo podés cambiar el medio, el débito automático, la periodicidad y las notas.
## Me avisa que ya hay una parecida
Encontró otra de la misma categoría o concepto que vence en el mismo mes, aunque los filtros la oculten. Si es la misma, cancelá. Si es otra, confirmá.
## Tener varias cuentas a pagar
Cualquier cuenta del Pasivo que diga **"a pagar"** en el nombre sirve. Por ejemplo, "Cuotas de actividades a pagar". Creala en Ajustes y elegila al anotar.
Si no elegís ninguna, va a **Servicios e impuestos a pagar**, que se crea sola.
## ¿En qué mes cuenta el gasto?
En el mes del vencimiento, con fecha del día 1, aunque la pagues después.
= Al anotar: categoría (Debe) / cuenta a pagar (Haber). Al pagar: cuenta a pagar (Debe) / medio (Haber). En sentido estricto el gasto se devenga con la factura; se toma el mes del vencimiento, que en servicios e impuestos suele ser el mismo o el siguiente, para no pedirte otra fecha.
Si la pagás antes del día 1 de ese mes, hasta entonces figura como un anticipo: la cuenta a pagar queda con saldo a favor.` },
    { id: 'clonar', t: 'Facturas que se repiten', r: 'Anotar de una vez todas las del año.', x: `
1. Al anotar la factura, elegí en **Se repite** si es mensual, bimestral, trimestral o semestral.
2. Tocá ⧉ en la fila.
3. Revisá cada cuánto se repite, cuándo vence la primera nueva y los meses que se van a anotar. Confirmá.
Se anotan hasta diciembre. Desde la de diciembre, todo el año siguiente.
Cuando llega la factura real, corregí el monto con ✎.
## Clonar o eliminar varias juntas
Marcalas con la casilla; la del encabezado marca todas las que se ven. Arriba aparecen **Clonar seleccionadas** y **Eliminar seleccionadas**.
- **Al clonar** elegís la periodicidad de cada una o una misma para todas.
- **Al eliminar**, las pagadas no se tocan.
- Las dos acciones se pueden deshacer.
## ¿Puede duplicar facturas?
No. Saltea los meses que ya tienen esa factura y los cerrados. Si se corta a la mitad, volvé a tocarlo y completa lo que falta.
## ¿Y si es de un mes cerrado?
- **Clonar** se puede: las copias van solo a meses abiertos.
- **Eliminar** la anula con un contraasiento con fecha de hoy. El mes cerrado no cambia. Esas no vuelven con Deshacer.
## Repetir una sola vez
↻ abre una factura nueva con los mismos datos. Poné el vencimiento y cambiá el monto si hace falta.
## La misma factura vence varias veces en el mes
Al anotarla, tocá **＋ Agregar otro vencimiento** y poné cada fecha, y el monto si cambia. Se crea una factura por fecha. Sirve, por ejemplo, para las sesiones de psicología.
También aparece al modificar una pendiente: cada fecha que agregues crea otra factura igual.
## ¿En qué mes cuenta cada una?
= Una factura que cubre varios meses queda como gasto en el mes de su vencimiento. Anotarlas de antemano muestra los compromisos del año; el Estado patrimonial a una fecha incluye solo las de los meses hasta ese día.` },
    { id: 'compartidas', t: 'Gastos compartidos con otra persona', r: 'Facturas a medias, compensaciones y quién le debe a quién.', x: `
1. Al anotar la factura, tildá **Compartida** y poné el porcentaje que le toca a la otra persona.
2. Pagala como siempre, por el total.
3. A fin de mes mirá **Movimientos › Compensaciones**: dice cuánto falta devolver y quién.
Solo tu parte cuenta como gasto. La otra queda en la cuenta corriente con esa persona, que se crea sola la primera vez.
## La paga la otra persona
Anotala compartida y en **¿Quién la paga?** elegí **La otra persona**. Se registra tu parte como gasto y como deuda con ella. No te queda nada a pagar.
## Otros gastos entre ustedes
- **Pagó algo tuyo:** cargá un Gasto por tu parte, con la cuenta corriente como medio de pago.
- **Le compraste algo:** cargá una Transferencia de tu medio de pago a la cuenta corriente.
## Cómo leer las compensaciones
Arriba está el saldo: **Te tiene que devolver** o **Le tenés que devolver**. Abajo, de dónde sale:
| Te devuelve: impuestos y servicios | Su parte de las facturas compartidas cuyo rubro o categoría diga Impuestos, Servicios o Inmobiliario
| Te devuelve: otros gastos | Su parte de las demás facturas compartidas, como algo del súper, y lo que compraste por su cuenta
| Le devolvés | Lo que pagó por ustedes
Una factura compartida aparece al anotarla, esté pagada o no. Debajo del nombre está su categoría, que decide en qué parte va.
**Tocá un renglón** para ir a su origen y corregirlo. Con **‹ Volver a Compensaciones** regresás.
Al final ves el saldo anterior y el neto del mes. Se puede descargar a Excel.
Si mirás un mes anterior que ya se saldó, te lo dice.
## Registrar el reintegro
Hacelo cuando la plata ya se haya movido, para que el banco coincida con el extracto.
1. Tocá **Registrar el reintegro**. Se completa una Transferencia por el saldo; todavía no se guarda.
2. Elegí en qué cuenta entra la plata, o de cuál sale, y revisá la fecha.
3. Tocá **Agregar**. La cuenta corriente queda en cero.
¿Te devolvió solo una parte? Cambiá el monto antes de agregar: el resto pasa al mes siguiente como saldo anterior.
> Si lo cargás a mano, empezá el concepto con "Reintegro" para que se reconozca.
= Si te devuelven: banco (Debe) / cuenta corriente (Haber). Si devolvés vos, al revés. No es ingreso ni gasto: cada parte ya se registró al cargar las facturas.
## Este mes el reparto fue distinto
Cambiá el porcentaje de esa factura con ✎, o cargá la diferencia como Gasto o Transferencia contra la cuenta corriente.
## Marcar como compartida una ya pagada
Tocá ✎, tildá **Compartida** y guardá. El pago no cambia.
Si su gasto es de un mes cerrado no se puede. Corregilo hoy con un Gasto en **negativo** por la parte de la otra persona, en la misma categoría y con la cuenta corriente como medio de pago.
## El asiento contable
= La parte ajena no es un gasto de ustedes: es un crédito. Asiento: categoría, lo propio (Debe) + cuenta corriente, lo ajeno (Debe) / cuenta a pagar, el total (Haber). El saldo de la cuenta corriente dice quién le debe a quién.` },
    { id: 'tarjetas', t: 'Tarjetas de crédito', r: 'Compras, cuotas, resúmenes y pagos.', x: `
1. Cargá cada compra el día que la hacés, con la tarjeta como medio de pago.
2. Si es en cuotas, cargala una sola vez: el monto **total** y la cantidad de cuotas.
3. Cuando pagás el resumen, usá **💳 Registrar pago** en **Movimientos › A pagar › Tarjetas a pagar**.
El gasto cuenta completo en el mes de la compra. La plata sale cuando pagás.
## ¿En qué resumen entra una compra?
Hasta el día de cierre, entra en ese resumen. Después, en el siguiente. Las cuotas se reparten una por resumen.
Cada resumen se llama por el mes en que se paga. Si cierra el 27/12 y vence el 10/01, es **"A pagar en ene 27"**.
## Pagar el resumen
**Registrar pago** completa la tarjeta, lo que falta pagar y la fecha de vencimiento. Cambiá la fecha si pagaste otro día, elegí de qué cuenta sale y tocá **Agregar**.
Los sellos, IVA, comisiones e intereses del resumen van en el mismo movimiento, en el campo de impuestos.
Los pagos cancelan primero el resumen más viejo.
> Antes de pagar, compará con el resumen. Si trae algo que no cargaste, como una suscripción, cargalo como Gasto con esa tarjeta.
## Cargar las fechas de cierre y vencimiento
Cambian un poco cada mes. Tocá **📅 Cargar fechas de los resúmenes** en Tarjetas a pagar, o en el menú ⋯ de la tarjeta.
Los meses sin fecha usan el día fijo de la tarjeta y dicen "estimado".
## Controlar el resumen y sus cuotas
En Tarjetas a pagar, tocá un resumen: ves cada compra, qué cuota es ("cuota 3/6") y cuánto suman las cuotas, para compararlo con el de la tarjeta. El del mes que mirás se ve aunque ya esté pagado.
Las devoluciones se descuentan del resumen de su fecha.
## Lo que ya debía antes de usar la app
No lo cargues como gasto. Va en el saldo inicial de la tarjeta: @arranque
## ¿Cuánto debo en total?
En **Balance › Saldos de cuentas**. **Avisos** te recuerda los vencimientos y los resúmenes sin pagar.
## El asiento contable
= La compra: gasto (Debe) / tarjeta (Haber). El pago: tarjeta (Debe) + impuestos y cargos (Debe) / cuenta que paga (Haber). La deuda nace el día de la compra.` },
    { id: 'prestamos', t: 'Préstamos', r: 'Pedirlos, pagar las cuotas y ver cuánto falta.', x: `
1. Creá el préstamo: al cargar un movimiento de tipo Préstamo, elegí **＋ Nuevo préstamo…** en la lista.
2. Cargá una vez el **📅 Cronograma** del banco: vencimiento y monto de cada cuota.
3. Cada mes, en **Movimientos › A pagar › Cuotas de préstamos**, tocá **Pagar**, revisá y tocá **Agregar**.
En **Indicadores › Préstamos** está el detalle de cada uno, contraído. En el título ves cuánto falta pagar, la próxima cuota y un ⚠ si hay algo para revisar. **Expandir todo** los abre juntos.
Con el cronograma, la app separa sola el capital y los intereses.
! No cargues las cuotas por adelantado: se cargan recién cuando se pagan.
## Las opciones al cargar un préstamo
- Pedimos un préstamo: entra plata.
- Pagamos una cuota o devolvimos.
- Le prestamos plata a alguien.
- Nos devolvieron plata.
## El préstamo viene de antes
1. Tocá **⊕ Saldo inicial** y poné el capital que falta pagar.
2. En el cronograma cargá solo las cuotas que faltan.
3. En **Cuotas ya pagadas antes de estas** poné cuántas pagaron. Con 7 pagadas, la primera es la 8, como en el banco.
## Paso la plata a otra cuenta para que se debite
Al pagar la cuota, elegí la cuenta de origen en **¿Antes pasaste la plata desde otra cuenta?** Se cargan juntas la transferencia y la cuota, así la cuenta del préstamo queda en $ 0,00. La próxima vez ya aparece elegida.
## Controlar contra el banco
El cronograma muestra capital, intereses y total de cada cuota. **Mes por mes** compara lo pagado con el cronograma y marca con ⚠ lo que no coincide.
## Algo quedó mal cargado
Tocá **🗂 Movimientos** en el préstamo. Podés corregir o borrar cada uno, o borrar todos y **＋ Cargar de nuevo**. No toca el saldo inicial ni los meses cerrados, y se puede deshacer.
## ¿Es gasto?
Solo los intereses. El capital baja la deuda y en el Balance se ve aparte, debajo del resultado.
= Pago de una cuota: préstamo, el capital (Debe) + intereses, comisiones e impuestos (Debe) / cuenta que paga (Haber).` },
    { id: 'fondos', t: '¿Llegamos a fin de mes?', r: 'Si alcanza la plata para lo que falta pagar.', x: `
Está en **Indicadores**, mirando el mes de hoy. Toma lo disponible en efectivo, bancos y billeteras, suma lo que falta cobrar y resta lo que falta pagar.
Cuenta las facturas, los resúmenes de tarjeta, las cuotas de préstamos y los movimientos que se repiten.
Ves el total de cada parte. Tocá una para abrir el detalle; en **Disponible hoy**, cuánto hay en cada cuenta.
! Los gastos que no se repiten no están. Dejá un margen.
## Disponible hoy da negativo
Una cuenta de plata no puede tener menos que cero, salvo un banco en descubierto. Abrí el detalle y mirá cuál está en rojo: suele faltar su saldo inicial o un ingreso, o un pago salió de la cuenta equivocada.
## ¿Por qué no es igual al resultado del mes?
Porque mira la plata que entra y sale. Una compra con tarjeta es gasto de este mes, pero la plata sale cuando pagás el resumen.
## Las facturas compartidas
Figuran por el total en **Falta pagar**. Lo que te devuelve la otra persona está en **Falta cobrar**, ya descontado lo que le debés.` },
  ] },

  { id: 'cuentas-g', nombre: 'Cuentas', temas: [
    { id: 'plan', t: 'Rubros, categorías y cuentas', r: 'Armar y ordenar el plan de cuentas.', x: `
Está en **Ajustes › Rubros, categorías y cuentas**.
- **＋** agrega una cuenta.
- **Tocar el nombre** lo cambia.
- **⋯** abre las demás acciones, como dar de baja o eliminar.
| 1 Activo | Lo que tienen: plata, créditos, bienes
| 2 Pasivo | Lo que deben: tarjetas, préstamos, facturas
| 3 Patrimonio | Lo arma la app
| 4 Ingresos | De dónde viene la plata
| 5 Gastos | En qué se consume
Un **rubro** agrupa categorías. Los movimientos van siempre en la categoría.
## ¿Dar de baja o eliminar?
- **Dar de baja:** deja de ofrecerse al cargar y conserva todo lo cargado. Se puede volver a activar.
- **Eliminar:** si no tiene movimientos, se borra. Si tiene, elegís otra cuenta y los movimientos pasan a esa, junto con sus facturas, comercios, presupuesto, cronograma y fechas de resúmenes.
No se puede eliminar si tiene movimientos en meses cerrados.
Para encontrar las que están de baja, prendé **Mostrar dadas de baja**.
## ¿Qué dice la etiqueta junto al nombre?
Cuántos movimientos tuvo esa cuenta en toda la historia. **"sin uso"** es que nunca se usó y ★ marca las más usadas. En los rubros, "3 cuentas" es cuántas tiene adentro.
## Crear un rubro del Activo o del Pasivo
Usá **＋ Rubro del Activo** o **＋ Rubro del Pasivo**. Al agregarle cuentas elegís la clase (plata disponible, inversión, bien, préstamo, deuda o tarjeta), que define dónde aparece.
**＋ Préstamo**, **＋ Deuda a pagar** y **＋ Crédito a cobrar** ya proponen su rubro y lo crean si falta.
## Mover una cuenta a un rubro
- **Una cuenta suelta del Activo o del Pasivo:** ⋯ › **Meter en un rubro** (pide el PIN).
- **Categorías de Ingresos o Gastos:** ⋯ › **Pasar a otro rubro**. Para mover varias juntas, ⋯ en el rubro de destino › **Traer categorías de otros rubros**. Se mudan con sus movimientos, facturas y presupuesto (pide el PIN).
- **En los demás casos:** creá la cuenta en el rubro nuevo y eliminá la vieja eligiendo la nueva como reemplazo.
## Quedó un hueco en los códigos
En la cuenta que sigue, ⋯ › **Pasar al código…** (pide el PIN). No cambia montos ni fechas. No se puede si tiene movimientos en meses cerrados.
Mientras no haya movimientos los códigos se acomodan solos. Desde el primero quedan fijos.
Las cuentas 3.1, 4.9 y 5.9 llevan 🔒 porque las usa la app para los saldos iniciales y el arqueo. Por eso, después del 5.8 sigue el 5.10.
## Buscar, ordenar y descargar
- El buscador acepta el nombre o el código.
- Podés ordenar por código, de la A a la Z o a mano con ↑ ↓. Es solo cómo lo ves.
- **⬇ Descargar plan de cuentas** baja el plan completo a Excel.
## El orden en las listas para elegir
Siempre es alfabético, para encontrar rápido. Solo los meses van en orden de calendario.` },
    { id: 'instrumentos', t: 'Débito, transferencias y cuentas bancarias', r: 'Qué es una cuenta y qué es solo una forma de pago.', x: `
La regla: si **guarda plata**, es una cuenta. Si solo **mueve** la plata de otra cuenta, es un instrumento de pago.
| Cuentas | Caja de ahorro, cuenta corriente, billetera virtual, efectivo
| Instrumentos | Tarjeta de débito, débito automático, transferencia, CVU o alias
Una tarjeta prepaga es una cuenta si tiene saldo propio. Es un instrumento si usa el saldo de otra.
## Agregar un instrumento
1. En **Ajustes**, menú ⋯ de la cuenta › **💳 Instrumentos de pago**.
2. Poné el nombre, por ejemplo "T. Déb. Visa".
3. Elegí el tipo, o **＋ Agregar un tipo…** si no está.
Ahí mismo se cambian de nombre, se dan de baja o se eliminan. Los que tienen movimientos quedan de baja.
## Usarlo al cargar
En **Medio de pago** aparece debajo de su cuenta, con ↳. El saldo se mueve en la cuenta y el movimiento recuerda con qué pagaste. También podés filtrar por instrumento.
## Un servicio que se debita de la tarjeta de crédito
Agregá el instrumento en la tarjeta, por ejemplo "Débito automático Visa". Va siempre en la cuenta donde impacta: si se debita del banco, en el banco.
**Confirmar débito** lo usa solo si la cuenta tiene un único débito automático.
## Tenía una "cuenta" que era una tarjeta de débito
Eliminala con ⋯ › **Eliminar** y elegí la cuenta del banco como reemplazo. La app te pregunta si era un instrumento y lo crea con sus movimientos.
## Cambiar el instrumento de una factura ya pagada
Borrá el pago con 🗑, que deja la factura pendiente, y pagala de nuevo eligiéndolo.
## Varias cuentas en el mismo banco
Cada una es una cuenta aparte, porque tiene su saldo y su extracto: por ejemplo "Banco X CA $" y "Banco X CC $". La de dólares es otra, con moneda US$. En **Tipo de cuenta** indicás qué es.` },
    { id: 'creditos', t: 'Lo que les deben y lo que deben', r: 'Reintegros a cobrar, percepciones y deudas.', x: `
Un gasto o un ingreso cuenta en el mes que corresponde, aunque la plata se mueva después.
| Les deben | Ingreso, y en "Entra en" el crédito. Al cobrarlo, Transferencia del crédito al banco
| Deben | Gasto, con la deuda como medio de pago. Al pagarla, Transferencia del banco a la deuda
Se crean en Ajustes con **＋ Crédito a cobrar** y **＋ Deuda a pagar**. No suman al Disponible: tienen su propio grupo en **Saldos de cuentas**.
> Para facturas con vencimiento es más cómodo usar @facturas
## Percepciones de compras en dólares
Si las van a computar en Ganancias o Bienes Personales, o a pedir la devolución, no son un gasto: son un crédito con el fisco.
1. Creá el crédito **"Percepciones a recuperar"**.
2. En el **Pago de tarjeta**, elegilo como cuenta de los impuestos.
3. Cuando las recuperen, Transferencia de ese crédito al banco.
Si no las van a recuperar, cargalas como gasto de impuestos.
## Un crédito que quedó fuera de su rubro
Los créditos van dentro del rubro **Créditos**. Metelo con ⋯ › **Meter en un rubro**. Conviene que el rubro quede arriba de Bienes de uso, con **Orden a mano**.` },
    { id: 'dolares', t: 'Dólares y euros', r: 'Comprar, gastar y saber cuánto valen hoy.', x: `
1. Creá la cuenta en Ajustes (**＋ Medio de pago**) y elegí la **moneda**.
2. **Para comprar**, Transferencia de la cuenta en pesos a la de dólares.
3. **Para gastar**, un Gasto con esa cuenta como medio.
Ponés el monto en dólares y la cotización; los pesos se calculan solos. Corregí la cotización con la que te dieron de verdad.
! La moneda no se puede cambiar cuando la cuenta ya tiene movimientos.
## ¿Qué cotización usa?
El oficial del Banco Nación. En **Ajustes › Cotización** podés elegir MEP, blue o cargarla a mano.
## Actualizar el valor a fin de mes
Antes de cerrar, tocá **Balance › Revaluar US$ y €**. La diferencia queda como ganancia o pérdida del mes. Si te olvidás, la app te lo recuerda.
Si te equivocaste, borrá ese ajuste y volvé a revaluar.
= La contabilidad se lleva en pesos. La revaluación ajusta cada cuenta contra Diferencias de cambio, en Ingresos o en Gastos.` },
    { id: 'inversiones', t: 'Inversiones', r: 'Plazos fijos, fondos y acciones.', x: `
Creala en **Ajustes › 1 Activo › ＋ Inversión**, en pesos o en dólares.
| Poner plata | Transferencia del banco a la inversión
| Sacar plata | Transferencia de la inversión al banco
| Cobrar intereses | Ingreso, y en "Entra en" la inversión o el banco
| Cambió su valor | Indicadores › Inversiones › Actualizar valor
Ahí mismo ves cuánto pusiste, cuánto vale y el rendimiento.
Las inversiones no suman al Disponible: tienen su grupo en **Saldos de cuentas**.
= Los aportes y rescates no son gasto ni ingreso. El cambio de valor es ganancia o pérdida del mes, en Resultados de inversiones.` },
    { id: 'bienes', t: 'Auto, casa y otros bienes', r: 'Comprar algo que conservan no es un gasto.', x: `
Un auto o una casa siguen siendo de ustedes. La plata cambia de forma, pero el patrimonio no baja.
1. En **Ajustes › 1 Activo**, tocá **＋ Bien de uso (auto, casa)** y poné el nombre.
2. Cargá la compra como **Transferencia**, de la cuenta con la que pagaste al bien.
**Con un préstamo:** primero cargá el préstamo, que entra al banco, y después la transferencia al bien.
**Si ya lo tenían:** cargá su valor con @saldoini
## Lo había cargado como gasto
- **Mes abierto:** borrá el gasto y cargá la Transferencia con la misma fecha y monto.
- **Mes cerrado:** anulá el gasto con ⊘ y cargá la Transferencia, los dos con fecha de hoy. El mes cerrado no cambia.
## ¿Dónde lo veo?
En **Balance › Saldos de cuentas**, en el grupo Bienes de uso. No suma al Disponible, pero sí al Activo.
Si tenías una cuenta "Bienes" suelta y sin movimientos, la app ofrece convertirla en el grupo.
## Lo vendimos o lo entregamos en parte de pago
1. En **Ajustes › 1 Activo**, tocá ⋯ en el bien y elegí **Vender o dar de baja**.
2. Elegí qué pasó, la fecha y cuánto recibieron.
3. Mirá la vista previa y tocá **Cargar**.
Solo la **diferencia** con el valor registrado es ganancia o pérdida. El resto es un bien que se convirtió en plata.
| Entregado en parte de pago | Elegí el bien nuevo y el valor que te reconocieron. Lo que pagaste aparte va como Transferencia al bien nuevo
| Lo cobran después | Elegí un crédito a cobrar en lugar del banco
| Se perdió o lo regalaron | Todo su valor registrado es pérdida. Lo que pague el seguro se carga como Ingreso
Después, si no lo vas a usar más, dale de baja a la cuenta con ⋯ › **Dar de baja**.
! No lo cargues como Ingreso: contaría toda la venta como ganancia y el bien seguiría figurando.
= Lo recibido (Debe) + amortización acumulada (Debe) + pérdida (Debe) / bien, a valor de origen (Haber) + ganancia (Haber). Como la app no ajusta por inflación, si pasaron años la ganancia incluye el aumento general de precios.
## Amortización (opcional)
Un bien pierde valor con los años y ese desgaste es un gasto. En una casa se puede no llevarlo: los bienes quedan a su valor de compra y la app no lo pide.
Si querés llevarla:
1. Poné la **vida útil** en años al bien: por ejemplo 5 un auto, 50 una casa. Un terreno no se amortiza.
2. Cada mes, tocá **Balance › Amortizar bienes de uso**.
Si el bien ya venía amortizado, usá ⋯ › **＋ Crear su amortización acumulada** y cargale su saldo inicial.
= Método lineal: valor de origen ÷ vida útil en meses, con el mes de alta completo y sin pasar el valor de origen. Asiento: Amortizaciones (Debe) / Amortización acumulada del bien (Haber), regularizadora que resta del Activo.
## Dejar de amortizar
Con el mes abierto y en este orden:
1. En Ajustes, borrá la vida útil de cada bien.
2. En Movimientos, borrá los asientos de amortización y las aperturas "Saldo inicial de Amort. acum."
3. En Ajustes, eliminá las cuentas "Amort. acum." y el rubro Amortizaciones.` },
  ] },

  { id: 'numeros-g', nombre: 'Entender los números', temas: [
    { id: 'balance', t: 'Balance: ganancia o pérdida', r: 'Cuánto entró, cuánto salió y cuánto tienen.', x: `
**Ingresos menos gastos** es el resultado del mes: ganancia si da positivo, pérdida si da negativo.
Arriba ves el mes comparado con el anterior: ↑ subió, ↓ bajó. Si el mes anterior no tiene datos, no aparece. Abajo, cada rubro mes a mes. Tocá un rubro o un monto para ver sus movimientos.
En el celular, el período, las cuotas y los montos se cambian con el botón **Opciones**, que dice lo que tenés elegido.
## Estado patrimonial: cuánto tienen
Es lo que tienen (Activo) menos lo que deben (Pasivo). El resultado es el **patrimonio neto**.
= Patrimonio neto = saldos iniciales + resultados de meses anteriores + resultado del mes. Tiene que cuadrar siempre con el Balance.
## Corriente y no corriente
Separa por plazo, contando 12 meses desde la fecha del estado.
| Corriente | La plata, lo que les deben, las inversiones, las cuentas a pagar y las cuotas que vencen en 12 meses
| No corriente | El auto, la casa y las cuotas de préstamos o tarjetas que vencen después
**Capital corriente** es lo corriente que tienen menos lo corriente que deben. Si da negativo, van a necesitar los próximos ingresos para pagar lo que vence.
Para separar un préstamo hace falta su cronograma de cuotas. Sin él, va todo como corriente.
= De un préstamo se clasifica solo el capital: los intereses se registran al pagar cada cuota. Las inversiones van enteras como corrientes; si tienen un plazo fijo a más de un año, tenelo en cuenta.
## Tuve ganancia pero no tengo la plata
Es posible. El resultado no mira cuándo se mueve la plata: pueden haber pagado deuda, comprado un bien o invertido, que no son gastos. Para ver si alcanza: @fondos
## Las compras en cuotas
Arriba de la tabla elegís cómo verlas. **Completas** cuenta el gasto entero el mes de la compra, que es la vista contable. **Por cuota** lo reparte en los meses en que se paga. Solo cambia la vista.
## No veo un rubro o una cuenta
Lo que está en cero se oculta. Tocá **Mostrar rubros sin movimientos** para verlo.` },
    { id: 'informes', t: 'Informes contables', r: 'Sumas y saldos, resultados y evolución del patrimonio.', x: `
Están abajo en **Balance**. Llegan hasta el mes que mirás y se descargan a Excel.
| Sumas y saldos | Debe, Haber y saldo de cada cuenta desde el principio. Controla la partida doble: los totales tienen que ser iguales
| Estado de resultados | Ingresos y gastos desde enero, comparados con el mismo período del año anterior
| Evolución del patrimonio neto | Cómo pasó el patrimonio del 31/12 anterior a hoy
= Los resultados son lo devengado: incluyen diferencias de cambio y de arqueo y, si la llevan, la amortización. La evolución tiene que dar el mismo patrimonio neto que el Estado patrimonial. En una casa no hay aportes ni retiros: lo que se consume ya está en los gastos.` },
    { id: 'presupuesto', t: 'Presupuesto', r: 'Cuánto piensan gastar y cómo vienen.', x: `
1. En **Balance › Presupuesto** tocá **Cargar presupuesto**.
2. Poné cuánto piensan gastar en cada rubro o categoría y, si quieren, cuánto piensan cobrar.
**Copiar del mes anterior** repite los montos.
La tabla muestra cuánto queda o cuánto se pasaron. Los rubros pasados se marcan con una flecha ↑ y aparecen en **Avisos**. En **Indicadores** ves el total usado.` },
    { id: 'comparar', t: 'Comparar con el año anterior; fijos y variables', r: 'Qué subió y qué parte del gasto es fija.', x: `
**Indicadores › Contra el año anterior** compara, rubro por rubro, este mes con el mismo del año pasado. Si el año pasado no hubo nada, dice "nuevo".
**Indicadores › Gastos fijos y variables** muestra cuánto del gasto del mes es fijo. Tocá cada grupo para ver el detalle.
## Marcar un gasto como fijo
En Ajustes tocá el nombre de la categoría o el rubro y tildá **Gasto fijo**. Si marcás el rubro, vale para todas sus categorías.
Todo lo que no está marcado cuenta como variable.` },
    { id: 'inflacion', t: 'Inflación', r: 'Comparar meses sin que los precios confundan.', x: `
La app trae sola el índice de precios del INDEC.
- **Balance › Montos › "Pesos de…"** lleva todos los meses a pesos de uno mismo. **"Pesos de cada mes"** vuelve a los montos originales.
- **Indicadores › Inflación** muestra la del último mes, la de los últimos 12 y cuánto cambiaron tus gastos e ingresos descontándola.
- **Contra el año anterior** tiene una columna **Real**.
## Todavía no salió el dato del mes
El INDEC lo publica a mediados del mes siguiente. Mientras tanto se usa el último publicado, y dice "(último IPC)".
También podés cargar una estimación en **Ajustes › Inflación**. Cuando sale el oficial, se usa ese.` },
  ] },

  { id: 'control-g', nombre: 'Controlar y cerrar', temas: [
    { id: 'cierre', t: 'Cerrar el mes', r: 'Dejarlo firme y corregir después sin tocarlo.', x: `
1. Fijate que esté todo cargado.
2. Compará con el banco y las tarjetas: @conciliacion
3. Si tenés dólares o euros, revaluá: @dolares
4. Tocá **Cerrar mes** en **Balance**. La app te muestra lo que conviene revisar antes; tocá un renglón para ir a verlo.
5. Confirmá con el PIN.
❌ impide cerrar, ⚠️ conviene revisarlo e ℹ️ es solo para saber.
Un mes cerrado no se edita ni se borra, así los números que ya miraste no cambian.
## Corregir algo de un mes cerrado
Tocá ⊘ **Anular** en el movimiento. Se carga hoy un asiento igual pero al revés, y el original queda marcado "anulado". Después cargá el correcto, si hace falta.
= Es un contraasiento: mismas cuentas, con Debe y Haber invertidos, en un mes abierto. El período cerrado no se modifica y queda el rastro de la corrección. En un mes abierto, en cambio, borrar es corregir un borrador, y también queda en el Historial.
## Reabrir un mes
Es la excepción: se puede con el PIN y queda registrado. En **Ajustes › Cierres de mes** cada mes tiene un candado: ámbar es cerrado y verde, abierto. Tocarlo lo cambia.` },
    { id: 'conciliacion', t: 'Conciliar con el banco o la tarjeta', r: 'Encontrar lo que falta o está de más.', x: `
1. En **Movimientos › Mayor**, elegí la cuenta.
2. Tildá cada movimiento que figura en el extracto.
3. Lo que queda sin tildar falta en el extracto o está mal cargado. Lo que está en el extracto y no acá, cargalo.
## ¿Cuánta diferencia queda?
Tocá **Conciliar con el extracto** y poné el saldo real. Te dice si concilia o cuánto falta explicar. Se descarga a Excel.
= Saldo según libros, menos las entradas y más las salidas sin tildar, que el banco todavía no muestra, es igual al saldo según extracto.
## Importar el extracto
1. Bajá el archivo del home banking, en CSV o Excel (.xlsx). Si es .xls, guardalo antes como .xlsx.
2. En el Mayor de esa cuenta, tocá **⬆ Importar extracto**.
3. Revisá las columnas y elegí la cuenta de cada renglón nuevo.
Lo que ya estaba (mismo importe, hasta 4 días de diferencia) se concilia solo. Podés importar dos veces el mismo archivo sin duplicar.
Los meses cerrados no se tocan. Lo importado se corrige o borra como cualquier movimiento.
> En una tarjeta, dejá marcada **Las compras vienen en positivo**.
## No encuentro la diferencia
Puede ser una comisión, intereses o un débito automático sin cargar. Si no aparece, queda el arqueo: @arqueo` },
    { id: 'arqueo', t: 'Arqueo', r: 'Ajustar el saldo a lo que hay de verdad.', x: `
1. En **Balance**, tocá **Hacer arqueo**.
2. Poné el saldo real de cada cuenta: lo que dice el banco o lo que hay en la billetera.
3. Si no coincide, buscá primero qué falta. Si no aparece, tocá **Ajustar**.
Se carga un asiento por la diferencia. Los movimientos viejos no se tocan.
Las cuentas en dólares o euros se cuentan en su moneda.
## Dice "Falta el saldo inicial"
La cuenta da menos que cero, y eso no puede ser. Casi siempre falta lo que había cuando empezaste a registrar. Tocalo y cargalo: @arranque
Ajustarla lo metería como un ingreso de este mes que no existió.
= Faltante: 5.9 Diferencias de arqueo (Debe) / cuenta (Haber). Sobrante: cuenta (Debe) / 4.9 Diferencias de arqueo (Haber). En moneda extranjera, el faltante sale al costo de libros y el sobrante entra a la cotización del día.` },
    { id: 'control', t: 'Control de la contabilidad', r: 'La revisión que haría un contador.', x: `
En **Indicadores**, al lado de Avisos, la app revisa el mes elegido. Lo que conviene mirar va con ⚠️ y lo que está bien queda plegado abajo. No cambia nada sola.
| Avisos | Lo que hay que atender: vencimientos, presupuesto, gastos que subieron
| Control | Si los libros están bien
## ¿Qué revisa?
- Que cuadren sumas y saldos, el estado patrimonial y la evolución del patrimonio.
- Meses anteriores sin cerrar.
- Bancos o billeteras con saldo negativo y tarjetas con saldo a favor.
- Movimientos sin conciliar de hace más de 60 días.
- Que las facturas pendientes coincidan con la deuda.
- Revaluación y, si la llevan, amortización pendientes.
- Movimientos que esperan conexión y si el script está al día.` },
    { id: 'diario', t: 'Libro diario', r: 'Todos los asientos, en orden.', x: `
En **Movimientos › Diario** ves cada asiento del mes con su número, el Debe y el Haber.
Con 🗑 borrás un asiento, también los ajustes y arqueos. En un mes cerrado aparece ⊘, que lo anula.
Los asientos de apertura piden el PIN. Los del cierre del ejercicio se quitan solo reabriéndolo.
## Ver los asientos relacionados
Un botón como **🔗 Pago · N.º 77** indica que está vinculado con otro: una factura y su pago, o un asiento y su anulación. Tocalo para ver el circuito completo y si quedó cancelado.
Lo que no se vincula solo, como la transferencia previa a una cuota, no aparece.
## La numeración
Cada año empieza en el N.º 1 y sigue por fecha, sin huecos. Si cargás algo con fecha anterior, los siguientes se corren. Al cerrar el mes quedan definitivos.
Además, cada asiento tiene un número interno que nunca cambia y figura en el Historial. Lo ves dejando el mouse sobre el número y en el Libro diario descargado. El Historial está en **Ajustes › Datos y respaldo**.
## Asiento manual
Para lo que no entra en ningún tipo, como reclasificar un gasto o ajustar ejercicios anteriores: **＋ Asiento manual (con PIN)**.
Elegís cada cuenta y si va al Debe o al Haber. No deja guardar si no balancea.
> Para lo de todos los días usá los tipos de movimiento: arman el asiento solos.` },
    { id: 'mayor', t: 'Libro mayor', r: 'Los movimientos y el saldo de una sola cuenta.', x: `
En **Movimientos › Mayor**, elegí una cuenta de la lista. Ves cada movimiento con el saldo que va quedando.
Las cuentas están agrupadas en Activo, Pasivo, Patrimonio, Ingresos y Gastos. Tocá un grupo para abrirlo, o **Expandir todo**.
Desde acá también se controla contra el banco: @conciliacion` },
    { id: 'ejercicio', t: 'Cerrar el año (ejercicio)', r: 'El cierre contable y la carpeta con todos los informes.', x: `
El ejercicio es el año calendario.
1. Cerrá todos los meses del año, incluido diciembre.
2. En **Balance**, mirando diciembre, tocá **Cerrar el ejercicio**.
3. Revisá el control previo y confirmá con el PIN.
| ❌ | Impide cerrar: meses abiertos, el ejercicio anterior sin cerrar, algo que no cuadra o movimientos que esperan conexión
| ⚠️ | Conviene revisarlo: revaluación, saldos negativos, tarjetas a favor, sin conciliar y, si la llevan, amortización
| ℹ️ | Un recordatorio, como valuar las inversiones
## La carpeta del ejercicio
**📁 Carpeta del ejercicio** baja un solo Excel con una hoja por informe: carátula con los controles, plan de cuentas, situación patrimonial, resultados, evolución del patrimonio neto, sumas y saldos, Libro diario y Libro mayor.
Va del 1/1 al 31/12, o hasta hoy si el año está en curso.
## ¿Qué cambia después de cerrar?
Desde enero, ingresos y gastos arrancan en cero. El resultado del año queda en **Resultados no asignados**, en el Patrimonio.
Los informes de diciembre siguen mostrando los saldos antes del cierre. En el Mayor de diciembre sí ves el cierre, con saldo cero.
= Se cargan tres asientos. Al 31/12, la refundición de resultados contra Resultados no asignados y el cierre de las cuentas patrimoniales. Al 1/1, la apertura, que es el N.º 1 del ejercicio nuevo.
## Tengo que corregir algo del año cerrado
Lo habitual es anularlo con fecha de hoy, como en un mes cerrado.
Si hay que cambiar el año, **Reabrir el ejercicio** (con el PIN) quita los tres asientos. Después reabrís el mes, corregís y volvés a cerrar.` },
    { id: 'partida', t: 'La partida doble en un minuto', r: 'Por qué el Debe y el Haber siempre suman lo mismo.', x: `
Cada movimiento tiene dos lados por el mismo monto: de dónde sale y a dónde va.
| Pan en efectivo | Panadería (Debe) / Efectivo (Haber)
| Cobro del sueldo | Banco (Debe) / Ingresos (Haber)
| Compra con tarjeta | Categoría del gasto (Debe) / Tarjeta (Haber)
No tenés que elegir Debe o Haber: lo resuelve el tipo de movimiento. En el **Diario** lo ves armado.` },
  ] },
];

const TEMAS_AYUDA = INSTRUCTIVO.flatMap((g) => g.temas);

/** Marcas del instructivo → HTML. Los textos son de la app (no vienen de la planilla), igual se escapan. */
function htmlInstructivo(texto) {
  const e = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const linea = (s) => e(s)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\*(.+?)\*/g, '<i>$1</i>')
    .replace(/@([a-z]+)/g, (m, id) => {
      const t = TEMAS_AYUDA.find((x) => x.id === id);
      return t ? `<button type="button" class="enlace ay-ir" data-ir-tema="${id}">${e(t.t)} ›</button>` : m;
    });
  const CAJAS = { '> ': ['consejo', 'Consejo'], '! ': ['cuidado', 'Cuidado'], '= ': ['criterio', 'Criterio contable'] };
  const sale = [];
  let lista = ''; // etiqueta abierta: ol, ul o table
  let enPregunta = false;
  const cerrar = () => { if (lista) sale.push(lista === 'table' ? '</tbody></table>' : `</${lista}>`); lista = ''; };
  const abrir = (l) => { if (lista !== l) { cerrar(); sale.push(l === 'table' ? '<table class="ay-tabla"><tbody>' : `<${l}>`); lista = l; } };
  texto.trim().split('\n').forEach((s) => {
    if (s.startsWith('## ')) {
      cerrar();
      if (enPregunta) sale.push('</div></details>');
      sale.push(`<details class="ay-preg"><summary><span>${linea(s.slice(3))}</span></summary><div class="ay-cuerpo">`);
      enPregunta = true;
    } else if (/^\d\. /.test(s)) { abrir('ol'); sale.push(`<li>${linea(s.slice(3))}</li>`); }
    else if (s.startsWith('- ')) { abrir('ul'); sale.push(`<li>${linea(s.slice(2))}</li>`); }
    else if (s.startsWith('| ')) {
      abrir('table');
      const i = s.indexOf(' | ', 2);
      sale.push(`<tr><th scope="row">${linea(s.slice(2, i))}</th><td>${linea(s.slice(i + 3))}</td></tr>`);
    } else if (CAJAS[s.slice(0, 2)]) {
      cerrar();
      const [clase, titulo] = CAJAS[s.slice(0, 2)];
      sale.push(`<p class="ay-caja ay-${clase}"><b class="ay-rotulo">${titulo}</b> ${linea(s.slice(2))}</p>`);
    } else { cerrar(); sale.push(`<p>${linea(s)}</p>`); }
  });
  cerrar();
  if (enPregunta) sale.push('</div></details>');
  return sale.join('');
}

function dibujarInstructivo() {
  $('#ayuda-contenido').innerHTML = INSTRUCTIVO.map((g) => `<section class="ay-grupo" id="ay-g-${g.id}"><h2>${g.nombre}</h2>${g.temas.map((t) => `
    <details class="ay-tema" id="ay-${t.id}"><summary><span class="ay-titulo"><b>${t.t}</b><small>${t.r}</small></span></summary><div class="ay-cuerpo">${htmlInstructivo(t.x)}</div></details>`).join('')}</section>`).join('');
  $('#ayuda-indice').innerHTML = '<span class="ay-indice-t">Temas</span>' + INSTRUCTIVO.map((g) => `<button type="button" data-ir-grupo="${g.id}">${g.nombre}<span>${g.temas.length}</span></button>`).join('');
}

/** Abre un tema (y opcionalmente cierra los demás, para que la pantalla quede limpia) y lo lleva arriba. */
function irATema(id) {
  const d = $('#ay-' + id);
  if (!d) return;
  const buscar = $('#ayuda-buscar');
  if (buscar.value) { buscar.value = ''; buscarAyuda(); }
  $$('.ay-tema').forEach((x) => { x.open = x === d; });
  d.scrollIntoView({ block: 'start' });
  d.querySelector('summary').focus({ preventScroll: true });
}

/** Resalta las palabras buscadas. sinAcentos no cambia el largo de los textos del instructivo, así que las posiciones coinciden. */
function marcarAyuda(raiz, palabras) {
  const it = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
  const nodos = [];
  while (it.nextNode()) nodos.push(it.currentNode);
  nodos.forEach((n) => {
    const plano = sinAcentos(n.data);
    if (plano.length !== n.data.length) return;
    const tramos = [];
    palabras.forEach((p) => { for (let i = plano.indexOf(p); i >= 0; i = plano.indexOf(p, i + p.length)) tramos.push([i, i + p.length]); });
    tramos.sort((a, b) => b[0] - a[0]);
    let tope = Infinity;
    tramos.forEach(([a, b]) => {
      if (b > tope) return;
      const r = document.createRange();
      r.setStart(n, a); r.setEnd(n, b);
      r.surroundContents(document.createElement('mark'));
      tope = a;
    });
  });
}

/** Buscador: deja los temas que tienen todas las palabras, abre las preguntas que coinciden y resalta. */
function buscarAyuda() {
  const palabras = sinAcentos($('#ayuda-buscar').value.trim()).split(/\s+/).filter((p) => p.length > 1);
  const cont = $('#ayuda-contenido');
  cont.querySelectorAll('mark').forEach((m) => m.replaceWith(m.textContent));
  cont.normalize();
  const tiene = (el) => { const t = sinAcentos(el.textContent); return palabras.every((p) => t.includes(p)); };
  const temas = $$('.ay-tema');
  temas.forEach((d) => { d.hidden = palabras.length > 0 && !tiene(d); });
  const visibles = temas.filter((d) => !d.hidden);
  temas.forEach((d) => {
    d.open = palabras.length > 0 && visibles.length <= 3 && !d.hidden;
    const pregs = [...d.querySelectorAll('.ay-preg')];
    pregs.forEach((q) => { q.open = palabras.length > 0 && tiene(q); });
    if (palabras.length && !d.hidden) marcarAyuda(d, palabras);
  });
  $$('.ay-grupo').forEach((g) => { g.hidden = ![...g.querySelectorAll('.ay-tema')].some((d) => !d.hidden); });
  const n = $('#ayuda-resultado');
  n.hidden = !palabras.length;
  n.textContent = !palabras.length ? '' : visibles.length
    ? `${visibles.length} ${visibles.length === 1 ? 'tema habla' : 'temas hablan'} de eso.`
    : 'No encontré nada con esas palabras. Probá con una sola, por ejemplo "cuotas".';
}

document.addEventListener('DOMContentLoaded', () => {
  dibujarInstructivo();
  $('#ayuda-buscar').addEventListener('input', buscarAyuda);
  $('#v-ayuda').addEventListener('click', (e) => {
    const t = e.target.closest('[data-ir-tema]');
    if (t) { irATema(t.dataset.irTema); return; }
    const g = e.target.closest('[data-ir-grupo]');
    if (!g) return;
    if ($('#ayuda-buscar').value) { $('#ayuda-buscar').value = ''; buscarAyuda(); }
    $('#ay-g-' + g.dataset.irGrupo).scrollIntoView({ block: 'start' });
  });
});
