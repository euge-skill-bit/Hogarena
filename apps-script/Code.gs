/**
 * Hogareña — API en Google Apps Script.
 *
 * Este script va "pegado" a una planilla de Google Sheets (Extensiones → Apps Script).
 * La planilla es la base de datos de la contabilidad del hogar y la app web le habla
 * a este script por HTTPS.
 *
 * Primera vez: ejecutar la función `setup` desde el editor.
 */

const HOJAS = {
  // Plan de cuentas. `codigo` define el árbol: 1 Activo, 2 Pasivo, 3 Patrimonio, 4 Ingresos, 5 Gastos.
  // `uso`: medio (plata disponible), tarjeta, prestamo o vacío.
  cuentas: {
    nombre: 'Cuentas',
    // `fijo`: 'si' en las categorías de gasto fijo (alquiler, expensas…); se agregó al final en el script v4.
    // `moneda` (script v5): '' = pesos; 'USD' o 'EUR' para cuentas en moneda extranjera.
    // `vida` (script v16): vida útil en años de un bien de uso. `regulariza`: en la amortización acumulada, el código del bien.
    // `clase` (script v31, pedido de la usuaria contadora): en las cuentas de plata disponible, qué cuenta es
    // (caja de ahorro, cuenta corriente, billetera, efectivo…); la moneda va aparte.
    cols: ['codigo', 'nombre', 'tipo', 'padre', 'uso', 'activa', 'cierre', 'vencimiento', 'orden', 'actualizado', 'usuario', 'fijo', 'moneda', 'vida', 'regulariza', 'clase'],
    texto: ['codigo', 'nombre', 'tipo', 'padre', 'uso', 'activa', 'fijo', 'moneda', 'regulariza', 'clase'],
  },
  // Una fila por línea de asiento. Todas las líneas de un asiento comparten `id` y `numero`.
  asientos: {
    nombre: 'Asientos',
    cols: ['id', 'numero', 'linea', 'fecha', 'concepto', 'cuenta', 'debe', 'haber', 'tipo', 'cuotas',
      'notas', 'usuario', 'conciliado', 'origen', 'creado', 'actualizado', 'vencimiento', 'moneda', 'montoOrig', 'cotizacion', 'anula', 'instrumento'],
    // `vencimiento`: fecha de vencimiento de la factura (impuestos y servicios), para las compensaciones.
    // `moneda`, `montoOrig`, `cotizacion` (script v5): en las líneas de cuentas en moneda extranjera, el monto en esa
    // moneda y la cotización usada. `debe`/`haber` siguen siempre en pesos (la partida doble se hace en pesos).
    // `anula` (script v15): en un contraasiento, el id del asiento que deja sin efecto (el original no se toca).
    // `instrumento` (script v26): en la línea de la cuenta bancaria, el id del instrumento con que se pagó (tarjeta de
    // débito, débito automático…). Es solo informativo: el asiento va siempre contra la cuenta.
    texto: ['id', 'fecha', 'concepto', 'cuenta', 'tipo', 'cuotas', 'notas', 'usuario', 'conciliado', 'origen', 'vencimiento', 'moneda', 'anula', 'instrumento'],
  },
  cierres: {
    nombre: 'Cierres',
    cols: ['mes', 'cerrado', 'usuario', 'fecha'],
    texto: ['mes', 'cerrado'],
  },
  atajos: {
    nombre: 'Atajos',
    // `monto` y `dia` (script v16): movimiento que se repite todos los meses ese día (alquiler, sueldo, débitos).
    cols: ['id', 'nombre', 'tipo', 'categoria', 'medio', 'concepto', 'orden', 'monto', 'dia'],
    texto: ['id', 'nombre', 'tipo', 'categoria', 'medio', 'concepto'],
  },
  // Presupuesto mensual por cuenta (rubro o categoría de gasto o ingreso). Una fila por mes y cuenta.
  presupuesto: {
    nombre: 'Presupuesto',
    cols: ['mes', 'cuenta', 'monto', 'usuario', 'actualizado'],
    texto: ['mes', 'cuenta'],
  },
  // Fechas reales de cada resumen de tarjeta (script v6): cierre y vencimiento como figuran en el resumen.
  // Los meses sin fila usan el día fijo de la tarjeta (Cuentas.cierre / vencimiento) como estimado.
  resumenes: {
    nombre: 'Resumenes',
    cols: ['tarjeta', 'mes', 'cierre', 'vencimiento', 'actualizado', 'usuario'],
    texto: ['tarjeta', 'mes', 'cierre', 'vencimiento'],
  },
  // Cronograma de cuotas de un préstamo (script v10): vencimiento y monto total de cada cuota, como lo da el banco.
  // No es contabilidad: solo sirve para mostrar la próxima cuota y completar el formulario al pagar.
  cronogramas: {
    nombre: 'Cronogramas',
    cols: ['prestamo', 'cuota', 'vencimiento', 'monto', 'actualizado', 'usuario'],
    texto: ['prestamo', 'vencimiento'],
  },
  // Comercios ya cargados con ticket (script v12): por CUIT, el concepto, la categoría y el medio de la última vez.
  // Lo comparten las dos personas, para que el ticket complete solo aunque lo haya escaneado la otra.
  comercios: {
    nombre: 'Comercios',
    cols: ['cuit', 'concepto', 'categoria', 'medio', 'actualizado', 'usuario'],
    texto: ['cuit', 'categoria', 'medio'],
  },
  // Facturas a pagar (script v17; devengado desde v18, decisión de la usuaria). Al anotar la factura se carga el gasto
  // con la fecha de la factura contra "Servicios e impuestos a pagar" (pasivo, uso deuda): `asiento` = id de ese
  // asiento y `fecha` = fecha de la factura. Al pagarla, el pago cancela la deuda y la fila queda con `pagado` = id del
  // pago. Borrar el pago (Deshacer) o anularlo la vuelve a dejar pendiente. Las filas sin `asiento` son de la v17
  // (lo percibido): al pagarlas se carga el gasto directo.
  vencimientos: {
    nombre: 'Vencimientos',
    cols: ['id', 'concepto', 'cuenta', 'monto', 'vencimiento', 'medio', 'notas', 'pagado', 'usuario', 'actualizado', 'asiento', 'fecha', 'debito', 'comparte', 'parte', 'paga', 'periodo'],
    texto: ['id', 'concepto', 'cuenta', 'vencimiento', 'medio', 'notas', 'pagado', 'asiento', 'fecha', 'debito', 'comparte', 'paga', 'periodo'],
  },
  // Instrumentos de pago (script v26, criterio de la usuaria contadora): la tarjeta de débito, el débito automático o la
  // transferencia no son cuentas, mueven una cuenta bancaria o billetera (`cuenta`). Elegirlos al cargar deja el
  // asiento contra esa cuenta y guarda el instrumento en la línea, para verlo, filtrar y conciliar.
  instrumentos: {
    nombre: 'Instrumentos',
    cols: ['id', 'nombre', 'cuenta', 'tipo', 'activa', 'actualizado', 'usuario'],
    texto: ['id', 'nombre', 'cuenta', 'tipo', 'activa'],
  },
  historial: {
    nombre: 'Historial',
    cols: ['fecha', 'accion', 'usuario', 'detalle'],
    texto: ['detalle'],
  },
};

const ZONA = 'America/Argentina/Buenos_Aires';
const TIPOS_CUENTA = { 1: 'activo', 2: 'pasivo', 3: 'patrimonio', 4: 'ingreso', 5: 'gasto' };
const TIPOS_ASIENTO = ['gasto', 'ingreso', 'pago_tarjeta', 'transferencia', 'prestamo', 'apertura', 'ajuste', 'arqueo'];
const ORIGENES = ['manual', 'voz', 'ticket', 'atajo', 'sistema', 'importado'];
const MONEDAS = ['USD', 'EUR'];
// Cotización para valuar: casas de DolarAPI (https://dolarapi.com). 'oficial' = Banco Nación (la elegida por la familia,
// venta); 'bolsa' = MEP; 'manual' = la cargan en Ajustes.
const TIPOS_COTIZACION = ['oficial', 'bolsa', 'blue', 'manual'];
const NOMBRE_DIF_GANANCIA = 'Diferencias de cambio (ganancia)';
const NOMBRE_DIF_PERDIDA = 'Diferencias de cambio (pérdida)';
const URL_DOLARES = 'https://dolarapi.com/v1/dolares';
const URL_EURO = 'https://dolarapi.com/v1/cotizaciones/eur';
// IPC del INDEC (nivel general nacional, base dic-2016 = 100) por la API de Series de Tiempo de datos.gob.ar.
const URL_IPC = 'https://apis.datos.gob.ar/series/api/series/?ids=148.3_INIVELNAL_DICI_M_26&format=json&limit=1000';
const CARPETA_RESPALDO = 'Hogareña respaldos';

// Cuentas que la app necesita siempre (el resto lo arma la familia en la bienvenida).
// Asientos del cierre de ejercicio (script v15): refundición de resultados y cierre patrimonial (31/12) y apertura del
// ejercicio siguiente (1/1). Son asientos reales y mueven los saldos, como en un estudio: en `resumen` la refundición y
// el cierre van en la clave 'AAAA-12~' (después de diciembre y antes de enero), así el Balance y los saldos al 31/12
// se ven antes del cierre y desde enero las cuentas de resultado arrancan en cero y el patrimonio sale de la apertura.
const TIPOS_FORMALES = ['refundicion', 'cierre', 'reapertura'];
// v29 (pedido de la usuaria): cuenta virtual y tarjeta prepaga; cualquier otro texto se guarda como tipo propio de la familia.
const TIPOS_INSTRUMENTO = ['debito', 'automatico', 'transferencia', 'virtual', 'prepaga', 'otro'];
const esFormal = (f) => TIPOS_FORMALES.indexOf(f.tipo) >= 0;
/** Movimientos sin los asientos del cierre de ejercicio (para valuar antes del cierre: revaluación, cálculo del cierre). */
function leerMovimientos() { return leer('asientos').filter((f) => !esFormal(f)); }
/** Años con el ejercicio cerrado (tienen asiento de cierre). */
function ejerciciosCerrados(filas) {
  const r = {};
  (filas || leer('asientos')).forEach((f) => { if (f.tipo === 'cierre') r[String(f.fecha).slice(0, 4)] = true; });
  return r;
}

const CUENTAS_BASE = [
  ['1', 'Activo', ''], ['2', 'Pasivo', ''], ['3', 'Patrimonio', ''], ['4', 'Ingresos', ''], ['5', 'Gastos', ''],
  ['3.1', 'Saldos iniciales', ''],
  ['4.9', 'Diferencias de arqueo (sobrante)', ''],
  ['5.9', 'Diferencias de arqueo (faltante)', ''],
];

// ───────────────────────── Instalación ─────────────────────────

function planilla() {
  const activa = SpreadsheetApp.getActive();
  if (activa) return activa;
  const id = PropertiesService.getScriptProperties().getProperty('PLANILLA_ID');
  if (!id) throw new Error('No hay planilla configurada. Ejecutá setup desde el editor.');
  return SpreadsheetApp.openById(id);
}

/** Crea las hojas, las cuentas base, la clave familiar y el respaldo mensual. */
function setup() {
  const props = PropertiesService.getScriptProperties();
  if (!SpreadsheetApp.getActive() && !props.getProperty('PLANILLA_ID')) {
    const nueva = SpreadsheetApp.create('Hogareña');
    props.setProperty('PLANILLA_ID', nueva.getId());
    Logger.log('Se creó la planilla "Hogareña": ' + nueva.getUrl());
  }
  const ss = planilla();
  Object.keys(HOJAS).forEach((k) => {
    const h = HOJAS[k];
    const sh = ss.getSheetByName(h.nombre) || ss.insertSheet(h.nombre);
    sh.getRange(1, 1, 1, h.cols.length).setValues([h.cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
    formatoTexto(sh, h);
  });
  const hoja1 = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1');
  if (hoja1 && hoja1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(hoja1);

  const existentes = new Set(leer('cuentas').map((c) => c.codigo));
  CUENTAS_BASE.forEach(([codigo, nombre, uso], i) => {
    if (existentes.has(codigo)) return;
    insertar('cuentas', {
      codigo, nombre, tipo: tipoDe(codigo), padre: padreDe(codigo), uso, activa: 'si',
      cierre: '', vencimiento: '', orden: i, actualizado: ahoraIso(), usuario: 'sistema',
    });
  });

  if (!props.getProperty('CLAVE')) {
    props.setProperty('CLAVE', Utilities.getUuid().replace(/-/g, '').slice(0, 10));
  }

  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'respaldoMensual')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('respaldoMensual').timeBased().onMonthDay(1).atHour(6).create();

  Logger.log('Listo. Clave familiar: ' + props.getProperty('CLAVE'));
  Logger.log('Ahora: Implementar → Nueva implementación → Aplicación web (acceso: Cualquier usuario).');
}

/** Columnas de texto: evita que Sheets convierta "5.1.1" en número o "2026-12-06" en fecha. */
function formatoTexto(sh, h) {
  h.texto.forEach((c) => {
    const col = h.cols.indexOf(c) + 1;
    sh.getRange(1, col, sh.getMaxRows(), 1).setNumberFormat('@');
  });
}

function doGet() {
  return ContentService.createTextOutput('Hogareña API funcionando. Usá la app web para conectarte.');
}

function doPost(e) {
  let pedido;
  try {
    pedido = JSON.parse(e.postData.contents);
  } catch (err) {
    return responder({ ok: false, error: 'Pedido inválido' });
  }
  const clave = PropertiesService.getScriptProperties().getProperty('CLAVE');
  if (!clave || pedido.clave !== clave) {
    return responder({ ok: false, error: 'Clave familiar incorrecta' });
  }
  const accion = ACCIONES[pedido.accion];
  if (!accion) return responder({ ok: false, error: 'Acción desconocida: ' + pedido.accion });

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    // Si la respuesta se perdió, la app manda el mismo pedido otra vez: no se vuelve a aplicar.
    const opId = String(pedido.opId || '').slice(0, 40);
    if (opId && leerPedidos().indexOf(opId) >= 0) {
      return responder({ ok: true, repetido: true });
    }
    const res = accion(pedido.datos || {}, texto(pedido.usuario, 40));
    if (opId) anotarPedido(opId);
    return responder(Object.assign({ ok: true }, res));
  } catch (err) {
    return responder({ ok: false, error: String((err && err.message) || err) });
  } finally {
    lock.releaseLock();
  }
}

// ───────────────────────── Pedidos ya aplicados ─────────────────────────

/** Una propiedad del script admite hasta 9 KB: se guardan los últimos pedidos que entren. */
const MAX_PEDIDOS = 8500;

function leerPedidos() {
  return JSON.parse(PropertiesService.getScriptProperties().getProperty('PEDIDOS') || '[]');
}

function anotarPedido(id) {
  const pedidos = leerPedidos();
  pedidos.push(id);
  while (JSON.stringify(pedidos).length > MAX_PEDIDOS) pedidos.shift();
  PropertiesService.getScriptProperties().setProperty('PEDIDOS', JSON.stringify(pedidos));
}

function responder(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ───────────────────────── Acciones ─────────────────────────

const ACCIONES = {
  /** Todo lo que la app necesita para mostrar un mes. */
  estado: (d) => estado(d.mes),

  adminEntrar: (d) => {
    const props = PropertiesService.getScriptProperties();
    const pin = String(d.pin || '').trim();
    const actual = props.getProperty('ADMIN_PIN');
    if (pin.length < 4) throw new Error('El PIN tiene que tener al menos 4 caracteres');
    if (!actual) {
      props.setProperty('ADMIN_PIN', pin);
      return { admin: true, primeraVez: true };
    }
    if (pin !== actual) throw new Error('PIN incorrecto');
    const nuevo = String(d.nuevo || '').trim();
    if (nuevo) {
      if (nuevo.length < 4) throw new Error('El PIN nuevo tiene que tener al menos 4 caracteres');
      props.setProperty('ADMIN_PIN', nuevo);
    }
    return { admin: true, cambiado: !!nuevo, clave: props.getProperty('CLAVE') };
  },

  /** Alta o edición de un asiento (el id lo genera la app, así sirve sin conexión). */
  asientoGuardar: (d, usuario) => {
    const a = validarAsiento(d);
    const cerrados = mesesCerrados();
    if (cerrados.has(a.fecha.slice(0, 7))) {
      throw new Error('El mes ' + a.fecha.slice(0, 7) + ' está cerrado. Cargá un ajuste en un mes abierto.');
    }
    const cuentas = mapaCuentas();
    a.lineas.forEach((l) => {
      const c = cuentas[l.cuenta];
      if (!c) throw new Error('La cuenta ' + l.cuenta + ' no existe');
      if (Object.keys(cuentas).some((k) => cuentas[k].padre === l.cuenta)) {
        throw new Error('La cuenta ' + l.cuenta + ' ' + c.nombre + ' tiene subcuentas: elegí una de ellas');
      }
    });
    // Instrumento de pago (v26): tiene que existir y ser de una de las cuentas del asiento.
    let instrumento = null;
    if (d.instrumento) {
      instrumento = leer('instrumentos').find((x) => x.id === texto(d.instrumento, 40));
      if (!instrumento) throw new Error('El instrumento de pago no existe (puede que lo hayan eliminado).');
      if (!a.lineas.some((l) => l.cuenta === instrumento.cuenta)) throw new Error('El instrumento "' + instrumento.nombre + '" es de otra cuenta.');
    }
    // Asiento manual libre (script v16): cualquier cuenta al Debe o al Haber, solo con PIN.
    if (d.libre) exigirPin(d.pin);
    // La apertura se carga sin PIN la primera vez (en la bienvenida); después, solo con PIN.
    if (a.tipo === 'apertura') exigirPin(d.pin, !hayApertura());

    const filas = leer('asientos');
    const viejas = filas.filter((f) => f.id === a.id);
    // El gasto de una factura a pagar (v18) se cambia desde la factura, para que no se desarmen.
    if (viejas.length && !d._factura && leer('vencimientos').some((v) => v.asiento === a.id)) {
      throw new Error('Ese gasto es de una factura a pagar: cambialo desde Movimientos › Facturas a pagar.');
    }
    let numero;
    let creado = ahoraIso();
    if (viejas.length) {
      const fechaVieja = viejas[0].fecha;
      if (cerrados.has(fechaVieja.slice(0, 7))) {
        throw new Error('Ese asiento es de un mes cerrado. Cargá un ajuste en un mes abierto.');
      }
      numero = viejas[0].numero;
      creado = viejas[0].creado || creado;
      insertar('historial', {
        fecha: ahoraIso(), accion: 'asiento editado', usuario,
        detalle: 'N.º ' + numero + ' antes: ' + describir(viejas),
      });
      borrarFilas('asientos', viejas);
    } else {
      numero = filas.reduce((m, f) => Math.max(m, num(f.numero)), 0) + 1;
    }
    const ahora = ahoraIso();
    const nuevas = a.lineas.map((l, i) => ({
      id: a.id, numero, linea: i + 1, fecha: a.fecha, concepto: a.concepto, cuenta: l.cuenta,
      debe: l.debe || '', haber: l.haber || '', tipo: a.tipo, cuotas: a.cuotas, notas: a.notas,
      // Lo importado del extracto (v16) llega ya conciliado en la línea de la cuenta del extracto.
      usuario, conciliado: a.origen === 'importado' && l.conciliado === 'si' ? 'si' : '', origen: a.origen, creado, actualizado: ahora, vencimiento: a.vencimiento,
      moneda: l.moneda || '', montoOrig: l.moneda ? l.montoOrig : '', cotizacion: l.moneda ? l.cotizacion : '',
      instrumento: instrumento && l.cuenta === instrumento.cuenta ? instrumento.id : '',
    }));
    insertarVarias('asientos', nuevas);
    // Pago de una factura anotada (script v17): queda marcada con este asiento.
    if (d.pagaVencimiento && !viejas.length) {
      const v = leer('vencimientos').find((x) => x.id === texto(d.pagaVencimiento, 40));
      if (v) { v.pagado = a.id; v.actualizado = ahora; v.usuario = usuario; escribir('vencimientos', v); }
    }
    return { numero, id: a.id };
  },

  asientoBorrar: (d, usuario) => {
    const id = texto(d.id, 40);
    const lineas = leer('asientos').filter((f) => f.id === id);
    if (!lineas.length) return { borrado: false };
    if (esFormal(lineas[0])) throw new Error('Los asientos del cierre de ejercicio se quitan reabriendo el ejercicio (con el PIN).');
    if (mesesCerrados().has(lineas[0].fecha.slice(0, 7))) {
      throw new Error('Ese asiento es de un mes cerrado y no se puede borrar: anulalo con un contraasiento.');
    }
    if (lineas[0].tipo === 'apertura') exigirPin(d.pin);
    if (!d._factura && leer('vencimientos').some((v) => v.asiento === id)) {
      throw new Error('Ese gasto es de una factura a pagar: borrala desde Movimientos › Facturas a pagar.');
    }
    insertar('historial', {
      fecha: ahoraIso(), accion: 'asiento borrado', usuario, detalle: 'N.º ' + lineas[0].numero + ': ' + describir(lineas),
    });
    borrarFilas('asientos', lineas);
    // Si pagaba una factura anotada, la factura vuelve a quedar pendiente.
    leer('vencimientos').filter((v) => v.pagado === id).forEach((v) => { v.pagado = ''; v.actualizado = ahoraIso(); escribir('vencimientos', v); });
    return { borrado: true };
  },

  /**
   * Anula un asiento con un contraasiento (script v15): mismas cuentas con Debe y Haber invertidos, con fecha de un mes
   * abierto (hoy, por defecto). El original no se toca: queda "anulado" porque otro asiento lo referencia en `anula`.
   */
  asientoAnular: (d, usuario) => {
    const id = texto(d.id, 40);
    const filas = leer('asientos');
    const lineas = filas.filter((f) => f.id === id).sort((a, b) => num(a.linea) - num(b.linea));
    if (!lineas.length) throw new Error('No se encontró el asiento (puede que lo hayan borrado)');
    const o = lineas[0];
    if (esFormal(o)) throw new Error('Los asientos del cierre de ejercicio se quitan reabriendo el ejercicio.');
    if (o.tipo === 'apertura') throw new Error('El asiento de apertura no se anula: corregilo con un ajuste.');
    if (o.anula) throw new Error('Ese asiento ya es una anulación.');
    if (filas.some((f) => f.anula === id)) throw new Error('Ese asiento ya fue anulado.');
    if (!d._factura && leer('vencimientos').some((v) => v.asiento === id)) {
      throw new Error('Ese gasto es de una factura a pagar: anulalo borrando la factura en Movimientos › Facturas a pagar.');
    }
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(d.fecha || '')) ? String(d.fecha) : hoy();
    if (mesesCerrados().has(fecha.slice(0, 7))) throw new Error('El mes ' + fecha.slice(0, 7) + ' está cerrado: la anulación va con fecha de un mes abierto.');
    if (fecha < o.fecha) throw new Error('La anulación no puede tener fecha anterior al asiento que anula.');
    if (ejerciciosCerrados(filas)[fecha.slice(0, 4)]) throw new Error('El ejercicio ' + fecha.slice(0, 4) + ' está cerrado.');
    const numero = filas.reduce((m, f) => Math.max(m, num(f.numero)), 0) + 1;
    const ahora = ahoraIso();
    const dd = o.fecha.split('-').reverse().join('/');
    const nuevo = 'an-' + nuevoId();
    const nuevas = lineas.map((l, i) => ({
      id: nuevo, numero, linea: i + 1, fecha, concepto: ('Anulación: ' + o.concepto).slice(0, 100), cuenta: l.cuenta,
      debe: num(l.haber) || '', haber: num(l.debe) || '', tipo: 'ajuste', cuotas: '',
      notas: ('Contraasiento del asiento del ' + dd + ' (N.º interno ' + o.numero + ')').slice(0, 200),
      // Conserva el vencimiento (v18): así la anulación descuenta en las compensaciones del mismo mes.
      usuario, conciliado: '', origen: 'sistema', creado: ahora, actualizado: ahora, vencimiento: l.vencimiento || '',
      moneda: l.moneda || '', montoOrig: l.moneda ? l.montoOrig : '', cotizacion: l.moneda ? l.cotizacion : '', anula: id,
      instrumento: l.instrumento || '',
    }));
    insertarVarias('asientos', nuevas);
    insertar('historial', { fecha: ahora, accion: 'asiento anulado', usuario, detalle: 'N.º ' + o.numero + ' anulado por el N.º ' + numero + ': ' + describir(lineas) });
    return { id: nuevo, numero };
  },

  /**
   * Cierre del ejercicio `anio` (script v15, con PIN): refundición de resultados (ingresos y gastos del año contra
   * Resultados no asignados) y asiento de cierre al 31/12, y asiento de apertura al 1/1 del año siguiente.
   * Exige que estén cerrados diciembre y todos los meses del año con movimientos.
   */
  ejercicioCerrar: (d, usuario) => {
    exigirPin(d.pin);
    const anio = String(d.anio || '');
    if (!/^\d{4}$/.test(anio)) throw new Error('Año inválido');
    const todas = leer('asientos');
    const ej = ejerciciosCerrados(todas);
    if (ej[anio]) throw new Error('El ejercicio ' + anio + ' ya está cerrado.');
    const movs = todas.filter((f) => !esFormal(f));
    const anterior = movs.filter((f) => f.fecha < anio + '-01-01').reduce((m, f) => (f.fecha > m ? f.fecha : m), '');
    if (anterior && !ej[anterior.slice(0, 4)]) throw new Error('Primero cerrá el ejercicio ' + anterior.slice(0, 4) + '.');
    const cerrados = mesesCerrados();
    const meses = {};
    movs.forEach((f) => { if (f.fecha.slice(0, 4) === anio) meses[f.fecha.slice(0, 7)] = true; });
    meses[anio + '-12'] = true;
    const abiertos = Object.keys(meses).filter((m) => !cerrados.has(m)).sort();
    if (abiertos.length) throw new Error('Para cerrar el ejercicio primero cerrá estos meses: ' + abiertos.join(', ') + '.');
    const fin = anio + '-12-31';
    const saldo = {};
    const delAnio = {};
    movs.forEach((f) => {
      if (f.fecha > fin) return;
      const v = Math.round(num(f.debe) * 100) - Math.round(num(f.haber) * 100);
      saldo[f.cuenta] = (saldo[f.cuenta] || 0) + v;
      if (f.fecha >= anio + '-01-01') delAnio[f.cuenta] = (delAnio[f.cuenta] || 0) + v;
    });
    const orden = (a, b) => a.localeCompare(b, 'es', { numeric: true });
    const res = cuentaResultadosNoAsignados(usuario);
    const linea = (cuenta, v, alReves) => ((v > 0) !== !!alReves ? { cuenta, debe: Math.abs(v) / 100, haber: '' } : { cuenta, debe: '', haber: Math.abs(v) / 100 });
    // Refundición: cada cuenta de ingreso y gasto con su saldo del año, al revés; la diferencia es el resultado.
    const refundicion = [];
    let resultado = 0;
    Object.keys(delAnio).sort(orden).forEach((c) => {
      const v = delAnio[c];
      if (!v || (c.charAt(0) !== '4' && c.charAt(0) !== '5')) return;
      refundicion.push(linea(c, v, true));
      resultado -= v;
    });
    if (resultado) refundicion.push(linea(res, -resultado));
    // Cierre: activo, pasivo y patrimonio con su saldo al 31/12, al revés; los resultados acumulados quedan en `res`.
    const pat = {};
    Object.keys(saldo).forEach((c) => {
      const raiz = c.charAt(0) === '4' || c.charAt(0) === '5' ? res : c;
      pat[raiz] = (pat[raiz] || 0) + saldo[c];
    });
    const cierre = [];
    const apertura = [];
    Object.keys(pat).sort(orden).forEach((c) => {
      if (!pat[c]) return;
      cierre.push(linea(c, pat[c], true));
      apertura.push(linea(c, pat[c]));
    });
    const siguiente = String(Number(anio) + 1);
    let numero = todas.reduce((m, f) => Math.max(m, num(f.numero)), 0);
    const ahora = ahoraIso();
    const filasNuevas = [];
    const agregar = (tipo, fecha, concepto, lineas) => {
      if (lineas.length < 2) return;
      numero++;
      const id = 'ej-' + tipo + '-' + nuevoId();
      lineas.forEach((l, i) => filasNuevas.push({
        id, numero, linea: i + 1, fecha, concepto, cuenta: l.cuenta, debe: l.debe, haber: l.haber, tipo, cuotas: '',
        notas: 'Cierre del ejercicio ' + anio, usuario, conciliado: '', origen: 'sistema', creado: ahora, actualizado: ahora,
        vencimiento: '', moneda: '', montoOrig: '', cotizacion: '', anula: '',
      }));
    };
    agregar('refundicion', fin, 'Refundición de resultados del ejercicio ' + anio, refundicion);
    agregar('cierre', fin, 'Asiento de cierre del ejercicio ' + anio, cierre);
    agregar('reapertura', siguiente + '-01-01', 'Asiento de apertura del ejercicio ' + siguiente, apertura);
    if (!filasNuevas.some((f) => f.tipo === 'cierre')) throw new Error('El ejercicio ' + anio + ' no tiene saldos para cerrar.');
    insertarVarias('asientos', filasNuevas);
    insertar('historial', { fecha: ahora, accion: 'ejercicio cerrado', usuario, detalle: anio + ' · resultado ' + (resultado / 100) });
    return { resultado: resultado / 100 };
  },

  /** Reabre el ejercicio (con PIN): quita sus asientos de refundición, cierre y la apertura del año siguiente. */
  ejercicioReabrir: (d, usuario) => {
    exigirPin(d.pin);
    const anio = String(d.anio || '');
    if (!/^\d{4}$/.test(anio)) throw new Error('Año inválido');
    const todas = leer('asientos');
    const siguiente = String(Number(anio) + 1);
    if (ejerciciosCerrados(todas)[siguiente]) throw new Error('Primero reabrí el ejercicio ' + siguiente + '.');
    const quitar = todas.filter((f) => ((f.tipo === 'refundicion' || f.tipo === 'cierre') && f.fecha.slice(0, 4) === anio)
      || (f.tipo === 'reapertura' && f.fecha === siguiente + '-01-01'));
    if (!quitar.length) throw new Error('El ejercicio ' + anio + ' no está cerrado.');
    insertar('historial', { fecha: ahoraIso(), accion: 'ejercicio reabierto', usuario, detalle: anio + ': ' + describir(quitar).slice(0, 400) });
    borrarFilas('asientos', quitar);
    return {};
  },

  /** Marca o desmarca una línea como conciliada con el resumen del banco o la tarjeta. */
  conciliar: (d) => {
    const id = texto(d.id, 40);
    const linea = num(d.linea);
    const f = leer('asientos').find((x) => x.id === id && num(x.linea) === linea);
    if (!f) throw new Error('No se encontró el movimiento (puede que lo hayan borrado)');
    f.conciliado = d.valor ? 'si' : '';
    escribir('asientos', f);
    return {};
  },

  /** Alta o edición de una cuenta del plan. Mientras no haya movimientos, renumera según el orden a mano. */
  cuentaGuardar: (d, usuario) => {
    const r = guardarCuenta(d, usuario);
    const mapa = renumerar();
    return { codigo: mapa[r.codigo] || r.codigo };
  },

  /** Cambia el orden a mano de varias cuentas hermanas de una vez (y renumera si todavía no hay movimientos). */
  cuentasOrdenar: (d, usuario) => {
    const lista = (d.codigos || []).map(String);
    const cuentas = leer('cuentas');
    lista.forEach((codigo, i) => {
      const c = cuentas.find((x) => x.codigo === codigo);
      if (!c || num(c.orden) === i) return;
      c.orden = i;
      c.actualizado = ahoraIso();
      c.usuario = usuario;
      escribir('cuentas', c);
    });
    renumerar();
    return {};
  },

  /**
   * Elimina una cuenta (y sus subcuentas). Sin movimientos se borra. Con movimientos hace falta
   * `reemplazo`: las líneas pasan a esa cuenta (mismo tipo, sin subcuentas) y queda en Historial.
   * No toca meses cerrados: en ese caso hay que darla de baja o reabrir el mes.
   */
  cuentaBorrar: (d, usuario) => {
    const codigo = String(d.codigo || '');
    if (CUENTAS_BASE.some((b) => b[0] === codigo)) throw new Error('Esa cuenta la necesita la app y no se puede eliminar');
    const cuentas = leer('cuentas');
    const c = cuentas.find((x) => x.codigo === codigo);
    if (!c) throw new Error('La cuenta ' + codigo + ' no existe (puede que ya la hayan eliminado)');
    const familia = cuentas.filter((x) => x.codigo === codigo || x.codigo.indexOf(codigo + '.') === 0);
    const codigos = familia.map((x) => x.codigo);
    const usadas = leer('asientos').filter((f) => codigos.indexOf(f.cuenta) >= 0);
    let reemplazo = '';
    if (usadas.length) {
      if (familia.length > 1) {
        throw new Error('"' + c.nombre + '" tiene categorías con movimientos. Eliminá primero esas categorías eligiendo por cuál reemplazarlas.');
      }
      reemplazo = String(d.reemplazo || '');
      const r = cuentas.find((x) => x.codigo === reemplazo);
      if (!reemplazo) throw new Error('Tiene movimientos: elegí por cuál cuenta reemplazarla');
      if (!r || reemplazo === codigo) throw new Error('La cuenta de reemplazo no existe');
      if (cuentas.some((x) => x.padre === reemplazo)) throw new Error('La cuenta de reemplazo tiene subcuentas: elegí una de ellas');
      if (tipoDe(reemplazo) !== tipoDe(codigo)) throw new Error('El reemplazo tiene que ser del mismo tipo (' + tipoDe(codigo) + ')');
      const cerrados = mesesCerrados();
      const enCerrados = usadas.map((f) => f.fecha.slice(0, 7)).filter((m, i, a) => cerrados.has(m) && a.indexOf(m) === i);
      if (enCerrados.length) {
        throw new Error('Tiene movimientos en meses cerrados (' + enCerrados.join(', ') + '). Dala de baja en lugar de eliminarla, o reabrí esos meses.');
      }
      const ahora = ahoraIso();
      // v26: una cuenta que en realidad era un instrumento (tarjeta de débito, débito automático) puede pasar a ser
      // instrumento de la cuenta bancaria que la reemplaza: sus movimientos quedan marcados con ese instrumento.
      let inst = '';
      // v27: también entre tarjetas de crédito (débito automático cargado a la tarjeta).
      if (d.comoInstrumento && c.uso === r.uso && (c.uso === 'medio' || c.uso === 'tarjeta')) {
        const nombre = texto(d.nombreInstrumento || c.nombre, 60);
        const ya = leer('instrumentos').find((x) => x.cuenta === reemplazo && x.nombre.toLowerCase() === nombre.toLowerCase());
        if (ya) inst = ya.id;
        else {
          const sinAc = nombre.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
          const tipo = /autom/.test(sinAc) ? 'automatico' : /deb|t\. ?d/.test(sinAc) ? 'debito' : /transf/.test(sinAc) ? 'transferencia' : 'otro';
          inst = 'in-' + nuevoId();
          insertar('instrumentos', { id: inst, nombre, cuenta: reemplazo, tipo, activa: 'si', actualizado: ahora, usuario });
        }
      }
      usadas.forEach((f) => { f.cuenta = reemplazo; if (inst) f.instrumento = inst; f.actualizado = ahora; escribir('asientos', f); });
    }
    leer('atajos').forEach((a) => {
      let cambio = false;
      ['categoria', 'medio'].forEach((k) => { if (codigos.indexOf(a[k]) >= 0) { a[k] = reemplazo; cambio = true; } });
      if (cambio) escribir('atajos', a);
    });
    // v26: sin movimientos, los instrumentos de la cuenta se van con ella.
    if (!reemplazo) {
      const sobran = leer('instrumentos').filter((x) => codigos.indexOf(x.cuenta) >= 0);
      if (sobran.length) borrarFilas('instrumentos', sobran);
    }
    // v24: lo que apunta a la cuenta en las otras hojas también pasa al reemplazo (facturas, comercios, presupuesto,
    // cronograma y fechas de resúmenes), para que nada quede apuntando a una cuenta que ya no existe.
    if (reemplazo) {
      const pasa = (x) => x !== '' && x !== undefined && codigos.indexOf(String(x)) >= 0;
      [['vencimientos', ['cuenta', 'medio', 'comparte']], ['comercios', ['categoria', 'medio']], ['instrumentos', ['cuenta']]].forEach(([k, campos]) => {
        leer(k).forEach((f) => {
          let cambio = false;
          campos.forEach((c) => { if (pasa(f[c])) { f[c] = reemplazo; cambio = true; } });
          if (cambio) escribir(k, f);
        });
      });
      // Presupuesto: si el reemplazo ya tiene monto ese mes, se suman.
      const pres = leer('presupuesto');
      const sobran = [];
      pres.filter((p) => pasa(p.cuenta)).forEach((p) => {
        const ya = pres.find((q) => q.mes === p.mes && q.cuenta === reemplazo);
        if (ya) { ya.monto = redondear(num(ya.monto) + num(p.monto)); escribir('presupuesto', ya); sobran.push(p); } else { p.cuenta = reemplazo; escribir('presupuesto', p); }
      });
      if (sobran.length) borrarFilas('presupuesto', sobran);
      // Cronograma y fechas de resúmenes: pasan solo si el reemplazo no tiene los suyos.
      [['cronogramas', 'prestamo'], ['resumenes', 'tarjeta']].forEach(([k, c]) => {
        const filas = leer(k);
        if (filas.some((f) => String(f[c]) === reemplazo)) return;
        filas.filter((f) => pasa(f[c])).forEach((f) => { f[c] = reemplazo; escribir(k, f); });
      });
    }
    insertar('historial', {
      fecha: ahoraIso(), accion: 'cuenta eliminada', usuario,
      detalle: codigos.join(', ') + ' ' + c.nombre + (reemplazo ? ' · ' + usadas.length + ' líneas pasaron a ' + reemplazo : ''),
    });
    borrarFilas('cuentas', familia);
    renumerar();
    return { movidas: usadas.length };
  },

  /**
   * v25, pedido de la usuaria contadora: cierra un hueco de la numeración. La cuenta (con sus subcuentas) pasa al
   * primer código libre más bajo entre sus hermanas, y todo lo que la nombra (asientos, facturas, atajos, comercios,
   * presupuesto, cronograma, resúmenes, regularizadoras) pasa al código nuevo. No cambia montos ni fechas, queda en el
   * Historial y pide el PIN. Se rechaza si hay movimientos en meses cerrados: los libros cerrados no se tocan.
   */
  cuentaRecodificar: (d, usuario) => {
    exigirPin(d.pin);
    const codigo = String(d.codigo || '');
    if (CUENTAS_BASE.some((b) => b[0] === codigo)) throw new Error('Esa cuenta la necesita la app y no cambia de código');
    const cuentas = leer('cuentas');
    const c = cuentas.find((x) => x.codigo === codigo);
    if (!c) throw new Error('La cuenta ' + codigo + ' no existe');
    const nuevo = codigoLibreAntes(cuentas, c);
    if (!nuevo) throw new Error('No hay un código libre más bajo para "' + c.nombre + '"');
    const mapa = mapaFamilia(cuentas, codigo, nuevo);
    const r = aplicarCodigos(cuentas, mapa, {}, usuario, 'código de cuenta cambiado', c.nombre);
    return { codigo: nuevo, mapa, movidas: r.movidas };
  },

  /**
   * v25, pedido de la usuaria contadora: mete una cuenta suelta de primer nivel (por ejemplo 2.2 Préstamo BBVA) dentro
   * de un rubro. Con `padre` va a un rubro que ya existe (toma su siguiente código libre); con `nombre` se crea el rubro
   * en el mismo código que tenía la cuenta y la cuenta pasa a ser su primera subcuenta (2.2 → rubro, cuenta 2.2.1).
   * Todo lo que la nombra pasa al código nuevo, como en `cuentaRecodificar`.
   */
  cuentaAgrupar: (d, usuario) => {
    exigirPin(d.pin);
    const codigo = String(d.codigo || '');
    if (CUENTAS_BASE.some((b) => b[0] === codigo)) throw new Error('Esa cuenta la necesita la app y no se mueve');
    const cuentas = leer('cuentas');
    const c = cuentas.find((x) => x.codigo === codigo);
    if (!c) throw new Error('La cuenta ' + codigo + ' no existe');
    if (cuentas.some((x) => x.padre === codigo)) throw new Error('"' + c.nombre + '" ya es un rubro con subcuentas');
    let nuevo;
    let rubro = null;
    if (d.padre) {
      const g = cuentas.find((x) => x.codigo === String(d.padre));
      if (!g || g.uso || g.codigo === codigo || tipoDe(g.codigo) !== tipoDe(codigo) || g.codigo.indexOf('.') < 0) throw new Error('Elegí un rubro del mismo tipo');
      nuevo = siguienteCodigo(cuentas, g.codigo);
    } else {
      const nombre = texto(d.nombre, 60);
      if (!nombre) throw new Error('Falta el nombre del rubro');
      if (cuentas.some((x) => x.padre === c.padre && x.nombre.toLowerCase() === nombre.toLowerCase() && x.activa !== 'no')) throw new Error('Ya existe "' + nombre + '": elegilo de la lista');
      nuevo = codigo + '.1';
      rubro = { codigo, padre: c.padre, tipo: tipoDe(codigo), orden: num(c.orden), nombre, uso: '', activa: 'si', cierre: '', vencimiento: '', fijo: '', moneda: '', vida: '', regulariza: '', clase: '' };
    }
    const mapa = { [codigo]: nuevo };
    const r = aplicarCodigos(cuentas, mapa, { [codigo]: nuevo.slice(0, nuevo.lastIndexOf('.')) }, usuario, 'cuenta movida a un rubro', c.nombre + (rubro ? ' · rubro nuevo ' + codigo + ' ' + rubro.nombre : ''));
    if (rubro) { rubro.actualizado = ahoraIso(); rubro.usuario = usuario; insertar('cuentas', rubro); }
    return { codigo: nuevo, rubro: rubro ? rubro.codigo : String(d.padre), movidas: r.movidas };
  },

  /**
   * Guarda varias cuentas de una vez (la bienvenida). Cada una puede tener `ref` y su `padre`
   * puede ser un código o la `ref` de otra de la misma lista. Si ya existe con ese nombre, la reusa.
   */
  cuentasCrear: (d, usuario) => {
    const refs = {};
    (d.cuentas || []).slice(0, 300).forEach((c) => {
      const padre = refs[c.padre] || String(c.padre || '');
      const ya = leer('cuentas').find((x) => x.padre === padre && x.nombre.toLowerCase() === String(c.nombre || '').trim().toLowerCase());
      const codigo = ya ? ya.codigo : guardarCuenta(Object.assign({}, c, { padre, codigo: '' }), usuario).codigo;
      if (c.ref) refs[c.ref] = codigo;
    });
    const mapa = renumerar();
    Object.keys(refs).forEach((k) => { refs[k] = mapa[refs[k]] || refs[k]; });
    return { refs };
  },

  // Instrumentos de pago (v26): alta y cambio de nombre o de estado. La cuenta no se cambia si ya se usó.
  instrumentoGuardar: (d, usuario) => {
    const nombre = texto(d.nombre, 60);
    if (!nombre) throw new Error('Poné un nombre (por ejemplo "T. Déb. Visa" o "Débito automático").');
    const cuentas = mapaCuentas();
    const cuenta = texto(d.cuenta, 20);
    const c = cuentas[cuenta];
    // v27 (pedido de la usuaria): también de una tarjeta de crédito, para los débitos automáticos que se cargan a la tarjeta.
    if (!c || (c.uso !== 'medio' && c.uso !== 'tarjeta')) throw new Error('El instrumento tiene que ser de una cuenta de plata disponible (banco, billetera o efectivo) o de una tarjeta de crédito.');
    const tipo = TIPOS_INSTRUMENTO.indexOf(d.tipo) >= 0 ? d.tipo : (texto(d.tipo, 30) || 'otro');
    const lista = leer('instrumentos');
    const id = texto(d.id, 40);
    const ya = id ? lista.find((x) => x.id === id) : null;
    if (lista.some((x) => x.cuenta === cuenta && x.id !== id && x.nombre.toLowerCase() === nombre.toLowerCase())) {
      throw new Error('Esa cuenta ya tiene un instrumento con ese nombre.');
    }
    const ahora = ahoraIso();
    if (ya) {
      if (ya.cuenta !== cuenta && leer('asientos').some((f) => f.instrumento === ya.id)) {
        throw new Error('Ese instrumento ya tiene movimientos: no se puede pasar a otra cuenta.');
      }
      Object.assign(ya, { nombre, cuenta, tipo, activa: d.activa === 'no' ? 'no' : 'si', actualizado: ahora, usuario });
      escribir('instrumentos', ya);
      return { id: ya.id };
    }
    const nuevo = { id: 'in-' + nuevoId(), nombre, cuenta, tipo, activa: 'si', actualizado: ahora, usuario };
    insertar('instrumentos', nuevo);
    return { id: nuevo.id };
  },

  /** Sin movimientos se borra; con movimientos queda dado de baja (lo cargado conserva el instrumento). */
  instrumentoBorrar: (d, usuario) => {
    const id = texto(d.id, 40);
    const x = leer('instrumentos').find((i) => i.id === id);
    if (!x) return { borrado: false };
    if (leer('asientos').some((f) => f.instrumento === id)) {
      x.activa = 'no'; x.actualizado = ahoraIso(); x.usuario = usuario;
      escribir('instrumentos', x);
      return { borrado: false, baja: true };
    }
    borrarFilas('instrumentos', [x]);
    return { borrado: true };
  },

  atajoGuardar: (d) => {
    const a = {
      id: texto(d.id, 40) || nuevoId(), nombre: texto(d.nombre, 40), tipo: texto(d.tipo, 20),
      categoria: texto(d.categoria, 20), medio: texto(d.medio, 20), concepto: texto(d.concepto, 80),
      orden: num(d.orden), monto: num(d.monto) > 0 ? redondear(num(d.monto)) : '', dia: dia(d.dia),
    };
    if (!a.nombre) throw new Error('Falta el nombre del atajo');
    const ya = leer('atajos').find((x) => x.id === a.id);
    if (ya) { a._fila = ya._fila; escribir('atajos', a); } else insertar('atajos', a);
    return { id: a.id };
  },

  /**
   * Factura a pagar (devengado, script v18): { id, concepto, cuenta, deuda, monto, fecha, vencimiento, medio, notas }.
   * `deuda`: cuenta del pasivo que dice "a pagar"; si no viene, "Servicios e impuestos a pagar" (se crea sola).
   * Alta: carga el gasto con la fecha de la factura, categoría (D) / Servicios e impuestos a pagar (H). Edición en un
   * mes abierto: reemplaza ese asiento (con Historial). Si el gasto es de un mes cerrado solo cambian el medio y las notas.
   */
  vencimientoGuardar: (d, usuario) => {
    // v33: cada cuánto se repite la factura (para clonarla): '' = sin indicar, o mensual / bimestral / trimestral / semestral.
    const periodo = ['mensual', 'bimestral', 'trimestral', 'semestral'].indexOf(String(d.periodo || '')) >= 0 ? String(d.periodo) : '';
    const v = {
      id: texto(d.id, 30) || nuevoId(), concepto: texto(d.concepto, 80), cuenta: texto(d.cuenta, 20),
      monto: redondear(num(d.monto)), fecha: texto(d.fecha, 10) || hoy(), vencimiento: texto(d.vencimiento, 10),
      medio: texto(d.medio, 20), notas: texto(d.notas, 200), pagado: '', asiento: '', usuario, actualizado: ahoraIso(),
      debito: d.debito ? 'si' : '', // v20: se paga sola por débito automático en `medio` (se confirma desde la app)
      // v21: factura compartida. `comparte` = cuenta corriente (crédito) con quien comparte y `parte` = % que le toca:
      // esa parte no es gasto propio sino un crédito contra esa persona, que se cancela con su reintegro.
      comparte: '', parte: 0,
      // v22: 'otro' = la factura compartida la paga la otra persona y le devolvemos nuestra parte (no hay deuda propia).
      paga: d.paga === 'otro' ? 'otro' : '',
      periodo,
    };
    const pide = d.compartida || d.comparte;
    if (pide) {
      v.parte = redondear(num(d.parte) || 50);
      if (!(v.parte > 0 && v.parte <= 100)) throw new Error('El porcentaje que le toca a la otra persona va de 1 a 100');
    }
    if (!v.concepto) throw new Error('Falta el concepto de la factura');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.fecha)) throw new Error('Falta la fecha de la factura');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.vencimiento)) throw new Error('Falta la fecha de vencimiento');
    if (!(v.monto > 0)) throw new Error('Falta el monto de la factura');
    const cuentas = mapaCuentas();
    const hoja = (c) => !Object.keys(cuentas).some((k) => cuentas[k].padre === c);
    if (!cuentas[v.cuenta] || cuentas[v.cuenta].tipo !== 'gasto' || !hoja(v.cuenta)) throw new Error('Elegí la categoría de gasto de la factura');
    if (v.medio && !cuentas[v.medio]) throw new Error('El medio de pago no existe');
    if (v.paga === 'otro') {
      if (!pide) throw new Error('Si la paga la otra persona, la factura tiene que ser compartida');
      if (v.parte >= 100) throw new Error('Si la paga entera la otra persona y no te toca nada, no es un gasto de ustedes: no hace falta anotarla');
      v.debito = '';
      v.medio = '';
    }
    if (v.debito && !v.medio) throw new Error('Con débito automático, elegí la cuenta donde se debita');
    if (pide) {
      const c = cuentas[texto(d.comparte, 20)];
      if (d.comparte && (!c || c.tipo !== 'activo' || c.uso !== 'credito' || !hoja(c.codigo) || c.moneda)) throw new Error('La cuenta corriente de la factura compartida tiene que ser un crédito a cobrar en pesos');
      v.comparte = d.comparte ? c.codigo : cuentaCompartida(usuario);
    }
    const ya = leer('vencimientos').find((x) => x.id === v.id);
    const filas = leer('asientos');
    const viejas = ya && ya.asiento ? filas.filter((f) => f.id === ya.asiento) : [];
    const cerrados = mesesCerrados();
    if (ya && pagoVigente(ya, filas)) {
      // v23 (pedido de la usuaria): una factura pagada solo puede marcarse (o desmarcarse) como compartida y cambiar
      // las notas. El gasto se rearma con la parte ajena en la cuenta corriente; la deuda sigue por el total, así el
      // pago (deuda / medio) no cambia. Si el gasto es de un mes cerrado, no se toca.
      if (!viejas.length) throw new Error('Esa factura se pagó como gasto directo (versión anterior): no se puede marcar como compartida.');
      const nada = v.concepto !== ya.concepto || v.cuenta !== ya.cuenta || v.monto !== num(ya.monto) || v.vencimiento !== ya.vencimiento || v.paga;
      if (nada) throw new Error('Esa factura ya está pagada: solo se pueden cambiar las notas y si es compartida. Para cambiar el resto, borrá el pago.');
      const cambia = v.comparte !== (ya.comparte || '') || num(v.parte) !== num(ya.parte);
      if (cambia && cerrados.has(viejas[0].fecha.slice(0, 7))) {
        throw new Error('El gasto de esa factura es de un mes cerrado: no se puede marcar como compartida. En un mes abierto cargá un Gasto con la misma categoría, la parte de la otra persona en negativo y su cuenta corriente como medio de pago: baja el gasto y queda lo que te debe.');
      }
      Object.assign(ya, { notas: v.notas, comparte: v.comparte, parte: v.comparte ? v.parte : 0, periodo: v.periodo, usuario, actualizado: v.actualizado });
      if (cambia) {
        const deudaPaga = (viejas.find((f) => num(f.haber) && cuentas[f.cuenta] && cuentas[f.cuenta].tipo === 'pasivo') || {}).cuenta;
        if (!deudaPaga) throw new Error('No se encontró la cuenta a pagar del gasto de esa factura.');
        const dd = ya.vencimiento.split('-').reverse().join('/');
        ACCIONES.asientoGuardar({
          id: ya.asiento, fecha: viejas[0].fecha, concepto: ya.concepto, tipo: 'gasto', cuotas: '', origen: 'manual', vencimiento: ya.vencimiento,
          notas: ('Factura a pagar, vence el ' + dd + (ya.comparte ? ' · compartida, ' + num(ya.parte) + ' % a cobrar' : '') + (ya.notas ? ' · ' + ya.notas : '')).slice(0, 200),
          lineas: lineasFactura(Object.assign({}, ya, { monto: num(ya.monto), paga: '' }), deudaPaga), _factura: true,
        }, usuario);
      }
      escribir('vencimientos', ya);
      return { id: ya.id, asiento: ya.asiento, deuda: '' };
    }
    if (viejas.length && cerrados.has(viejas[0].fecha.slice(0, 7))) {
      // El gasto quedó en un mes cerrado: no se toca el asiento; solo lo que no es contable.
      const deudaAntes = (viejas.find((f) => num(f.haber)) || {}).cuenta;
      if (v.concepto !== ya.concepto || v.cuenta !== ya.cuenta || v.monto !== num(ya.monto) || v.fecha !== ya.fecha || v.vencimiento !== ya.vencimiento
        || (d.deuda && String(d.deuda) !== deudaAntes) || v.comparte !== (ya.comparte || '') || num(v.parte) !== num(ya.parte) || v.paga !== (ya.paga || '')) {
        throw new Error('El gasto de esa factura es de un mes cerrado: solo se pueden cambiar el medio y las notas. Para corregir el resto, borrala (se anula) y anotala de nuevo.');
      }
      Object.assign(ya, { medio: v.medio, notas: v.notas, debito: v.debito, periodo: v.periodo, usuario, actualizado: v.actualizado });
      escribir('vencimientos', ya);
      return { id: ya.id, asiento: ya.asiento };
    }
    if (cerrados.has(v.fecha.slice(0, 7))) throw new Error('El mes ' + v.fecha.slice(0, 7) + ' está cerrado: la factura va con fecha de un mes abierto.');
    const deudaVieja = viejas.find((f) => num(f.haber) && cuentas[f.cuenta] && cuentas[f.cuenta].tipo === 'pasivo');
    // Cualquier cuenta del pasivo que diga "a pagar" (pedido de la usuaria): servicios, cuotas de actividades…
    const pedida = texto(d.deuda, 20);
    if (pedida) {
      const c = cuentas[pedida];
      if (!c || c.tipo !== 'pasivo' || !hoja(pedida) || c.activa === 'no' || c.moneda || !/a pagar/i.test(c.nombre)) {
        throw new Error('La cuenta de la deuda tiene que ser del Pasivo, en pesos y decir "a pagar" en el nombre');
      }
    }
    const deuda = v.paga === 'otro' ? '' : pedida || (deudaVieja ? deudaVieja.cuenta : cuentaFacturasAPagar(usuario));
    v.asiento = viejas.length ? ya.asiento : 'fa-' + v.id;
    const dd = v.vencimiento.split('-').reverse().join('/');
    ACCIONES.asientoGuardar({
      id: v.asiento, fecha: v.fecha, concepto: v.concepto, tipo: 'gasto', cuotas: '', origen: 'manual', vencimiento: v.vencimiento,
      notas: ((v.paga === 'otro' ? 'Factura que paga la otra persona, vence el ' : 'Factura a pagar, vence el ') + dd + (v.comparte ? ' · compartida, ' + num(v.parte) + (v.paga === 'otro' ? ' % suyo' : ' % a cobrar') : '') + (v.notas ? ' · ' + v.notas : '')).slice(0, 200),
      lineas: lineasFactura(v, deuda), _factura: true,
    }, usuario);
    if (ya) { v._fila = ya._fila; escribir('vencimientos', v); } else insertar('vencimientos', v);
    return { id: v.id, asiento: v.asiento, deuda };
  },

  /**
   * Borra una factura sin pagar. Su gasto se borra si el mes está abierto; si está cerrado se anula con un
   * contraasiento con fecha `fecha` (hoy, por defecto), que tiene que ser de un mes abierto.
   */
  vencimientoBorrar: (d, usuario) => {
    const ya = leer('vencimientos').find((x) => x.id === texto(d.id, 40));
    if (!ya) return {};
    const filas = leer('asientos');
    if (pagoVigente(ya, filas)) throw new Error('Esa factura ya está pagada: no se borra (borrá el pago si fue un error).');
    let gasto = '';
    const lineas = ya.asiento ? filas.filter((f) => f.id === ya.asiento) : [];
    if (lineas.length && !filas.some((f) => f.anula === ya.asiento)) {
      if (mesesCerrados().has(lineas[0].fecha.slice(0, 7))) {
        ACCIONES.asientoAnular({ id: ya.asiento, fecha: d.fecha, _factura: true }, usuario);
        gasto = 'anulado';
      } else {
        ACCIONES.asientoBorrar({ id: ya.asiento, _factura: true }, usuario);
        gasto = 'borrado';
      }
    }
    insertar('historial', { fecha: ahoraIso(), accion: 'factura a pagar borrada', usuario, detalle: ya.concepto + ' ' + ya.monto + ' vto ' + ya.vencimiento + (gasto ? ' (gasto ' + gasto + ')' : '') });
    borrarFilas('vencimientos', [ya]);
    return { gasto };
  },

  atajoBorrar: (d) => {
    const ya = leer('atajos').find((x) => x.id === texto(d.id, 40));
    if (ya) borrarFilas('atajos', [ya]);
    return {};
  },

  /**
   * Presupuesto de un mes: { mes, montos: { cuenta: monto } }. Monto 0 o vacío borra esa fila.
   * Solo toca las cuentas que vienen en `montos`.
   */
  presupuestoGuardar: (d, usuario) => {
    const mes = validarMes(d.mes);
    const montos = d.montos || {};
    const cuentas = mapaCuentas();
    const filas = leer('presupuesto').filter((f) => f.mes === mes);
    const borrar = [];
    const nuevas = [];
    Object.keys(montos).forEach((cod) => {
      const c = cuentas[cod];
      if (!c || (c.tipo !== 'gasto' && c.tipo !== 'ingreso')) throw new Error('La cuenta ' + cod + ' no admite presupuesto');
      const monto = redondear(num(montos[cod]));
      if (monto < 0) throw new Error('El presupuesto no puede ser negativo');
      const ya = filas.find((f) => f.cuenta === cod);
      if (ya && !monto) borrar.push(ya);
      else if (ya) { ya.monto = monto; ya.usuario = usuario; ya.actualizado = ahoraIso(); escribir('presupuesto', ya); }
      else if (monto) nuevas.push({ mes, cuenta: cod, monto, usuario, actualizado: ahoraIso() });
    });
    insertarVarias('presupuesto', nuevas);
    if (borrar.length) borrarFilas('presupuesto', borrar);
    return {};
  },

  /**
   * Fechas reales de un resumen: { tarjeta, mes (AAAA-MM), cierre, vencimiento } (AAAA-MM-DD o vacío).
   * Con las dos vacías se borra la fila (vuelve a usarse el día fijo de la tarjeta).
   */
  resumenGuardar: (d, usuario) => {
    const tarjeta = String(d.tarjeta || '');
    const c = leer('cuentas').find((x) => x.codigo === tarjeta);
    if (!c || c.uso !== 'tarjeta') throw new Error('Esa cuenta no es una tarjeta');
    const mes = validarMes(d.mes);
    const fecha = (v, que) => {
      const f = String(v || '');
      if (f && !/^\d{4}-\d{2}-\d{2}$/.test(f)) throw new Error('Fecha de ' + que + ' inválida');
      return f;
    };
    const cierre = fecha(d.cierre, 'cierre');
    const vencimiento = fecha(d.vencimiento, 'vencimiento');
    if (cierre && vencimiento && vencimiento < cierre) throw new Error('El vencimiento no puede ser antes del cierre');
    const ya = leer('resumenes').find((r) => r.tarjeta === tarjeta && r.mes === mes);
    if (!cierre && !vencimiento) { if (ya) borrarFilas('resumenes', [ya]); return {}; }
    const fila = { tarjeta, mes, cierre, vencimiento, actualizado: ahoraIso(), usuario };
    if (ya) { fila._fila = ya._fila; escribir('resumenes', fila); } else insertar('resumenes', fila);
    return {};
  },

  /**
   * Cronograma de un préstamo: { prestamo, pagadas, cuotas: [{ vencimiento: 'AAAA-MM-DD', monto }] }. Reemplaza el cronograma
   * anterior de ese préstamo (solo estas filas, nunca asientos). Sin cuotas, lo borra. `pagadas` (v32) = cuántas cuotas
   * del banco ya se pagaron antes de la primera que se carga: la numeración sigue la del banco (con 7, la primera es la 8).
   */
  cronogramaGuardar: (d, usuario) => {
    const prestamo = String(d.prestamo || '');
    const c = leer('cuentas').find((x) => x.codigo === prestamo);
    if (!c || c.uso !== 'prestamo') throw new Error('Esa cuenta no es un préstamo');
    const pagadas = Math.max(0, Math.min(479, Math.floor(Number(d.pagadas) || 0)));
    const cuotas = (d.cuotas || []).map((q, i) => {
      const venc = String(q.vencimiento || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(venc)) throw new Error('Falta el vencimiento de la cuota ' + (i + 1));
      const monto = Math.round(Number(q.monto) * 100) / 100;
      if (!(monto > 0)) throw new Error('Falta el monto de la cuota ' + (i + 1));
      return { prestamo, cuota: pagadas + i + 1, vencimiento: venc, monto, actualizado: ahoraIso(), usuario };
    });
    if (cuotas.length > 480) throw new Error('Demasiadas cuotas');
    const viejas = leer('cronogramas').filter((r) => r.prestamo === prestamo);
    if (viejas.length) borrarFilas('cronogramas', viejas);
    insertarVarias('cronogramas', cuotas);
    return { cuotas: cuotas.length };
  },

  /**
   * Recordar comercios de tickets: { lista: [{ cuit, concepto, categoria, medio }], soloNuevos }.
   * Actualiza la fila de cada CUIT (o la agrega). Con soloNuevos no toca los que ya están (para subir lo que
   * cada dispositivo tenía guardado antes de la v12). Nunca toca asientos.
   */
  comercioGuardar: (d, usuario) => {
    const lista = (d.lista || []).slice(0, 500);
    const filas = leer('comercios');
    const porCuit = {};
    filas.forEach((r) => { porCuit[r.cuit] = r; });
    const nuevas = [];
    lista.forEach((x) => {
      const cuit = String(x.cuit || '').replace(/\D/g, '');
      if (cuit.length !== 11) return;
      const fila = {
        cuit, concepto: String(x.concepto || '').slice(0, 100), categoria: String(x.categoria || ''), medio: String(x.medio || ''),
        actualizado: ahoraIso(), usuario,
      };
      const ya = porCuit[cuit];
      if (ya) {
        if (d.soloNuevos) return;
        fila._fila = ya._fila;
        escribir('comercios', fila);
      } else if (!nuevas.some((n) => n.cuit === cuit)) nuevas.push(fila);
    });
    if (nuevas.length) insertarVarias('comercios', nuevas);
    return { guardados: nuevas.length };
  },

  /** Cotizaciones del día (DolarAPI), con caché de 30 minutos. Si la fuente falla, devuelve la última guardada. */
  cotizaciones: () => ({ cotizaciones: cotizacionesAlDia(true) }),

  /**
   * Revaluación de las cuentas en moneda extranjera a una fecha: { fecha, cotizaciones: { USD, EUR } }.
   * Lleva el saldo en pesos de cada cuenta a (saldo en la moneda × cotización) con un asiento de ajuste contra
   * "Diferencias de cambio" (ganancia en 4, pérdida en 5): suma al resultado del mes. Nunca toca asientos viejos.
   */
  revaluar: (d, usuario) => {
    const fecha = String(d.fecha || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error('Fecha inválida');
    if (mesesCerrados().has(fecha.slice(0, 7))) throw new Error('El mes ' + fecha.slice(0, 7) + ' está cerrado: revaluá en un mes abierto.');
    const cot = d.cotizaciones || {};
    const cuentas = leer('cuentas').filter((c) => c.moneda && (c.tipo === 'activo' || c.tipo === 'pasivo'));
    const filas = leerMovimientos().filter((f) => f.fecha <= fecha);
    const lineas = [];
    const detalle = [];
    let neto = 0;
    cuentas.forEach((c) => {
      let saldoMoneda = 0;
      let libros = 0;
      filas.forEach((f) => {
        if (f.cuenta !== c.codigo) return;
        const dh = Math.round(num(f.debe) * 100) - Math.round(num(f.haber) * 100);
        libros += c.tipo === 'activo' ? dh : -dh;
        if (f.moneda && num(f.montoOrig)) saldoMoneda += (num(f.debe) ? 1 : -1) * Math.round(num(f.montoOrig) * 100);
      });
      if (!saldoMoneda && !libros) return;
      const cotiz = num(cot[c.moneda]);
      if (!(cotiz > 0)) throw new Error('Falta la cotización de ' + c.moneda);
      const valor = Math.round(saldoMoneda * cotiz);
      const dif = valor - libros;
      detalle.push(c.nombre + ' ' + c.moneda + ' ' + (saldoMoneda / 100) + ' a ' + cotiz);
      if (!dif) return;
      const alDebe = c.tipo === 'activo' ? dif > 0 : dif < 0;
      lineas.push({ cuenta: c.codigo, debe: alDebe ? Math.abs(dif) / 100 : 0, haber: alDebe ? 0 : Math.abs(dif) / 100 });
      neto += (c.tipo === 'activo' ? dif : -dif);
    });
    if (!lineas.length) return { sinCambios: true };
    if (neto > 0) lineas.push({ cuenta: cuentaDifCambio('4', usuario), debe: 0, haber: neto / 100 });
    if (neto < 0) lineas.push({ cuenta: cuentaDifCambio('5', usuario), debe: -neto / 100, haber: 0 });
    const dd = fecha.split('-').reverse().join('/');
    const r = ACCIONES.asientoGuardar({
      id: 'rv-' + nuevoId(), fecha, concepto: 'Diferencia de cambio al ' + dd, tipo: 'ajuste', origen: 'sistema',
      notas: 'Revaluación: ' + detalle.join('; '), lineas,
    }, usuario);
    return { numero: r.numero, id: r.id, neto: neto / 100 };
  },

  /** Índices de inflación (IPC del INDEC), con caché de 12 horas. Si la fuente falla, devuelve los últimos guardados. */
  inflacion: () => ({ ipc: ipcAlDia(true) }),

  /** Configuración de la familia: qué cotización se usa para valuar y, si es manual, los valores. */
  configGuardar: (d, usuario) => {
    const props = PropertiesService.getScriptProperties();
    if (d.cotizacion !== undefined) {
      if (TIPOS_COTIZACION.indexOf(String(d.cotizacion)) < 0) throw new Error('Tipo de cotización desconocido');
      props.setProperty('COTIZ_TIPO', String(d.cotizacion));
    }
    if (d.manual) {
      const m = {};
      MONEDAS.forEach((mon) => { const v = num(d.manual[mon]); if (v > 0) m[mon] = Math.round(v * 10000) / 10000; });
      m.fecha = hoy();
      props.setProperty('COTIZ_MANUAL', JSON.stringify(m));
    }
    if (d.ipcManual) {
      // Inflación mensual en % para los meses que el INDEC todavía no publicó: { 'AAAA-MM': porcentaje }.
      const m = {};
      Object.keys(d.ipcManual).forEach((k) => { const v = d.ipcManual[k]; if (/^\d{4}-\d{2}$/.test(k) && v !== '' && isFinite(Number(v))) m[k] = Number(v); });
      props.setProperty('IPC_MANUAL', JSON.stringify(m));
    }
    insertar('historial', { fecha: ahoraIso(), accion: 'configuración', usuario, detalle: JSON.stringify(d).slice(0, 300) });
    return { config: configFamilia() };
  },

  mesCerrar: (d, usuario) => {
    exigirPin(d.pin);
    const mes = validarMes(d.mes);
    const fila = leer('cierres').find((c) => c.mes === mes);
    if (fila) { fila.cerrado = 'si'; fila.usuario = usuario; fila.fecha = ahoraIso(); escribir('cierres', fila); }
    else insertar('cierres', { mes, cerrado: 'si', usuario, fecha: ahoraIso() });
    insertar('historial', { fecha: ahoraIso(), accion: 'mes cerrado', usuario, detalle: mes });
    return {};
  },

  /**
   * v34: el Historial para verlo en la app, de lo más nuevo a lo más viejo: { saltar, limite }. Solo lee.
   * Devuelve { items: [{ fecha: 'AAAA-MM-DD HH:MM', accion, usuario, detalle }], total }.
   */
  historial: (d) => {
    const sh = hoja('historial');
    const total = Math.max(0, sh.getLastRow() - 1);
    const saltar = Math.max(0, Math.floor(num(d.saltar)));
    const limite = Math.min(500, Math.max(1, Math.floor(num(d.limite)) || 200));
    const hasta = total - saltar; // última fila de datos que se pide
    const n = Math.min(limite, hasta);
    if (n < 1) return { items: [], total };
    const filas = sh.getRange(hasta - n + 2, 1, n, HOJAS.historial.cols.length).getValues();
    const items = filas.map((f) => ({
      // La hoja guarda la fecha con hora: `leer` la recorta al día y acá la hora importa.
      fecha: f[0] instanceof Date ? Utilities.formatDate(f[0], ZONA, 'yyyy-MM-dd HH:mm') : String(f[0]).slice(0, 16),
      accion: String(f[1]), usuario: String(f[2]), detalle: String(f[3]),
    })).reverse();
    return { items, total };
  },

  mesReabrir: (d, usuario) => {
    exigirPin(d.pin);
    const mes = validarMes(d.mes);
    if (ejerciciosCerrados()[mes.slice(0, 4)]) throw new Error('El ejercicio ' + mes.slice(0, 4) + ' está cerrado: para reabrir un mes, primero reabrí el ejercicio.');
    const fila = leer('cierres').find((c) => c.mes === mes);
    if (fila) { fila.cerrado = 'no'; fila.usuario = usuario; fila.fecha = ahoraIso(); escribir('cierres', fila); }
    insertar('historial', { fecha: ahoraIso(), accion: 'mes reabierto', usuario, detalle: mes });
    return {};
  },

  respaldar: (d, usuario) => {
    const copia = respaldar('a pedido de ' + (usuario || 'alguien'));
    return { respaldo: copia };
  },

  /**
   * v28 (pedido de la usuaria, para volver a cargar desde cero con el plan corregido): vacía los
   * movimientos. Con `soloContar` devuelve qué borraría. Si no, con PIN y `confirmar` = 'VACIAR':
   * primero hace un respaldo en Drive y después borra Asientos (incluye aperturas, facturas devengadas,
   * pagos y asientos formales), Vencimientos (facturas) y Cierres. Conserva el plan de cuentas,
   * instrumentos, atajos, presupuesto, cronogramas, fechas de resúmenes y comercios. Queda en Historial.
   */
  movimientosVaciar: (d, usuario) => {
    const asientos = leer('asientos');
    const cuenta = {
      asientos: new Set(asientos.map((l) => l.id)).size,
      lineas: asientos.length,
      facturas: leer('vencimientos').length,
      cierres: leer('cierres').length,
      desde: asientos.reduce((m, l) => (!m || l.fecha < m ? l.fecha : m), ''),
      hasta: asientos.reduce((m, l) => (l.fecha > m ? l.fecha : m), ''),
    };
    if (d.soloContar) return { cuenta };
    exigirPin(d.pin);
    if (d.confirmar !== 'VACIAR') throw new Error('Falta confirmar escribiendo VACIAR');
    const copia = respaldar('antes de vaciar los movimientos, a pedido de ' + (usuario || 'alguien'));
    ['asientos', 'vencimientos', 'cierres'].forEach((k) => {
      const sh = hoja(k);
      const ultima = sh.getLastRow();
      if (ultima > 1) sh.deleteRows(2, ultima - 1);
    });
    insertar('historial', { fecha: ahoraIso(), accion: 'movimientos vaciados', usuario,
      detalle: cuenta.asientos + ' asientos (' + cuenta.lineas + ' líneas, ' + (cuenta.desde || '-') + ' a ' + (cuenta.hasta || '-') + '), '
        + cuenta.facturas + ' facturas y ' + cuenta.cierres + ' cierres. Respaldo previo: ' + copia });
    return { cuenta, respaldo: copia };
  },
};

// ───────────────────────── Estado ─────────────────────────

function estado(mes) {
  const limpiar = (r) => { delete r._fila; return r; };
  const cuentas = leer('cuentas').map(limpiar).map((c) => Object.assign(c, { orden: num(c.orden) }));
  const todas = leer('asientos');
  // `filas`: los movimientos (conceptos, usos, tarjetas…); los asientos del cierre de ejercicio entran en `resumen`
  // (saldos) y van aparte en `formales` (Diario y Mayor).
  const filas = todas.filter((f) => !esFormal(f));
  mes = /^\d{4}-\d{2}$/.test(mes || '') ? mes : hoy().slice(0, 7);

  // Resumen: debe y haber por cuenta y por mes, de toda la historia (es chico).
  const resumen = {};
  // Conceptos: lo último que se usó con cada concepto, para sugerir al cargar.
  const conceptos = {};
  const porId = {};
  // Usos: en cuántos asientos distintos aparece cada cuenta (para el chip de Ajustes).
  const usosIds = {};
  // `resumenCierres`: la parte del resumen que viene de los asientos del cierre de ejercicio (para restarla donde se
  // miran solo los movimientos, como lo prestado y devuelto de un préstamo).
  const resumenCierres = {};
  const sumar = (dest, f) => {
    const m = f.tipo === 'refundicion' || f.tipo === 'cierre' ? f.fecha.slice(0, 4) + '-12~' : f.fecha.slice(0, 7);
    const r = (dest[f.cuenta] = dest[f.cuenta] || {});
    const x = (r[m] = r[m] || [0, 0]);
    x[0] = redondear(x[0] + num(f.debe));
    x[1] = redondear(x[1] + num(f.haber));
  };
  todas.forEach((f) => { sumar(resumen, f); if (esFormal(f)) sumar(resumenCierres, f); });
  filas.forEach((f) => {
    (porId[f.id] = porId[f.id] || []).push(f);
    (usosIds[f.cuenta] = usosIds[f.cuenta] || {})[f.id] = 1;
  });
  const usos = {};
  Object.keys(usosIds).forEach((k) => { usos[k] = Object.keys(usosIds[k]).length; });
  Object.keys(porId).forEach((id) => {
    const ls = porId[id];
    const a = ls[0];
    if (!a.concepto || ['gasto', 'ingreso', 'pago_tarjeta', 'transferencia', 'prestamo'].indexOf(a.tipo) < 0) return;
    const clave = a.concepto.trim().toLowerCase();
    const prev = conceptos[clave];
    if (prev && prev.creado > a.creado) return;
    conceptos[clave] = {
      concepto: a.concepto, tipo: a.tipo, creado: a.creado, veces: (prev ? prev.veces : 0) + 1,
      debe: ls.filter((l) => num(l.debe)).map((l) => l.cuenta),
      haber: ls.filter((l) => num(l.haber)).map((l) => l.cuenta),
    };
  });
  // Número de asiento del ejercicio (script v14): correlativo por año calendario, en orden de fecha y sin huecos
  // (la apertura primero). Se calcula al leer: no se escribe en la planilla. `numero` sigue siendo el número
  // interno de registro, el que figura en Historial.
  const nro = numerosEjercicio(todas, mes.slice(0, 4));
  const asientos = filas.filter((f) => f.fecha.slice(0, 7) === mes).map(limpiar)
    .map((f) => Object.assign(f, { numero: num(f.numero), linea: num(f.linea), debe: num(f.debe), haber: num(f.haber), nro: nro[f.id] || 0 }));
  const formales = todas.filter((f) => esFormal(f) && f.fecha.slice(0, 7) === mes).map(limpiar)
    .map((f) => Object.assign(f, { numero: num(f.numero), linea: num(f.linea), debe: num(f.debe), haber: num(f.haber), nro: nro[f.id] || 0 }));
  // Partidas sin conciliar de bancos y tarjetas de los últimos 24 meses (script v16), para el informe de conciliación.
  const usoDe = {};
  cuentas.forEach((c) => { usoDe[c.codigo] = c.uso; });
  const desdeConc = mesMenos(hoy().slice(0, 7), 23) + '-01';
  const pendientesConciliar = filas.filter((f) => (usoDe[f.cuenta] === 'medio' || usoDe[f.cuenta] === 'tarjeta') && f.conciliado !== 'si' && f.fecha >= desdeConc)
    .slice(-600).map((f) => ({ id: f.id, linea: num(f.linea), fecha: f.fecha, concepto: f.concepto, cuenta: f.cuenta, debe: num(f.debe), haber: num(f.haber) }));
  // Anulados (script v15): { id del original: id del contraasiento }.
  const anulados = {};
  filas.forEach((f) => { if (f.anula) anulados[f.anula] = f.id; });
  const ultimo = filas.reduce((m, f) => (f.fecha > m ? f.fecha : m), '');
  // Tarjetas: las líneas de los últimos 18 meses, para armar los resúmenes y las cuotas en la app.
  // Lo anterior llega resumido como saldo (la app lo calcula con `resumen`).
  const usoTarjeta = {};
  cuentas.forEach((c) => { if (c.uso === 'tarjeta') usoTarjeta[c.codigo] = true; });
  const desdeTarjetas = mesMenos(hoy().slice(0, 7), 17) + '-01';
  // Compras en cuotas: también las cuentas de gasto del asiento (gastos: [[cuenta, monto]]), para que la app pueda
  // mostrar el Balance "por cuota" (script v11). Solo lectura: no cambia nada de la planilla.
  const gastosDe = {};
  filas.forEach((f) => {
    if (f.fecha < desdeTarjetas || String(f.cuenta).charAt(0) !== '5' || !num(f.debe)) return;
    (gastosDe[f.id] = gastosDe[f.id] || []).push([f.cuenta, num(f.debe)]);
  });
  const tarjetas = filas.filter((f) => usoTarjeta[f.cuenta] && f.fecha >= desdeTarjetas)
    .map((f) => {
      const l = { id: f.id, fecha: f.fecha, concepto: f.concepto, cuenta: f.cuenta, debe: num(f.debe), haber: num(f.haber), cuotas: f.cuotas, tipo: f.tipo };
      if (num(f.haber) && f.cuotas && gastosDe[f.id]) l.gastos = gastosDe[f.id];
      return l;
    });
  const presupuesto = leer('presupuesto').map((f) => ({ mes: f.mes, cuenta: f.cuenta, monto: num(f.monto) }));
  // Inversiones: lo que se puso (transferencias y apertura al Debe) y lo que se sacó (transferencias al Haber),
  // para calcular el rendimiento en la app (valor actual − aportado).
  const usoInversion = {};
  cuentas.forEach((c) => { if (c.uso === 'inversion') usoInversion[c.codigo] = true; });
  const inversiones = {};
  filas.forEach((f) => {
    if (!usoInversion[f.cuenta]) return;
    const x = (inversiones[f.cuenta] = inversiones[f.cuenta] || { aportes: 0, retiros: 0 });
    if ((f.tipo === 'transferencia' || f.tipo === 'apertura') && num(f.debe)) x.aportes = redondear(x.aportes + num(f.debe));
    if (f.tipo === 'transferencia' && num(f.haber)) x.retiros = redondear(x.retiros + num(f.haber));
  });
  // Moneda extranjera: saldo en la moneda de cada cuenta (Debe suma, Haber resta) y lo que costó en pesos.
  const monedas = {};
  filas.forEach((f) => {
    if (!f.moneda || !num(f.montoOrig)) return;
    const x = (monedas[f.cuenta] = monedas[f.cuenta] || { moneda: f.moneda, saldo: 0, pesos: 0 });
    const signo = num(f.debe) ? 1 : -1;
    x.saldo = redondear(x.saldo + signo * num(f.montoOrig));
    x.pesos = redondear(x.pesos + num(f.debe) - num(f.haber));
  });

  return {
    mes,
    cuentas,
    asientos,
    resumen,
    usos,
    tarjetas,
    desdeTarjetas,
    presupuesto,
    monedas,
    inversiones,
    resumenes: leer('resumenes').map((r) => ({ tarjeta: r.tarjeta, mes: r.mes, cierre: r.cierre, vencimiento: r.vencimiento })),
    cronogramas: leer('cronogramas').map((r) => ({ prestamo: r.prestamo, cuota: num(r.cuota), vencimiento: r.vencimiento, monto: num(r.monto) })),
    comercios: leer('comercios').map((r) => ({ cuit: r.cuit, concepto: r.concepto, categoria: r.categoria, medio: r.medio })),
    instrumentos: leer('instrumentos').map(limpiar),
    // Facturas a pagar (v17): las pendientes y las pagadas de los últimos 3 meses.
    // Desde v18 también la fecha de la factura, el id de su gasto (devengado) y la cuenta de la deuda.
    vencimientos: facturasEstado(filas),
    cotizaciones: cotizacionesAlDia(false),
    ipc: ipcAlDia(false),
    config: configFamilia(),
    conceptos: Object.keys(conceptos).map((k) => conceptos[k])
      .sort((a, b) => (a.creado < b.creado ? 1 : -1)).slice(0, 400),
    cierres: leer('cierres').filter((c) => c.cerrado === 'si').map((c) => c.mes),
    atajos: leer('atajos').map(limpiar).sort((a, b) => num(a.orden) - num(b.orden)),
    apertura: hayApertura(filas),
    ultimaFecha: ultimo,
    hayPin: !!PropertiesService.getScriptProperties().getProperty('ADMIN_PIN'),
    // La app usa este número para saber qué funciones tiene el script publicado.
    formales,
    resumenCierres,
    pendientesConciliar,
    anulados,
    ejercicios: ejerciciosCerrados(todas),
    version: 34,
  };
}

/** { id: número del asiento en el ejercicio `anio` } ordenando por fecha, apertura primero y después número interno. */
function numerosEjercicio(filas, anio) {
  const datos = {};
  filas.forEach((f) => {
    if (String(f.fecha).slice(0, 4) !== anio || datos[f.id]) return;
    datos[f.id] = { fecha: String(f.fecha), ap: { apertura: 0, reapertura: 0, refundicion: 2, cierre: 3 }[f.tipo] === undefined ? 1 : { apertura: 0, reapertura: 0, refundicion: 2, cierre: 3 }[f.tipo], numero: num(f.numero) };
  });
  const ids = Object.keys(datos).sort((a, b) => {
    const x = datos[a];
    const y = datos[b];
    return x.fecha < y.fecha ? -1 : x.fecha > y.fecha ? 1 : x.ap - y.ap || x.numero - y.numero;
  });
  const r = {};
  ids.forEach((id, i) => { r[id] = i + 1; });
  return r;
}

/** Cuenta de patrimonio donde se acumulan los resultados de cada ejercicio; la crea si no existe. */
/** Gasto devengado de una factura: categoría (D) [+ parte de quien comparte a su cuenta corriente (D)] / deuda (H). */
function lineasFactura(v, deuda) {
  const suya = v.comparte ? redondear(v.monto * num(v.parte) / 100) : 0;
  // La paga la otra persona (v22): nuestra parte es gasto y se la debemos (sale de su cuenta corriente).
  if (v.paga === 'otro') return [{ cuenta: v.cuenta, debe: redondear(v.monto - suya) }, { cuenta: v.comparte, haber: redondear(v.monto - suya) }];
  const ls = [];
  if (redondear(v.monto - suya) > 0) ls.push({ cuenta: v.cuenta, debe: redondear(v.monto - suya) });
  if (suya > 0) ls.push({ cuenta: v.comparte, debe: suya });
  ls.push({ cuenta: deuda, haber: v.monto });
  return ls;
}

/** Cuenta corriente de los gastos compartidos (v21): el crédito a cobrar que ya exista con ese nombre, o la crea. */
function cuentaCompartida(usuario) {
  const cuentas = leer('cuentas');
  const hoja = (c) => !cuentas.some((x) => x.padre === c.codigo);
  const c = cuentas.find((x) => x.uso === 'credito' && x.activa !== 'no' && !x.moneda && hoja(x) && /compartid|corriente/i.test(x.nombre));
  if (c) return c.codigo;
  // v24: dentro del rubro "Créditos" del Activo (activo corriente), que se crea si no existe.
  let g = cuentas.find((x) => x.padre === '1' && !x.uso && x.activa !== 'no' && /^cr[eé]ditos?\b/i.test(x.nombre));
  if (!g) g = guardarCuenta({ nombre: 'Créditos', padre: '1', uso: '' }, usuario);
  return guardarCuenta({ nombre: 'Cta. cte. gastos compartidos', padre: g.codigo, uso: 'credito' }, usuario).codigo;
}

/**
 * Pasivo de las facturas devengadas (script v18): la deuda a pagar de servicios o impuestos que ya exista (la primera
 * activa, sin subcuentas) o, si no hay, "Servicios e impuestos a pagar" en el Pasivo, con uso deuda.
 */
function cuentaFacturasAPagar(usuario) {
  const cuentas = leer('cuentas');
  const hoja = (c) => !cuentas.some((x) => x.padre === c.codigo);
  const c = cuentas.find((x) => x.tipo === 'pasivo' && x.activa !== 'no' && !x.moneda && hoja(x) && /a pagar/i.test(x.nombre) && /servicio|impuesto/i.test(x.nombre));
  if (c) return c.codigo;
  // v25: dentro del rubro "Deudas a pagar" del Pasivo, que se crea si no existe.
  let g = cuentas.find((x) => x.padre === '2' && !x.uso && x.activa !== 'no' && /^deudas?\b/i.test(x.nombre));
  if (!g) g = guardarCuenta({ nombre: 'Deudas a pagar', padre: '2', uso: '' }, usuario);
  return guardarCuenta({ nombre: 'Servicios e impuestos a pagar', padre: g.codigo, uso: 'deuda' }, usuario).codigo;
}

/** Facturas para la app: las pendientes y las pagadas que vencían desde hace 2 meses, con el pago vigente. */
function facturasEstado(filas) {
  const desde = mesMenos(hoy().slice(0, 7), 2) + '-01';
  const deudaDe = {};
  const haberDe = {}; // v19: la cuenta del Haber de cada asiento (en el pago de una factura, el medio con que se pagó)
  filas.forEach((f) => {
    if (num(f.haber) && String(f.id).indexOf('fa-') === 0 && String(f.cuenta).charAt(0) === '2') deudaDe[f.id] = f.cuenta;
    if (num(f.haber) && !haberDe[f.id]) haberDe[f.id] = f.cuenta;
  });
  return leer('vencimientos').map((v) => Object.assign({}, v, { pagado: pagoVigente(v, filas) ? v.pagado : '' }))
    .filter((v) => !v.pagado || v.vencimiento >= desde)
    .map((v) => ({
      id: v.id, concepto: v.concepto, cuenta: v.cuenta, monto: num(v.monto), fecha: v.fecha || '', vencimiento: v.vencimiento,
      medio: v.medio, notas: v.notas, pagado: v.pagado, usuario: v.usuario, asiento: v.asiento || '', deuda: deudaDe[v.asiento] || '',
      medioPago: v.pagado ? haberDe[v.pagado] || '' : '', debito: v.debito === 'si' ? 'si' : '', comparte: v.comparte || '', parte: num(v.parte) || 0, paga: v.paga === 'otro' ? 'otro' : '', periodo: v.periodo || '',
    }));
}

/** Si la factura tiene un pago que sigue en pie (no se borró ni se anuló). */
function pagoVigente(v, filas) {
  if (!v.pagado) return false;
  return filas.some((f) => f.id === v.pagado) && !filas.some((f) => f.anula === v.pagado);
}

function cuentaResultadosNoAsignados(usuario) {
  const cuentas = leer('cuentas');
  const hoja = (c) => !cuentas.some((x) => x.padre === c.codigo);
  const c = cuentas.find((x) => x.padre === '3' && x.codigo !== '3.1' && /resultado/i.test(x.nombre) && hoja(x));
  if (c) return c.codigo;
  return guardarCuenta({ nombre: 'Resultados no asignados', padre: '3' }, usuario).codigo;
}

/** Alta o edición de una cuenta del plan. Sin código, se le asigna el siguiente libre bajo `padre`. */
function guardarCuenta(d, usuario) {
  const cuentas = leer('cuentas');
  const nombre = texto(d.nombre, 60);
  if (!nombre) throw new Error('Falta el nombre de la cuenta');
  let c = d.codigo ? cuentas.find((x) => x.codigo === String(d.codigo)) : null;
  if (!c) {
    const padre = String(d.padre || '');
    if (!cuentas.some((x) => x.codigo === padre)) throw new Error('No existe la cuenta madre ' + padre);
    if (cuentas.some((x) => x.padre === padre && x.nombre.toLowerCase() === nombre.toLowerCase() && x.activa !== 'no')) {
      throw new Error('Ya existe "' + nombre + '"');
    }
    const codigo = d.codigo && !cuentas.some((x) => x.codigo === String(d.codigo))
      ? String(d.codigo) : siguienteCodigo(cuentas, padre);
    c = { codigo, padre, tipo: tipoDe(codigo), orden: cuentas.filter((x) => x.padre === padre).length };
    c.nombre = nombre;
    c.uso = validarUso(d.uso, c.tipo);
    c.activa = d.activa === 'no' ? 'no' : 'si';
    c.cierre = dia(d.cierre);
    c.vencimiento = dia(d.vencimiento);
    c.fijo = c.tipo === 'gasto' && d.fijo === 'si' ? 'si' : '';
    c.moneda = validarMoneda(d.moneda, c.tipo);
    c.vida = c.uso === 'bien' && num(d.vida) > 0 ? Math.round(num(d.vida) * 10) / 10 : '';
    c.regulariza = d.regulariza && cuentas.some((x) => x.codigo === String(d.regulariza)) ? String(d.regulariza) : '';
    c.clase = c.uso === 'medio' ? texto(d.clase, 30) : '';
    c.actualizado = ahoraIso();
    c.usuario = usuario;
    insertar('cuentas', c);
    return { codigo };
  }
  if (CUENTAS_BASE.some((b) => b[0] === c.codigo) && d.activa === 'no') {
    throw new Error('Esa cuenta la necesita la app y no se puede desactivar');
  }
  c.nombre = nombre;
  if (d.uso !== undefined) c.uso = validarUso(d.uso, c.tipo);
  if (d.activa !== undefined) c.activa = d.activa === 'no' ? 'no' : 'si';
  if (d.cierre !== undefined) c.cierre = dia(d.cierre);
  if (d.vencimiento !== undefined) c.vencimiento = dia(d.vencimiento);
  if (d.orden !== undefined) c.orden = num(d.orden);
  if (d.fijo !== undefined) c.fijo = c.tipo === 'gasto' && d.fijo === 'si' ? 'si' : '';
  if (d.clase !== undefined) c.clase = c.uso === 'medio' ? texto(d.clase, 30) : '';
  if (d.vida !== undefined && c.uso === 'bien') c.vida = num(d.vida) > 0 ? Math.round(num(d.vida) * 10) / 10 : '';
  if (d.moneda !== undefined && validarMoneda(d.moneda, c.tipo) !== String(c.moneda || '')) {
    if (leer('asientos').some((f) => f.cuenta === c.codigo)) {
      throw new Error('No se puede cambiar la moneda de una cuenta que ya tiene movimientos');
    }
    c.moneda = validarMoneda(d.moneda, c.tipo);
  }
  c.actualizado = ahoraIso();
  c.usuario = usuario;
  escribir('cuentas', c);
  return { codigo: c.codigo };
}

/**
 * Mientras no haya ningún movimiento, los códigos siguen el orden a mano y no dejan huecos.
 * Desde el primer movimiento quedan fijos (las cuentas nuevas toman el siguiente libre).
 * Devuelve { codigoViejo: codigoNuevo } con los que cambiaron.
 */
/** v25: { código viejo → nuevo } de una cuenta y sus subcuentas. */
function mapaFamilia(cuentas, codigo, nuevo) {
  const mapa = {};
  cuentas.filter((x) => x.codigo === codigo || x.codigo.indexOf(codigo + '.') === 0).forEach((x) => { mapa[x.codigo] = nuevo + x.codigo.slice(codigo.length); });
  return mapa;
}

/**
 * v25: cambia códigos de cuenta en todas las hojas (Cuentas, Asientos, Vencimientos, Atajos, Comercios, Presupuesto,
 * Cronogramas, Resumenes) sin tocar montos ni fechas, y lo anota en el Historial. `padres` = { código → padre nuevo }.
 * Rechaza si hay movimientos en meses cerrados o si ya hay asientos con alguno de los códigos nuevos.
 */
function aplicarCodigos(cuentas, mapa, padres, usuario, accion, nombre) {
  const nuevos = Object.keys(mapa).map((k) => mapa[k]);
  const asientos = leer('asientos');
  if (asientos.some((f) => nuevos.indexOf(String(f.cuenta)) >= 0 && !mapa[f.cuenta])) throw new Error('Hay movimientos viejos con el código ' + nuevos.join(', ') + ': no se puede usar');
  if (cuentas.some((x) => nuevos.indexOf(x.codigo) >= 0 && !mapa[x.codigo])) throw new Error('El código ' + nuevos.join(', ') + ' ya está usado');
  const cerrados = mesesCerrados();
  const usadas = asientos.filter((f) => mapa[f.cuenta]);
  const enCerrados = usadas.map((f) => f.fecha.slice(0, 7)).filter((m, i, a) => cerrados.has(m) && a.indexOf(m) === i);
  if (enCerrados.length) throw new Error('Tiene movimientos en meses cerrados (' + enCerrados.join(', ') + '): reabrilos primero o dejala como está.');
  const ahora = ahoraIso();
  cuentas.forEach((x) => {
    let cambio = false;
    const viejo = x.codigo;
    if (mapa[viejo]) { x.codigo = mapa[viejo]; cambio = true; }
    if (padres[viejo]) { x.padre = padres[viejo]; cambio = true; } else if (mapa[x.padre]) { x.padre = mapa[x.padre]; cambio = true; }
    if (mapa[x.regulariza]) { x.regulariza = mapa[x.regulariza]; cambio = true; }
    if (cambio) { x.actualizado = ahora; escribir('cuentas', x); }
  });
  usadas.forEach((f) => { f.cuenta = mapa[f.cuenta]; f.actualizado = ahora; escribir('asientos', f); });
  [['vencimientos', ['cuenta', 'medio', 'comparte']], ['atajos', ['categoria', 'medio']], ['comercios', ['categoria', 'medio']],
    ['presupuesto', ['cuenta']], ['cronogramas', ['prestamo']], ['resumenes', ['tarjeta']], ['instrumentos', ['cuenta']]].forEach(([k, campos]) => {
    leer(k).forEach((f) => {
      let cambio = false;
      campos.forEach((x) => { if (mapa[f[x]]) { f[x] = mapa[f[x]]; cambio = true; } });
      if (cambio) escribir(k, f);
    });
  });
  insertar('historial', {
    fecha: ahora, accion, usuario,
    detalle: Object.keys(mapa).map((k) => k + ' → ' + mapa[k]).join(', ') + ' ' + nombre + ' · ' + usadas.length + ' líneas de asientos',
  });
  return { movidas: usadas.length };
}

/** v25: el primer código libre entre las hermanas de `c` que sea más bajo que el suyo (o '' si no hay). */
function codigoLibreAntes(cuentas, c) {
  const padre = String(c.padre || '');
  const n = Number(String(c.codigo).slice(padre.length + 1));
  const fijas = CUENTAS_BASE.map((b) => b[0]);
  for (let k = 1; k < n; k++) {
    const cand = padre + '.' + k;
    if (padre.indexOf('.') < 0 && k === 9) continue;
    if (fijas.indexOf(cand) >= 0 || cuentas.some((x) => x.codigo === cand || x.codigo.indexOf(cand + '.') === 0)) continue;
    return cand;
  }
  return '';
}

function renumerar() {
  const cambios = {};
  if (leer('asientos').length) return cambios;
  const cuentas = leer('cuentas');
  const fijas = CUENTAS_BASE.map((b) => b[0]);
  const nuevos = {};
  const recorrer = (padreViejo, padreNuevo) => {
    const hijas = cuentas.filter((c) => c.padre === padreViejo && fijas.indexOf(c.codigo) < 0)
      .sort((a, b) => num(a.orden) - num(b.orden) || String(a.codigo).localeCompare(String(b.codigo), 'es', { numeric: true }));
    let n = 1;
    hijas.forEach((c) => {
      // Los .9 de primer nivel quedan para la app (diferencias de arqueo) y no se pisan las cuentas fijas.
      while (fijas.indexOf(padreNuevo + '.' + n) >= 0 || (padreNuevo.indexOf('.') < 0 && n === 9)) n++;
      const nuevo = padreNuevo + '.' + n++;
      nuevos[c.codigo] = { codigo: nuevo, padre: padreNuevo };
      recorrer(c.codigo, nuevo);
    });
  };
  ['1', '2', '3', '4', '5'].forEach((r) => recorrer(r, r));
  cuentas.forEach((c) => {
    const m = nuevos[c.codigo];
    if (!m || (m.codigo === c.codigo && m.padre === c.padre)) return;
    cambios[c.codigo] = m.codigo;
    c.codigo = m.codigo;
    c.padre = m.padre;
    escribir('cuentas', c);
  });
  if (Object.keys(cambios).length) {
    // v30 (bug al rearmar el plan después de vaciar los movimientos): además de los atajos, siguen a la cuenta
    // la regularizadora de un bien, los instrumentos, el presupuesto, los cronogramas, las fechas de resúmenes y los comercios.
    cuentas.forEach((c) => { if (cambios[c.regulariza]) { c.regulariza = cambios[c.regulariza]; escribir('cuentas', c); } });
    [['vencimientos', ['cuenta', 'medio', 'comparte']], ['atajos', ['categoria', 'medio']], ['comercios', ['categoria', 'medio']],
      ['presupuesto', ['cuenta']], ['cronogramas', ['prestamo']], ['resumenes', ['tarjeta']], ['instrumentos', ['cuenta']]].forEach(([k, campos]) => {
      leer(k).forEach((f) => {
        let cambio = false;
        campos.forEach((x) => { if (cambios[f[x]]) { f[x] = cambios[f[x]]; cambio = true; } });
        if (cambio) escribir(k, f);
      });
    });
  }
  return cambios;
}

function hayApertura(filas) {
  return (filas || leer('asientos')).some((f) => f.tipo === 'apertura');
}

// ───────────────────────── Respaldo ─────────────────────────

/** Lo dispara el trigger que crea `setup`, el día 1 de cada mes. */
function respaldoMensual() {
  respaldar('automático');
}

function respaldar(motivo) {
  const ss = planilla();
  const carpetas = DriveApp.getFoldersByName(CARPETA_RESPALDO);
  const carpeta = carpetas.hasNext() ? carpetas.next() : DriveApp.createFolder(CARPETA_RESPALDO);
  const nombre = 'Hogareña ' + Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd HH.mm');
  DriveApp.getFileById(ss.getId()).makeCopy(nombre, carpeta);
  insertar('historial', { fecha: ahoraIso(), accion: 'respaldo', usuario: 'sistema', detalle: nombre + ' (' + motivo + ')' });
  return nombre;
}

// ───────────────────────── Validaciones contables ─────────────────────────

/** Revisa el asiento: fecha, tipo, líneas con montos positivos y Debe igual a Haber. */
function validarAsiento(d) {
  const a = {
    id: texto(d.id, 40),
    fecha: String(d.fecha || ''),
    concepto: texto(d.concepto, 100),
    tipo: String(d.tipo || ''),
    cuotas: texto(d.cuotas, 20),
    notas: texto(d.notas, 200),
    origen: ORIGENES.indexOf(d.origen) >= 0 ? d.origen : 'manual',
    vencimiento: String(d.vencimiento || ''),
    lineas: [],
  };
  if (a.vencimiento && !/^\d{4}-\d{2}-\d{2}$/.test(a.vencimiento)) throw new Error('Fecha de vencimiento inválida');
  if (!/^[\w-]{6,40}$/.test(a.id)) throw new Error('Falta el identificador del asiento');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.fecha)) throw new Error('Fecha inválida');
  if (TIPOS_ASIENTO.indexOf(a.tipo) < 0) throw new Error('Tipo de movimiento inválido');
  if (!a.concepto) throw new Error('Falta el concepto');
  let debe = 0;
  let haber = 0;
  (d.lineas || []).forEach((l) => {
    const linea = { cuenta: String(l.cuenta || ''), debe: redondear(num(l.debe)), haber: redondear(num(l.haber)) };
    if (!linea.cuenta) throw new Error('Falta una cuenta');
    if (l.conciliado === 'si') linea.conciliado = 'si'; // solo se usa en lo importado del extracto (v16)
    if (l.moneda) {
      if (MONEDAS.indexOf(String(l.moneda)) < 0) throw new Error('Moneda desconocida: ' + l.moneda);
      linea.moneda = String(l.moneda);
      linea.montoOrig = redondear(num(l.montoOrig));
      linea.cotizacion = Math.round(num(l.cotizacion) * 10000) / 10000;
      if (linea.montoOrig <= 0 || linea.cotizacion <= 0) throw new Error('Falta el monto en ' + linea.moneda + ' o la cotización');
    }
    if (linea.debe < 0 || linea.haber < 0) throw new Error('Los montos van en positivo');
    if (linea.debe && linea.haber) throw new Error('Cada línea va al Debe o al Haber, no a los dos');
    if (!linea.debe && !linea.haber) return;
    debe += Math.round(linea.debe * 100);
    haber += Math.round(linea.haber * 100);
    a.lineas.push(linea);
  });
  if (a.lineas.length < 2) throw new Error('El asiento necesita al menos dos cuentas con monto');
  if (debe !== haber) {
    throw new Error('El asiento no balancea: Debe $ ' + (debe / 100).toFixed(2) + ' y Haber $ ' + (haber / 100).toFixed(2));
  }
  return a;
}

function exigirPin(pin, permitirSinPin) {
  const actual = PropertiesService.getScriptProperties().getProperty('ADMIN_PIN');
  if (!actual && permitirSinPin) return;
  if (!actual) throw new Error('Primero hay que definir el PIN de administración en Ajustes');
  if (String(pin || '') !== actual) throw new Error('Esto necesita el PIN de administración');
}

function mesesCerrados() {
  return new Set(leer('cierres').filter((c) => c.cerrado === 'si').map((c) => c.mes));
}

function mapaCuentas() {
  const m = {};
  leer('cuentas').forEach((c) => { m[c.codigo] = c; });
  return m;
}

function siguienteCodigo(cuentas, padre) {
  const hijos = cuentas.filter((c) => c.padre === padre).map((c) => num(c.codigo.split('.').pop()));
  let n = 1;
  // Los .9 quedan para cuentas de la app (diferencias de arqueo).
  while (hijos.indexOf(n) >= 0 || (padre.indexOf('.') < 0 && n === 9)) n++;
  return padre + '.' + n;
}

function tipoDe(codigo) {
  return TIPOS_CUENTA[String(codigo).charAt(0)] || '';
}

function padreDe(codigo) {
  const p = String(codigo).split('.');
  p.pop();
  return p.join('.');
}

function validarUso(uso, tipo) {
  const u = String(uso || '');
  // `inversion` (script v7): plazos fijos, fondos y acciones. `bien` (script v13): auto, casa (activo que no es plata disponible).
  // `credito` y `deuda` (script v16): lo devengado a cobrar y a pagar (servicios, aguinaldo, percepciones a recuperar).
  if (tipo === 'activo' && (u === 'medio' || u === 'prestamo' || u === 'inversion' || u === 'bien' || u === 'credito')) return u;
  if (tipo === 'pasivo' && (u === 'tarjeta' || u === 'prestamo' || u === 'deuda')) return u;
  return '';
}

// ───────────────────────── Cotizaciones ─────────────────────────

/**
 * Correr una vez desde el editor después de pegar el script v5: pide permiso para conectarse a internet
 * (DolarAPI) y muestra la cotización en el registro. Sin ese permiso, la app no puede traer cotizaciones.
 */
function probarCotizaciones() {
  CacheService.getScriptCache().remove('COTIZ');
  const c = cotizacionesAlDia(true);
  Logger.log('Dólar MEP: ' + JSON.stringify(c.USD.bolsa) + ' · Oficial: ' + JSON.stringify(c.USD.oficial) + ' · Euro: ' + JSON.stringify(c.EUR.oficial));
}

function validarMoneda(m, tipo) {
  const v = String(m || '').toUpperCase();
  if (!v) return '';
  if (MONEDAS.indexOf(v) < 0) throw new Error('Moneda desconocida: ' + m);
  if (tipo !== 'activo' && tipo !== 'pasivo') throw new Error('Solo las cuentas de activo o pasivo pueden estar en otra moneda');
  return v;
}

/** Cuenta de resultado para las diferencias de cambio ('4' ganancia, '5' pérdida); la crea si no existe. */
function cuentaDifCambio(raiz, usuario) {
  const nombre = raiz === '4' ? NOMBRE_DIF_GANANCIA : NOMBRE_DIF_PERDIDA;
  const ya = leer('cuentas').find((c) => c.padre === raiz && c.nombre === nombre);
  if (ya) return ya.codigo;
  return guardarCuenta({ padre: raiz, nombre }, usuario).codigo;
}

function configFamilia() {
  const props = PropertiesService.getScriptProperties();
  let manual = {};
  try { manual = JSON.parse(props.getProperty('COTIZ_MANUAL') || '{}'); } catch (e) { manual = {}; }
  let ipcManual = {};
  try { ipcManual = JSON.parse(props.getProperty('IPC_MANUAL') || '{}'); } catch (e) { ipcManual = {}; }
  return { cotizacion: props.getProperty('COTIZ_TIPO') || 'oficial', manual, ipcManual };
}

/**
 * Cotizaciones: { fecha, actualizado, fuente, USD: { bolsa: { compra, venta }, oficial, blue, … }, EUR: { oficial } }.
 * Con `buscar`, las pide a DolarAPI (si la caché de 30 minutos venció) y guarda la última buena en una propiedad.
 * Sin `buscar` (en `estado`, para no demorarlo) devuelve la última guardada. Si la fuente falla, también.
 */
function cotizacionesAlDia(buscar) {
  const props = PropertiesService.getScriptProperties();
  const guardada = () => { try { return JSON.parse(props.getProperty('COTIZ') || 'null'); } catch (e) { return null; } };
  if (!buscar) return guardada();
  const cache = CacheService.getScriptCache();
  const enCache = cache.get('COTIZ');
  if (enCache) return JSON.parse(enCache);
  try {
    const dolares = JSON.parse(UrlFetchApp.fetch(URL_DOLARES, { muteHttpExceptions: false }).getContentText());
    const euro = JSON.parse(UrlFetchApp.fetch(URL_EURO, { muteHttpExceptions: false }).getContentText());
    const c = { fecha: hoy(), actualizado: ahoraIso(), fuente: 'DolarAPI', USD: {}, EUR: {} };
    (dolares || []).forEach((x) => { if (x && x.casa) c.USD[x.casa] = { compra: num(x.compra), venta: num(x.venta), fecha: x.fechaActualizacion || '' }; });
    if (euro && euro.casa) c.EUR[euro.casa] = { compra: num(euro.compra), venta: num(euro.venta), fecha: euro.fechaActualizacion || '' };
    if (!c.USD.oficial && !c.USD.bolsa) throw new Error('Respuesta sin cotizaciones');
    props.setProperty('COTIZ', JSON.stringify(c));
    cache.put('COTIZ', JSON.stringify(c), 1800);
    return c;
  } catch (e) {
    const g = guardada();
    if (g) { g.error = 'No se pudo actualizar: se usa la última guardada'; return g; }
    throw new Error('No se pudo obtener la cotización (' + e.message + '). Cargala a mano en Ajustes.');
  }
}

/** Fuentes del IPC nacional del INDEC. Devuelven { 'AAAA-MM': índice }; la base del índice no importa porque solo se usan cocientes. */
const FUENTES_IPC = [
  {
    nombre: 'INDEC (datos.gob.ar)',
    url: URL_IPC,
    leer: (texto) => {
      const serie = {};
      (JSON.parse(texto).data || []).forEach((x) => { if (x && x[0] && x[1] !== null) serie[String(x[0]).slice(0, 7)] = Math.round(Number(x[1]) * 10000) / 10000; });
      return serie;
    },
  },
  {
    // ArgentinaDatos publica la variación mensual (%) del INDEC: se arma el índice acumulando desde 100.
    nombre: 'INDEC (ArgentinaDatos)',
    url: 'https://api.argentinadatos.com/v1/finanzas/indices/inflacion',
    leer: (texto) => {
      const filas = (JSON.parse(texto) || []).filter((x) => x && x.fecha && x.valor !== null && x.valor !== undefined)
        .sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
      const serie = {};
      let indice = 100;
      filas.forEach((x) => { indice *= 1 + Number(x.valor) / 100; serie[String(x.fecha).slice(0, 7)] = Math.round(indice * 10000) / 10000; });
      return serie;
    },
  },
];

/**
 * IPC: { fuente, actualizado, serie: { 'AAAA-MM': índice } }. Con `buscar`, lo pide a datos.gob.ar o, si falla, a ArgentinaDatos (caché de 12 horas)
 * y guarda el último bueno en la propiedad IPC; sin `buscar`, devuelve el guardado.
 */
function ipcAlDia(buscar) {
  const props = PropertiesService.getScriptProperties();
  const guardado = () => { try { return JSON.parse(props.getProperty('IPC') || 'null'); } catch (e) { return null; } };
  if (!buscar) return guardado();
  const cache = CacheService.getScriptCache();
  const enCache = cache.get('IPC');
  if (enCache) return JSON.parse(enCache);
  try {
    let ipc = null;
    const errores = [];
    // Dos fuentes del mismo dato del INDEC: si una se cae, se usa la otra.
    for (const f of FUENTES_IPC) {
      try {
        const serie = f.leer(UrlFetchApp.fetch(f.url, { muteHttpExceptions: false }).getContentText());
        if (!Object.keys(serie).length) throw new Error('respuesta sin datos');
        ipc = { fuente: f.nombre, actualizado: ahoraIso(), serie };
        break;
      } catch (err) { errores.push(f.nombre + ': ' + err.message); }
    }
    if (!ipc) throw new Error(errores.join(' · '));
    props.setProperty('IPC', JSON.stringify(ipc));
    cache.put('IPC', JSON.stringify(ipc), 21600);
    return ipc;
  } catch (e) {
    const g = guardado();
    if (g) { g.error = 'No se pudo actualizar: se usan los últimos datos guardados'; return g; }
    throw new Error('No se pudo obtener el IPC (' + e.message + '). Podés cargar la inflación mensual a mano en Ajustes.');
  }
}

/** Correr una vez desde el editor para comprobar que llega el IPC (usa el mismo permiso que las cotizaciones). */
function probarInflacion() {
  CacheService.getScriptCache().remove('IPC');
  const ipc = ipcAlDia(true);
  const meses = Object.keys(ipc.serie).sort();
  Logger.log('IPC: ' + meses.length + ' meses, el último ' + meses[meses.length - 1] + ' = ' + ipc.serie[meses[meses.length - 1]]);
}

function mesMenos(mes, n) {
  let [a, m] = mes.split('-').map(Number);
  m -= n;
  while (m < 1) { m += 12; a--; }
  return a + '-' + String(m).padStart(2, '0');
}

function validarMes(m) {
  if (!/^\d{4}-\d{2}$/.test(String(m || ''))) throw new Error('Mes inválido');
  return String(m);
}

function dia(v) {
  const n = Math.round(num(v));
  return n >= 1 && n <= 31 ? n : '';
}

function describir(lineas) {
  const a = lineas[0];
  return [a.fecha, a.concepto].concat(lineas.map((l) => l.cuenta + (num(l.debe) ? ' D ' + l.debe : ' H ' + l.haber))).join(' · ');
}

// ───────────────────────── Planilla ─────────────────────────

const formatoRevisado = {};

function hoja(k) {
  const ss = planilla();
  const h = HOJAS[k];
  let sh = ss.getSheetByName(h.nombre);
  if (!sh) {
    // Hojas agregadas en versiones nuevas: se crean solas la primera vez.
    sh = ss.insertSheet(h.nombre);
    sh.getRange(1, 1, 1, h.cols.length).setValues([h.cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
    formatoTexto(sh, h);
    return sh;
  }
  if (sh.getLastColumn() < h.cols.length) {
    sh.getRange(1, 1, 1, h.cols.length).setValues([h.cols]).setFontWeight('bold');
  }
  // v24: las columnas de texto que se agregaron después (por ejemplo `comparte` en Vencimientos) se formatean una vez
  // como texto, para que Sheets no convierta un código como "1.3" en número.
  if (!formatoRevisado[k]) {
    formatoRevisado[k] = true;
    const props = PropertiesService.getScriptProperties();
    const clave = 'FORMATO_' + k;
    if (props.getProperty(clave) !== '26') { formatoTexto(sh, h); props.setProperty(clave, '26'); }
  }
  return sh;
}

function leer(k) {
  const h = HOJAS[k];
  const sh = hoja(k);
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, h.cols.length).getValues()
    .map((fila, i) => {
      const o = { _fila: i + 2 };
      // v24: lo que va como texto se lee como texto aunque Sheets lo haya guardado como número (códigos de cuenta).
      h.cols.forEach((c, j) => { const x = normalizar(fila[j]); o[c] = typeof x === 'number' && h.texto.includes(c) ? String(x) : x; });
      return o;
    })
    .filter((o) => h.cols.some((c) => o[c] !== ''));
}

function normalizar(v) {
  if (v instanceof Date) return Utilities.formatDate(v, ZONA, 'yyyy-MM-dd');
  if (typeof v === 'number') return v;
  return v === null || v === undefined ? '' : String(v);
}

function aFila(k, o) {
  return HOJAS[k].cols.map((c) => (o[c] === undefined || o[c] === null ? '' : o[c]));
}

function insertar(k, o) {
  insertarVarias(k, [o]);
}

function insertarVarias(k, lista) {
  if (!lista.length) return;
  const sh = hoja(k);
  const fila = sh.getLastRow() + 1;
  sh.getRange(fila, 1, lista.length, HOJAS[k].cols.length).setValues(lista.map((o) => aFila(k, o)));
}

function escribir(k, o) {
  hoja(k).getRange(o._fila, 1, 1, HOJAS[k].cols.length).setValues([aFila(k, o)]);
}

/** Borra filas de abajo hacia arriba para que no se corran los números de fila. */
function borrarFilas(k, filas) {
  const sh = hoja(k);
  filas.map((f) => f._fila).sort((a, b) => b - a).forEach((n) => sh.deleteRow(n));
}

// ───────────────────────── Utilidades ─────────────────────────

function texto(v, max) {
  return String(v === undefined || v === null ? '' : v).trim().slice(0, max);
}

function num(v) {
  const n = Number(v);
  return isFinite(n) ? n : 0;
}

function redondear(n) {
  return Math.round(n * 100) / 100;
}

function nuevoId() {
  return Utilities.getUuid().slice(0, 8);
}

function ahoraIso() {
  return Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd HH:mm:ss');
}

function hoy() {
  return Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd');
}
