// Hogareña — contabilidad del hogar con partida doble.
// App web sin compilación: habla con un Apps Script pegado a una planilla de Google Sheets.
'use strict';

const VERSION = '2.78.1';
// Versión mínima del script que esta app necesita (la manda `estado`).
const VERSION_SCRIPT = 34;
const LS_CONFIG = 'hog.config';
const LS_CACHE = 'hog.cache';
const LS_COLA = 'hog.cola';
const LS_ULTIMOS = 'hog.ultimos';
const LS_FONDEO = 'hog.fondeo'; // por préstamo: de qué cuenta se pasa la plata antes de pagar la cuota (por dispositivo)
/** Comercios ya cargados con ticket: { cuit: { concepto, categoria, medio } }. Desde el script v12 viven en la planilla
 * (hoja Comercios, `estado.comercios`); esto queda como respaldo con un script viejo y se sube solo una vez. */
const LS_CUITS = 'hog.cuits';
const SS_PIN = 'hog.pin';

const $ = (sel, raiz = document) => raiz.querySelector(sel);
const $$ = (sel, raiz = document) => [...raiz.querySelectorAll(sel)];
const C = window.Contable;

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const TIPOS_MOV = {
  gasto: 'Gasto', ingreso: 'Ingreso', pago_tarjeta: 'Pago de tarjeta', transferencia: 'Transferencia', prestamo: 'Préstamo',
  apertura: 'Apertura', ajuste: 'Ajuste', arqueo: 'Arqueo',
  refundicion: 'Refundición de resultados', cierre: 'Cierre del ejercicio', reapertura: 'Apertura del ejercicio',
};

const app = {
  mes: hoyIso().slice(0, 7),
  vista: 'movimientos',
  sub: 'planilla',
  estado: null,          // lo último que mandó el script para app.mes
  tipo: 'gasto',
  editando: null,        // asiento que se está editando
  origen: 'manual',
  filtros: { buscar: '', tipo: '', rubro: '', categoria: '', medio: '', quien: '' },
  volverA: null,         // { vista, mes, y, texto } si se llegó tocando un resumen (detalle.js)
  mayorCuenta: '',
  balanceMeses: 6,
  balanceCeros: localStorage.getItem('hog.balanceCeros') === '1', // mostrar rubros sin movimientos en el período
  saldosCeros: localStorage.getItem('hog.saldosCeros') === '1',   // mostrar cuentas con saldo $ 0,00
  balanceCuotas: localStorage.getItem('hog.balanceCuotas') === '1', // Balance con las compras en cuotas repartidas
  pin: sessionStorage.getItem(SS_PIN) || '',
  deshacer: null,
  pendientes: 0,
  filaEdit: null,        // id del movimiento que se edita en la grilla (PC)
  filaActiva: null,      // fila de la grilla que se está guardando (para mostrar los errores ahí)
};

let config = leerLS(LS_CONFIG, {});
let cola = leerLS(LS_COLA, []);
let enLinea = navigator.onLine !== false;

function leerLS(k, def) {
  try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? def : v; } catch (e) { return def; }
}
function guardarLS(k, v) {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { console.warn('No se pudo guardar', k, e); }
}

// ───────────────────────── Utilidades ─────────────────────────

function hoyIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function sinAcentos(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}
const formato = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** $ 1.234,50 (con signo menos si es negativo). Siempre con dos decimales, aunque sean ,00. */
function plata(n) {
  const v = Number(n) || 0;
  return (v < 0 ? '−' : '') + '$ ' + formato.format(Math.abs(v));
}
/** Lee "1.234,50", "1234.5" o "$ 2.100" como número. */
function leerMonto(t) {
  // Como en las planillas (2.46.6, pedido de la usuaria): "=2+3" o "=1.500,50*3" se calcula.
  if (/^\s*=/.test(String(t || ''))) { const n = calcularMonto(t); return isFinite(n) ? Math.round(n * 100) / 100 : 0; }
  return leerNumeroMonto(t);
}
/** Un importe suelto en formato argentino (1.500,50) o con punto decimal (1500.5). */
function leerNumeroMonto(t) {
  let s = String(t || '').replace(/[^\d,.-]/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return isFinite(n) ? Math.round(n * 100) / 100 : 0;
}
/** Calcula una fórmula de monto que empieza con "=": + − * / ( ), "x" como por, "%" como porcentaje (=1000*21%).
 * Sin eval: un analizador chico. Devuelve NaN si no se entiende. */
function calcularMonto(t) {
  const txt = String(t || '').trim().replace(/^=/, '').replace(/\$/g, '').replace(/\s+/g, '').replace(/[x×]/gi, '*').replace(/÷/g, '/').replace(/[−–]/g, '-');
  const tok = txt.match(/[\d.,]+%?|[-+*/()]/g);
  if (!tok || tok.join('') !== txt) return NaN;
  let i = 0;
  const num = () => {
    const k = tok[i];
    if (k === '(') { i++; const v = suma(); if (tok[i] !== ')') throw 0; i++; return v; }
    if (k === '-') { i++; return -num(); }
    if (k === '+') { i++; return num(); }
    if (!k || !/^[\d.,]+%?$/.test(k)) throw 0;
    i++;
    const v = leerNumeroMonto(k.replace('%', ''));
    return k.endsWith('%') ? v / 100 : v;
  };
  const prod = () => { let v = num(); while (tok[i] === '*' || tok[i] === '/') { const o = tok[i++]; const w = num(); v = o === '*' ? v * w : v / w; } return v; };
  const suma = () => { let v = prod(); while (tok[i] === '+' || tok[i] === '-') { const o = tok[i++]; const w = prod(); v = o === '+' ? v + w : v - w; } return v; };
  try { const v = suma(); return i === tok.length && isFinite(v) ? v : NaN; } catch (e) { return NaN; }
}
function nombreMes(mes, corto) {
  const [a, m] = mes.split('-').map(Number);
  const n = MESES[m - 1];
  if (corto) return n.slice(0, 3) + ' ' + String(a).slice(2);
  return n.charAt(0).toUpperCase() + n.slice(1) + ' ' + a;
}
function fechaCorta(iso) {
  if (!iso) return '';
  const [, m, d] = iso.split('-');
  return `${Number(d)}/${Number(m)}`;
}
function nuevoId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
function nuevoOpId() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}
function ultimoDia(mes) {
  const [a, m] = mes.split('-').map(Number);
  return `${mes}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`;
}
function descargar(nombre, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function csv(filas) {
  const celda = (v) => {
    const s = typeof v === 'number' ? String(v).replace('.', ',') : String(v == null ? '' : v);
    return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  // Punto y coma y BOM: así Excel en español lo abre bien.
  return new Blob(['﻿' + filas.map((f) => f.map(celda).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
}

// ───────────────────────── Cuentas ─────────────────────────

const cuentas = () => (app.estado && app.estado.cuentas) || [];
const cuenta = (codigo) => cuentas().find((c) => c.codigo === String(codigo));
const nombreCuenta = (codigo) => { const c = cuenta(codigo); return c ? c.nombre : String(codigo || ''); };
const LS_ORDEN = 'hog.ordenCuentas';
/** Orden "a mano": el campo `orden` de la planilla. */
const ordenManual = (lista) => lista.slice().sort((a, b) => (Number(a.orden) || 0) - (Number(b.orden) || 0)
  || a.codigo.localeCompare(b.codigo, 'es', { numeric: true }));
const ordenAlfabetico = (lista) => lista.slice().sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base', numeric: true }));
/** Por código contable, número por número (1.1.2 antes que 1.1.10). */
const ordenCodigo = (lista) => lista.slice().sort((a, b) => {
  const x = String(a.codigo).split('.').map(Number), y = String(b.codigo).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
});
/** Cómo se listan rubros, categorías y cuentas en este dispositivo: 'codigo' (por defecto), 'az' o 'manual'. */
const modoOrden = () => leerLS(LS_ORDEN, 'codigo');
const ordenar = (lista) => {
  const m = modoOrden();
  return m === 'manual' ? ordenManual(lista) : m === 'codigo' ? ordenCodigo(lista) : ordenAlfabetico(lista);
};
const hijos = (codigo) => ordenar(cuentas().filter((c) => c.padre === codigo));
const esHoja = (codigo) => !cuentas().some((c) => c.padre === codigo);
const activaSola = (c) => c.activa !== 'no';
/** Activa ella y todas sus cuentas madre (dar de baja un rubro oculta sus categorías). */
const activa = (c) => {
  for (let x = c; x; x = x.padre ? cuentas().find((y) => y.codigo === x.padre) : null) if (!activaSola(x)) return false;
  return true;
};
const nivel = (codigo) => String(codigo).split('.').length;

/** Cuentas imputables (sin subcuentas) que empiezan con `raiz`. */
function hojas(raiz, incluirInactivas) {
  return ordenar(cuentas().filter((c) => (c.codigo === raiz || c.codigo.startsWith(raiz + '.')) && esHoja(c.codigo)
    && (incluirInactivas || activa(c))));
}
const medios = () => ordenar(cuentas().filter((c) => c.uso === 'medio' && activa(c) && esHoja(c.codigo)));
const tarjetas = () => ordenar(cuentas().filter((c) => c.uso === 'tarjeta' && activa(c) && esHoja(c.codigo)));
const prestamos = () => ordenar(cuentas().filter((c) => c.uso === 'prestamo' && activa(c) && esHoja(c.codigo)));
// Instrumentos de pago (2.40.0, script v26): tarjeta de débito, débito automático… vinculados a una cuenta bancaria.
const hayInstrumentos = () => ((app.estado && app.estado.version) || 0) >= 26;
/** Script v27: instrumentos también en tarjetas de crédito (débitos automáticos cargados a la tarjeta). */
const usoConInstrumentos = (c) => c && (c.uso === 'medio' || (c.uso === 'tarjeta' && ((app.estado && app.estado.version) || 0) >= 27));
const instrumentos = () => (app.estado && app.estado.instrumentos) || [];
const instrumento = (id) => instrumentos().find((x) => x.id === id);
const instrumentosDe = (cod, todos) => instrumentos().filter((x) => x.cuenta === cod && (todos || x.activa !== 'no'))
  .sort((a, b) => compararNombres(a.nombre, b.nombre));
const TIPOS_INSTRUMENTO = { debito: 'Tarjeta de débito', automatico: 'Débito automático', transferencia: 'Transferencia', virtual: 'Cuenta virtual', prepaga: 'Tarjeta prepaga', otro: 'Otro' };
// 2.45.0 (script v29): un tipo que no está en la lista es un tipo propio de la familia y se muestra tal cual.
// 2.46.0 (script v31, pedido de la usuaria contadora): tipo de cuenta de la plata disponible; la moneda va aparte.
const CLASES_CUENTA = { caja_ahorro: 'Caja de ahorro', cuenta_corriente: 'Cuenta corriente', billetera: 'Billetera virtual', efectivo: 'Efectivo', prepaga: 'Tarjeta prepaga con saldo', otra: 'Otra' };
const etiquetaClase = (c) => !c || !c.clase ? '' : (CLASES_CUENTA[c.clase] || c.clase) + (c.moneda ? ' ' + (c.moneda === 'USD' ? 'US$' : c.moneda === 'EUR' ? '€' : c.moneda) : '');
const etiquetaTipoInst = (t) => TIPOS_INSTRUMENTO[t] || t || 'Otro';
/** Instrumento que figura en las líneas de un asiento (en la línea de la cuenta bancaria). */
const instrumentoDeLineas = (lineas) => ((lineas || []).find((l) => l.instrumento) || {}).instrumento || '';
/** "Cta. BBVA (T. Déb. Visa)": la cuenta y, si se pagó con un instrumento de esa cuenta, su nombre. */
function nombreMedio(cod, lineas) {
  const l = (lineas || []).find((x) => x.cuenta === cod && x.instrumento);
  const i = l && instrumento(l.instrumento);
  return nombreCuenta(cod) + (i ? ` (${i.nombre})` : '');
}
const inversiones = () => ordenar(cuentas().filter((c) => c.uso === 'inversion' && activa(c) && esHoja(c.codigo)));
/** Devengado (2.17.0): créditos a cobrar (activo) y deudas a pagar (pasivo) por cosas ya devengadas y todavía no cobradas o pagadas. */
const creditos = () => ordenar(cuentas().filter((c) => c.uso === 'credito' && activa(c) && esHoja(c.codigo)));
const deudas = () => ordenar(cuentas().filter((c) => c.uso === 'deuda' && activa(c) && esHoja(c.codigo)));
/** Bienes (2.11.0): auto, casa, etc. Son activo (suman al patrimonio) pero no son plata disponible. Se compran con Transferencia. */
/**
 * Número de asiento que se muestra (2.14.0): el del ejercicio (año calendario), correlativo por fecha y sin huecos,
 * que calcula el script v14 (`nro`). Con un script viejo, el número interno de registro. Lo recién cargado
 * muestra "…" hasta que vuelve de la planilla.
 */
const nroAsiento = (x) => (x.nro || (((app.estado && app.estado.version) || 0) < 14 ? x.numero : 0)) || '…';
const ordenAsiento = (x) => x.nro || x.numero || 1e9;
/** Etiquetas de anulación (2.16.0): el original "anulado" y el contraasiento "anulación". */
const etiquetaAnulado = (a) => (((app.estado && app.estado.anulados) || {})[a.id] ? ' <span class="etiqueta">anulado</span>'
  : a.lineas && a.lineas[0] && a.lineas[0].anula ? ' <span class="etiqueta">anulación</span>' : '');
const anulable = (a) => !(a.lineas && a.lineas[0] && a.lineas[0].anula) && !((app.estado && app.estado.anulados) || {})[a.id]
  && !['apertura', 'refundicion', 'cierre', 'reapertura'].includes(a.tipo);
const bienes = () => ordenar(cuentas().filter((c) => c.uso === 'bien' && activa(c) && esHoja(c.codigo)));
/** Grupo "Bienes de uso" (2.12.0): cuenta de segundo nivel de Activo, sin uso, donde van los bienes (1.2 → 1.2.1 Auto). */
const NOMBRE_BIENES = 'Bienes de uso';
const esGrupoBienes = (c) => !!c && c.padre === '1' && !c.uso && /bien/i.test(c.nombre);
const grupoBienes = () => hijos('1').find((c) => esGrupoBienes(c) && activa(c));
// 2.37.5, pedido de la usuaria contadora: los créditos a cobrar (activo corriente) van dentro del rubro "Créditos",
// igual que los bienes dentro de "Bienes de uso"; "＋ Crédito a cobrar" lo crea si todavía no existe.
const NOMBRE_CREDITOS = 'Créditos';
const esGrupoCreditos = (c) => !!c && c.padre === '1' && !c.uso && /^cr[eé]ditos?\b/i.test(c.nombre);
const grupoCreditos = () => hijos('1').find((c) => esGrupoCreditos(c) && activa(c));
// 2.38.0, mismo pedido: las deudas a pagar y los préstamos también van dentro de su rubro.
const GRUPOS_AUTO = {
  deuda: [{ raiz: '2', nombre: 'Deudas a pagar', re: /^deudas?\b/i }],
  prestamo: [{ raiz: '1', nombre: 'Préstamos dados', re: /^pr[eé]stamos?\b/i }, { raiz: '2', nombre: 'Préstamos recibidos', re: /^pr[eé]stamos?\b/i }],
};
const grupoAuto = (g) => hijos(g.raiz).find((c) => !c.uso && activa(c) && g.re.test(c.nombre));
/** Nombre que se propone para el rubro de una cuenta suelta, según su clase. */
const RUBRO_PARA_USO = { medio: 'Disponibilidades', inversion: 'Inversiones', bien: 'Bienes de uso', credito: 'Créditos', tarjeta: 'Tarjetas de crédito', deuda: 'Deudas a pagar' };
const categoriasGasto = () => hojas('5').filter((c) => c.codigo !== C.ARQUEO_FALTANTE);
const categoriasIngreso = () => hojas('4').filter((c) => c.codigo !== C.ARQUEO_SOBRANTE);
const rubros = (raiz) => hijos(raiz).filter((c) => c.codigo !== raiz + '.9');
const mesCerrado = (mes) => !!(app.estado && (app.estado.cierres || []).includes(mes));

/** Opciones de un <select> agrupadas por la cuenta madre. */
const compararNombres = (a, b) => String(a || '').localeCompare(String(b || ''), 'es', { sensitivity: 'base', numeric: true });
const porNombreAZ = (lista) => lista.slice().sort((x, y) => compararNombres(x.nombre, y.nombre));

function opcionesAgrupadas(lista, elegido, vacio, conInstrumentos) {
  let html = vacio ? `<option value="">${esc(vacio)}</option>` : '';
  const grupos = new Map();
  lista.forEach((c) => {
    // Las cuentas sueltas de primer nivel (ej. un bien en 1.2) van con un título por su uso, así no parecen
    // parte del grupo de arriba.
    const g = nivel(c.codigo) > 2 ? c.padre : c.uso ? 'uso:' + c.uso : '';
    if (!grupos.has(g)) grupos.set(g, []);
    grupos.get(g).push(c);
  });
  // En las listas para elegir, siempre alfabético (2.29.9, pedido de la usuaria): los grupos (rubros) por nombre y,
  // dentro de cada uno, las cuentas por nombre. El orden del plan (código o a mano) queda para Ajustes y los informes.
  const tituloDe = (g) => (g.startsWith('uso:') ? ({ bien: NOMBRE_BIENES, credito: 'Créditos a cobrar', deuda: 'Deudas a pagar', inversion: 'Inversiones', medio: 'Medios de pago', tarjeta: 'Tarjetas', prestamo: 'Préstamos' }[g.slice(4)] || '') : g ? nombreCuenta(g) : '');
  const orden = [...grupos.keys()].sort((x, y) => (!x ? -1 : !y ? 1 : compararNombres(tituloDe(x), tituloDe(y))));
  orden.map((g) => [grupos.get(g), g]).forEach(([cs, g]) => {
    cs.sort((x, y) => compararNombres(x.nombre, y.nombre));
    // Con instrumentos (2.40.0): debajo de cada cuenta bancaria, sus instrumentos ("cuenta~id"); el asiento va a la cuenta.
    const ops = cs.map((c) => `<option value="${esc(c.codigo)}"${c.codigo === elegido ? ' selected' : ''}>${esc(c.nombre)}</option>`
      + (conInstrumentos ? instrumentosDe(c.codigo).map((i) => `<option value="${esc(c.codigo + '~' + i.id)}"${c.codigo + '~' + i.id === elegido ? ' selected' : ''}>\u00a0\u00a0\u00a0↳ ${esc(i.nombre)}</option>`).join('') : '')).join('');
    const titulo = tituloDe(g);
    html += titulo ? `<optgroup label="${esc(titulo)}">${ops}</optgroup>` : ops;
  });
  return html;
}

// ───────────────────────── API y modo sin conexión ─────────────────────────
//
// Las escrituras de movimientos se guardan en una cola en el dispositivo si no hay internet:
// se ven al instante y se mandan en orden al volver la conexión. Cada una lleva un opId, así
// el script no las aplica dos veces si la respuesta se perdió.

const ENCOLABLES = new Set(['asientoGuardar', 'asientoBorrar', 'conciliar', 'atajoGuardar', 'atajoBorrar', 'comercioGuardar']);
class ErrorRed extends Error {}

async function llamar(accion, datos, opId) {
  let r;
  try {
    r = await fetch(config.url, {
      method: 'POST',
      // text/plain evita el "preflight" CORS, que Apps Script no soporta.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ accion, datos, opId, clave: config.clave, usuario: config.nombre || '' }),
    });
  } catch (e) {
    throw new ErrorRed('Sin conexión con la planilla');
  }
  if (r.status >= 500) throw new ErrorRed('La planilla no responde (' + r.status + ')');
  if (!r.ok) throw new Error('El servidor respondió ' + r.status);
  let j;
  try { j = JSON.parse(await r.text()); } catch (e) {
    throw new Error('Respuesta inesperada. Revisá que la dirección termine en /exec');
  }
  if (!j.ok) throw new Error(j.error || 'Error desconocido');
  return j;
}

async function api(accion, datos = {}) {
  if (!config.url || !config.clave) {
    irA('ajustes');
    throw new Error('Primero completá la conexión en Ajustes');
  }
  const encolable = ENCOLABLES.has(accion);
  const op = { accion, datos, opId: nuevoOpId() };
  if (encolable) aplicarLocal(op);
  if (encolable && cola.length) {
    encolar(op);
    enviarCola();
    return { ok: true, offline: true };
  }
  ocupado(1);
  try {
    const j = await llamar(accion, datos, op.opId);
    marcarRed(true);
    return j;
  } catch (e) {
    if (e instanceof ErrorRed) {
      marcarRed(false);
      if (encolable) {
        encolar(op);
        return { ok: true, offline: true };
      }
      throw new Error(e.message + '. Esto necesita conexión.');
    }
    if (encolable) cargar(true); // deshace lo que se mostró antes de tiempo
    throw e;
  } finally {
    ocupado(-1);
  }
}

function encolar(op) {
  cola.push(op);
  persistirCola();
}
function persistirCola() {
  guardarLS(LS_COLA, cola);
  actualizarRed();
}

let promesaCola = null;
function enviarCola() {
  if (promesaCola) return promesaCola;
  promesaCola = (async () => {
    let enviados = 0;
    const errores = [];
    ocupado(1);
    try {
      while (cola.length) {
        const op = cola[0];
        try {
          await llamar(op.accion, op.datos, op.opId);
          enviados++;
        } catch (e) {
          if (e instanceof ErrorRed) { marcarRed(false); return; }
          // El script lo rechazó (por ejemplo, el mes se cerró mientras tanto): se descarta y se avisa.
          errores.push(e.message);
        }
        cola.shift();
        persistirCola();
      }
      marcarRed(true);
      if (errores.length) toast(`${errores.length} cambio(s) sin conexión no se pudieron guardar: ${errores[0]}`, true);
      else if (enviados) toast('Se enviaron los movimientos cargados sin conexión ✓');
      await cargar(true);
    } finally {
      ocupado(-1);
      promesaCola = null;
    }
  })();
  return promesaCola;
}

/** Muestra un cambio antes de que conteste el script (y reaplica la cola sobre lo que llega). */
function aplicarLocal(op) {
  const e = app.estado;
  if (!e) return;
  const d = op.datos;
  if (op.accion === 'asientoGuardar' || op.accion === 'asientoBorrar') {
    // Facturas a pagar (v17): se ven pagadas (o pendientes otra vez) al instante.
    (e.vencimientos || []).forEach((v) => {
      if (op.accion === 'asientoGuardar' && d.pagaVencimiento === v.id) v.pagado = d.id;
      if (op.accion === 'asientoBorrar' && v.pagado === d.id) v.pagado = '';
    });
    const viejas = e.asientos.filter((l) => l.id === d.id);
    viejas.forEach((l) => sumarResumen(l, -1));
    e.asientos = e.asientos.filter((l) => l.id !== d.id);
    if (op.accion === 'asientoGuardar') {
      const numero = viejas.length ? viejas[0].numero : 0;
      const lineas = d.lineas.map((l, i) => ({
        id: d.id, numero, linea: i + 1, fecha: d.fecha, concepto: d.concepto, cuenta: l.cuenta, debe: l.debe || 0, haber: l.haber || 0,
        tipo: d.tipo, cuotas: d.cuotas || '', notas: d.notas || '', usuario: config.nombre || '', conciliado: '', origen: d.origen || 'manual',
        moneda: l.moneda || '', montoOrig: l.montoOrig || '', cotizacion: l.cotizacion || '',
        instrumento: d.instrumento && (instrumento(d.instrumento) || {}).cuenta === l.cuenta ? d.instrumento : '',
        pendiente: true,
      }));
      lineas.forEach((l) => sumarResumen(l, 1));
      if (d.fecha.slice(0, 7) === e.mes) e.asientos.push(...lineas);
    }
  } else if (op.accion === 'conciliar') {
    const l = e.asientos.find((x) => x.id === d.id && x.linea === d.linea);
    if (l) l.conciliado = d.valor ? 'si' : '';
  } else if (op.accion === 'atajoGuardar') {
    e.atajos = e.atajos.filter((a) => a.id !== d.id).concat([d]);
  } else if (op.accion === 'atajoBorrar') {
    e.atajos = e.atajos.filter((a) => a.id !== d.id);
  } else if (op.accion === 'comercioGuardar' && e.comercios) {
    (d.lista || []).forEach((x) => {
      const ya = e.comercios.find((c) => c.cuit === x.cuit);
      if (ya && d.soloNuevos) return;
      e.comercios = e.comercios.filter((c) => c.cuit !== x.cuit).concat([x]);
    });
  }
}

/** Lo recordado de un comercio por CUIT: primero lo de la planilla (compartido), si no lo de este dispositivo. */
function comercioDe(cuit) {
  const c = ((app.estado && app.estado.comercios) || []).find((x) => x.cuit === cuit);
  return c || leerLS(LS_CUITS, {})[cuit] || {};
}

/** Con el script v12, lo que este dispositivo aprendió de tickets antes se sube una vez a la planilla (sin pisar nada). */
let comerciosSubidos = false;
function subirComerciosLocales() {
  if (comerciosSubidos || !app.estado || !app.estado.comercios) return;
  comerciosSubidos = true;
  const locales = leerLS(LS_CUITS, {});
  const ya = new Set(app.estado.comercios.map((c) => c.cuit));
  const lista = Object.keys(locales).filter((k) => !ya.has(k)).map((cuit) => Object.assign({ cuit }, locales[cuit]));
  if (lista.length) api('comercioGuardar', { lista, soloNuevos: true }).catch(() => { comerciosSubidos = false; });
}

function sumarResumen(l, signo) {
  const r = app.estado.resumen;
  const m = l.fecha.slice(0, 7);
  const x = ((r[l.cuenta] = r[l.cuenta] || {})[m] = r[l.cuenta][m] || [0, 0]);
  x[0] = C.pesos(C.centavos(x[0]) + signo * C.centavos(l.debe));
  x[1] = C.pesos(C.centavos(x[1]) + signo * C.centavos(l.haber));
}

/** Trae el mes elegido. Con `silencioso` no muestra errores (se reintenta solo). */
async function cargar(silencioso) {
  if (!config.url || !config.clave) return;
  if (cola.length && !promesaCola && enLinea) { enviarCola(); return; }
  const mes = app.mes;
  ocupado(1);
  try {
    const j = await llamar('estado', { mes });
    marcarRed(true);
    if (mes !== app.mes) return;
    aplicarEstado(j);
  } catch (e) {
    if (e instanceof ErrorRed) marcarRed(false);
    if (!silencioso || !(e instanceof ErrorRed)) toast(e.message, true);
    app.errorCarga = e.message.replace(/\.$/, '');
    avisarVersionScript();
  } finally {
    ocupado(-1);
  }
}

/**
 * 2.37.3: la planilla guardaba el código de la cuenta corriente de las facturas compartidas como número (1.3 en vez
 * de "1.3", hasta el script v24), y el saldo del Flujo de fondos daba $ 0,00. Los códigos siempre se tratan como texto.
 */
function normalizarEstado(j) {
  (j.vencimientos || []).forEach((v) => { v.comparte = v.comparte === undefined || v.comparte === null || v.comparte === '' ? '' : String(v.comparte); });
  return j;
}

function aplicarEstado(j) {
  delete j.ok;
  app.errorCarga = '';
  app.estado = normalizarEstado(j);
  cola.forEach(aplicarLocal);
  const cache = leerLS(LS_CACHE, {});
  cache[j.mes] = j;
  // Se guardan los últimos 4 meses vistos, para abrir rápido y sin conexión.
  Object.keys(cache).sort().reverse().slice(4).forEach((k) => delete cache[k]);
  guardarLS(LS_CACHE, cache);
  avisarVersionScript();
  render();
  revisarBienvenida();
  subirComerciosLocales();
}

function desdeCache(mes) {
  const c = leerLS(LS_CACHE, {})[mes];
  if (c) {
    app.estado = normalizarEstado(JSON.parse(JSON.stringify(c)));
    cola.forEach(aplicarLocal);
    return true;
  }
  // Otro mes sin datos guardados: se reusa la estructura y se esperan los movimientos.
  if (app.estado) app.estado = Object.assign({}, app.estado, { mes, asientos: [] });
  return false;
}

let refrescoTimer;
function refrescarPronto() {
  clearTimeout(refrescoTimer);
  refrescoTimer = setTimeout(() => cargar(true), 1500);
}

function ocupado(d) {
  app.pendientes += d;
  document.body.classList.toggle('cargando', app.pendientes > 0);
}

function marcarRed(conectado) {
  enLinea = conectado;
  actualizarRed();
}

function actualizarRed() {
  const el = $('#estado-red');
  const n = cola.length;
  const pend = n ? `${n} ${n === 1 ? 'movimiento espera' : 'movimientos esperan'} para enviarse` : '';
  el.textContent = !enLinea ? ['Sin conexión: lo que cargues queda guardado en este dispositivo', pend].filter(Boolean).join(' · ') : pend;
  el.hidden = enLinea && !n;
}

function avisarVersionScript() {
  const v = (app.estado && app.estado.version) || 0;
  const el = $('#aviso-script');
  // Sin datos de la planilla no se sabe qué script hay: el problema es la conexión de este dispositivo, no el script
  // (2.56.3: antes decía "versión anterior, pegá el Code.gs" y confundía).
  if (!app.estado) {
    const sinDatos = !config.url || !config.clave;
    const link = 'pedile a quien ya usa la app el link de invitación (Ajustes › Conexión, con el PIN) y abrilo en este mismo navegador';
    el.hidden = !sinDatos && !app.errorCarga;
    el.textContent = sinDatos ? `Este dispositivo no está conectado a la planilla. Para conectarlo, ${link}, o completá la conexión en Ajustes.`
      : `Este dispositivo no se pudo conectar a la planilla: ${app.errorCarga}. Revisá internet y recargá; si sigue igual, ${link}.`;
    $('#version').textContent = `Hogareña ${VERSION} · ${el.hidden ? 'conectando…' : 'sin conexión con la planilla'}`;
    return;
  }
  el.hidden = v >= VERSION_SCRIPT;
  el.textContent = 'El script de la planilla es de una versión anterior. Pegá el Code.gs nuevo y actualizá la implementación (Implementar › Gestionar implementaciones › Editar › Nueva versión).';
  $('#version').textContent = `Hogareña ${VERSION} · script v${v || '?'}`;
}

// ───────────────────────── Avisos ─────────────────────────

let toastTimer;
function toast(msg, error = false, accion = null) {
  const el = $('#toast');
  $('#toast-txt').textContent = msg;
  el.classList.toggle('error', !!error);
  const b = $('#toast-accion');
  b.hidden = !accion;
  if (accion) {
    b.textContent = accion.texto;
    b.onclick = () => { el.hidden = true; accion.hacer(); };
  }
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, accion ? 7000 : error ? 6000 : 3000);
}

/** Diálogo para confirmar, pedir el PIN o un texto. Devuelve el valor, true, o null si cancela. */
function pedir({ titulo, texto, campo = '', etiqueta = 'PIN de administración', valor = '', boton = 'Confirmar', opciones = '', destructivo = false, lineas = false }) {
  const dlg = $('#dlg-pin');
  $('#dlg-pin-titulo').textContent = titulo;
  $('#dlg-pin-texto').textContent = texto || '';
  $('#dlg-pin-texto').classList.toggle('lineas', lineas); // respeta los saltos de línea del texto
  $('#dlg-pin-texto').hidden = !texto;
  const lab = $('#dlg-pin-campo');
  const inp = $('#dlg-pin-valor');
  lab.hidden = !campo || campo === 'select';
  lab.firstChild.textContent = etiqueta;
  $('#dlg-pin-campo-sel').hidden = campo !== 'select';
  $('#dlg-pin-sel-txt').textContent = etiqueta;
  if (campo === 'select') $('#dlg-pin-sel').innerHTML = opciones;
  inp.type = campo === 'pin' ? 'password' : 'text';
  inp.inputMode = campo === 'pin' ? 'numeric' : 'text';
  inp.value = campo === 'pin' ? (valor || app.pin) : valor;
  $('#dlg-pin-ok').textContent = boton;
  dlg.returnValue = '';
  dlg.showModal();
  // Enter confirma. En lo que borra o da de baja, sin campo para completar, el foco arranca en Cancelar
  // para que un Enter apurado no borre nada.
  setTimeout(() => {
    if (campo === 'select') $('#dlg-pin-sel').focus();
    else if (campo) { inp.focus(); inp.select(); }
    else (destructivo ? $('#dlg-pin-cancelar') : $('#dlg-pin-ok')).focus();
  }, 50);
  return new Promise((ok) => {
    dlg.addEventListener('close', () => {
      if (dlg.returnValue !== 'ok') return ok(null);
      ok(campo === 'select' ? $('#dlg-pin-sel').value : campo ? inp.value.trim() : true);
    }, { once: true });
  });
}

async function pedirPin(titulo, texto) {
  const pin = await pedir({ titulo, texto, campo: 'pin' });
  if (pin) { app.pin = pin; sessionStorage.setItem(SS_PIN, pin); }
  return pin;
}

// ───────────────────────── Navegación ─────────────────────────

function irA(vista) {
  guardarPaso();
  // Al entrar a Ajustes todo arranca plegado: el plan de cuentas y las secciones
  // (Conexión queda abierta si todavía no hay conexión funcionando).
  if (vista === 'ajustes' && app.vista !== 'ajustes') {
    contraerPlan();
    $$('#v-ajustes details.tarjeta').forEach((d) => { d.open = d.id === 'aj-conexion' && !app.estado; });
  }
  const vistaAnterior = app.vista;
  app.vista = vista;
  $$('.vista').forEach((v) => v.classList.toggle('activa', v.id === 'v-' + vista));
  $$('[data-vista]').forEach((b) => b.classList.toggle('activa', b.dataset.vista === vista));
  if (vista !== vistaAnterior) { if (app.editando) cancelarEdicion(); else cerrarFormCelular(); }
  render();
  window.scrollTo(0, 0);
  anotarPaso(); // para el botón Atrás (atras.js)
}

function cambiarMes(mes) {
  // El filtro de mes de A pagar sigue al calendario si estaba en el mes que se miraba (2.46.5).
  if (app.vencF && app.vencF.mes === app.mes) app.vencF.mes = mes;
  app.mes = mes;
  app.anio = null;
  if (app.editando) cancelarEdicion();
  desdeCache(mes);
  render();
  cargar();
}

function render() {
  renderMes();
  renderVolver();
  if (!app.estado) {
    renderSinDatos();
    return;
  }
  if (app.vista === 'movimientos') renderMovimientos();
  else if (app.vista === 'balance') renderBalance();
  else if (app.vista === 'indicadores') renderIndicadores();
  else if (app.vista === 'ajustes') renderAjustes();
}

function renderSinDatos() {
  const vacio = $('#vacio-mov');
  vacio.hidden = false;
  vacio.innerHTML = config.url
    ? 'Conectando con la planilla…'
    : 'Para empezar, completá la conexión en <button class="enlace" data-ir="ajustes">Ajustes</button>.';
  if (app.vista === 'ajustes') renderAjustes();
}

const SVG_CANDADO_ABIERTO = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/></svg>';
const SVG_CANDADO = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

function renderMes() {
  const c = $('#mes-candado');
  if (enAnio()) {
    $('#mes-nombre').textContent = `Todo ${app.anio.anio}`;
    c.className = 'candado abierto';
    c.innerHTML = '<span>Año</span>';
    c.title = 'Viendo todos los meses del año: solo para consultar';
    return;
  }
  $('#mes-nombre').textContent = nombreMes(app.mes);
  const cerrado = mesCerrado(app.mes);
  c.className = 'candado ' + (cerrado ? 'cerrado' : 'abierto');
  c.innerHTML = (cerrado ? SVG_CANDADO : SVG_CANDADO_ABIERTO) + `<span>${cerrado ? 'Cerrado' : 'Abierto'}</span>`;
  c.title = cerrado ? 'Mes cerrado: no se puede editar' : 'Mes abierto: se puede editar';
}

/** Selector de mes y año: grilla de 12 meses con el año arriba (popover en la PC, hoja desde abajo en el celular). */
function abrirSelectorMes() {
  app.smAnio = Number(app.mes.slice(0, 4));
  renderSelectorMes();
  $('#selector-meses').hidden = false;
  $('#mes-boton').setAttribute('aria-expanded', 'true');
  document.body.classList.add('sm-abierto');
  if (window.matchMedia('(max-width: 760px)').matches && !$('.sm-fondo')) {
    const f = document.createElement('div');
    f.className = 'sm-fondo';
    f.addEventListener('click', cerrarSelectorMes);
    // En el mismo contenedor que la hoja, para que el fondo quede debajo de ella y no la tape.
    $('.selector-mes').appendChild(f);
  }
  const sel = $('#sm-grilla [aria-selected=true]') || $('#sm-grilla [data-sm-mes]');
  if (sel) sel.focus();
}

function cerrarSelectorMes() {
  $('#selector-meses').hidden = true;
  $('#mes-boton').setAttribute('aria-expanded', 'false');
  document.body.classList.remove('sm-abierto');
  const f = $('.sm-fondo');
  if (f) f.remove();
}

function renderSelectorMes() {
  const anio = app.smAnio;
  $('#sm-anio').textContent = anio;
  $('#sm-todo-anio').textContent = `Ver todo ${anio}`;
  $('#sm-todo-anio').disabled = String(anio) > hoyIso().slice(0, 4);
  const hoy = hoyIso().slice(0, 7);
  const r = (app.estado && app.estado.resumen) || {};
  const conMovs = new Set();
  Object.keys(r).forEach((c) => Object.keys(r[c]).forEach((m) => conMovs.add(m)));
  // Más de 3 meses hacia adelante se ve atenuado (se puede elegir igual, por ejemplo para cuotas).
  let limite = hoy;
  for (let i = 0; i < 3; i++) limite = C.mesSiguiente(limite);
  $('#sm-grilla').innerHTML = MESES.map((n, i) => {
    const mes = `${anio}-${String(i + 1).padStart(2, '0')}`;
    const cerrado = mesCerrado(mes);
    const etiqueta = `${n.charAt(0).toUpperCase() + n.slice(1)} ${anio}${cerrado ? ', cerrado' : ''}${conMovs.has(mes) ? ', con movimientos' : ''}${mes === hoy ? ', mes actual' : ''}`;
    return `<button type="button" class="sm-mes${mes === hoy ? ' actual' : ''}${mes > limite ? ' lejano' : ''}" data-sm-mes="${mes}" role="gridcell"
      aria-selected="${mes === app.mes}" aria-label="${etiqueta}">${n.slice(0, 3)}${cerrado ? '<span class="sm-candado" aria-hidden="true">🔒</span>' : ''}${conMovs.has(mes) ? '<i class="sm-punto" aria-hidden="true"></i>' : ''}</button>`;
  }).join('');
}

// ───────────────────────── Movimientos: lectura de asientos ─────────────────────────

const esPrestamo = (codigo) => { const c = cuenta(codigo); return !!c && c.uso === 'prestamo'; };

/** Datos de pantalla de un asiento: rubro, categoría, monto con signo, medio. */
function describirAsiento(a) {
  const m = C.leerLineas(a.tipo, a.lineas, esPrestamo);
  const total = C.pesos(a.lineas.reduce((s, l) => s + C.centavos(l.debe), 0));
  const r = { a, m, rubro: '', categoria: '', medio: '', monto: total, signo: 'neutro', cuentas: a.lineas.map((l) => l.cuenta), devolucion: !!m.devolucion };
  const rubroYCat = (cod) => {
    if (!cod) return;
    const rub = C.rubroDe(cod);
    r.rubro = nombreCuenta(rub);
    r.rubroCod = rub;
    r.categoria = cod !== rub ? nombreCuenta(cod) : '';
    r.categoriaCod = cod;
  };
  // Una devolución de gasto suma (+) y una devolución de ingreso resta (−); se marca con la palabra "devolución".
  if (a.tipo === 'gasto') {
    rubroYCat(m.categoria); r.medio = nombreMedio(m.medio, a.lineas); r.signo = m.devolucion ? 'ingreso' : 'gasto';
    if (m.compartido) r.monto = m.monto; // factura compartida: el gasto propio (lo de la otra persona es un crédito)
  }
  else if (a.tipo === 'ingreso') { rubroYCat(m.categoria); r.medio = nombreMedio(m.medio, a.lineas); r.signo = m.devolucion ? 'gasto' : 'ingreso'; }
  else if (a.tipo === 'pago_tarjeta') {
    r.rubro = 'Pago de tarjeta'; r.categoria = nombreCuenta(m.destino); r.medio = nombreMedio(m.medio, a.lineas); r.monto = total;
  } else if (a.tipo === 'transferencia') {
    r.rubro = 'Transferencia'; r.categoria = nombreMedio(m.medio, a.lineas) + ' → ' + nombreMedio(m.destino, a.lineas);
  } else if (a.tipo === 'prestamo') {
    const s = { dado: 'Prestamos plata', cobro: 'Nos devolvieron', recibido: 'Pedimos un préstamo', devolucion: 'Pagamos una cuota' }[m.sentido] || '';
    r.rubro = 'Préstamo'; r.categoria = s + ' · ' + nombreCuenta(m.prestamo); r.medio = nombreMedio(m.medio, a.lineas);
  } else {
    r.rubro = TIPOS_MOV[a.tipo] || a.tipo;
    if (a.tipo === 'arqueo') {
      const dif = a.lineas.find((l) => l.cuenta === C.ARQUEO_FALTANTE || l.cuenta === C.ARQUEO_SOBRANTE);
      const otra = a.lineas.find((l) => l !== dif);
      r.categoria = otra ? nombreCuenta(otra.cuenta) : '';
      r.signo = dif && dif.cuenta === C.ARQUEO_FALTANTE ? 'gasto' : 'ingreso';
    } else if (bajaDeBien(a)) {
      // Venta o baja de un bien (2.74.0): se muestra el bien, dónde entró lo recibido y cuánto fue.
      const recibido = a.lineas.find((l) => C.centavos(l.debe) && C.tipoDe(l.cuenta) === 'activo' && !(cuenta(l.cuenta) || {}).regulariza);
      r.rubro = NOMBRE_BIENES; r.categoria = nombreCuenta(bajaDeBien(a).cuenta);
      r.medio = recibido ? nombreCuenta(recibido.cuenta) : '';
      if (recibido) r.monto = Number(recibido.debe);
    } else {
      r.categoria = a.lineas.length + ' cuentas';
    }
  }
  return r;
}

function asientosDelMes() {
  // Con "Todo el año" (2.36.0) son los asientos de todos los meses del año elegido.
  const ls = app.anio ? app.anio.asientos : (app.estado && app.estado.asientos) || [];
  return C.agrupar(ls).map(describirAsiento);
}

// ─── Ver todo el año (2.36.0, pedido de la usuaria) ───
// Planilla, Diario y Mayor de enero a diciembre (o hasta el mes de hoy en el año en curso). Es solo para consultar:
// para cargar, modificar, borrar o conciliar se elige un mes (cada mes se cierra por separado).

/** Pestañas que siempre van por mes y sin los filtros de la Planilla. */
const SUB_DEL_MES = ['apagar', 'compensaciones'];

/** ¿Movimientos está mostrando todo el año? (A pagar, Balance e Indicadores siguen por mes). */
const enAnio = () => !!app.anio && app.vista === 'movimientos' && !SUB_DEL_MES.includes(app.sub);

async function verAnio(anio) {
  anio = String(anio);
  const hoyMes = hoyIso().slice(0, 7);
  const hasta = anio === hoyMes.slice(0, 4) ? hoyMes : anio + '-12';
  if (anio > hoyMes.slice(0, 4)) { toast('Ese año todavía no empezó.', true); return; }
  if (app.editando) cancelarEdicion();
  cerrarFormCelular();
  toast(`Trayendo los movimientos de ${anio}…`);
  const asientos = [];
  const formales = [];
  const vistos = new Set();
  try {
    for (let m = anio + '-01'; m <= hasta; m = C.mesSiguiente(m)) {
      const j = m === app.mes && app.estado ? app.estado : await llamar('estado', { mes: m });
      asientos.push(...(j.asientos || []));
      (j.formales || []).forEach((l) => { const k = l.id + '|' + l.linea; if (!vistos.has(k)) { vistos.add(k); formales.push(l); } });
    }
  } catch (e) { toast('No se pudieron traer todos los meses: ' + e.message, true); return; }
  app.anio = { anio, hasta, asientos, formales: formales.filter((l) => String(l.fecha).slice(0, 4) === anio) };
  if (app.vista !== 'movimientos') irA('movimientos');
  if (SUB_DEL_MES.includes(app.sub)) app.sub = 'planilla';
  render();
  toast(`Todo ${anio}: ${C.agrupar(asientos).length} asientos. Para cargar o modificar, elegí un mes.`);
}

/** Logo o nombre (2.58.0, pedido de la usuaria): vuelve a la pantalla con la que abre la app (Planilla del mes de hoy, sin filtros). */
function irAlInicio() {
  if (!config.url || !config.clave) { irA('ajustes'); return; }
  if (app.editando) cancelarEdicion(); else cerrarFormCelular();
  app.filaEdit = null;
  app.anio = null;
  app.volverA = null;
  app.filtros = { buscar: '', tipo: '', rubro: '', categoria: '', medio: '', quien: '' };
  app.sub = 'planilla';
  const hoy = hoyIso().slice(0, 7);
  if (app.mes !== hoy) cambiarMes(hoy); else cargar(true);
  irA('movimientos');
}

function salirDeAnio() {
  if (!app.anio) return;
  app.anio = null;
  render();
}


function pasaFiltros(d) {
  const f = app.filtros;
  const a = d.a;
  if (f.tipo && a.tipo !== f.tipo) return false;
  if (f.rubro && !d.cuentas.some((c) => c === f.rubro || c.startsWith(f.rubro + '.'))) return false;
  if (f.categoria && !d.cuentas.includes(f.categoria)) return false;
  if (f.medio && f.medio.includes('~') && !a.lineas.some((l) => l.instrumento === f.medio.split('~')[1])) return false;
  if (f.medio && !f.medio.includes('~') && !d.cuentas.includes(f.medio)) return false;
  if (f.quien && (a.usuario || '') !== f.quien) return false;
  if (f.buscar) {
    const t = sinAcentos(f.buscar);
    const monto = leerMonto(f.buscar);
    const texto = sinAcentos([a.concepto, a.notas, d.rubro, d.categoria, d.medio].join(' '));
    if (!texto.includes(t) && !(monto && Math.abs(monto - d.monto) < 0.005)) return false;
  }
  return true;
}

const filtrados = () => asientosDelMes().filter(pasaFiltros);

// ───────────────────────── Movimientos: pantalla ─────────────────────────

function renderMovimientos() {
  renderFiltros();
  renderAtajos();
  renderForm();
  renderFilaNueva();
  const lista = filtrados();
  $$('#v-movimientos .segmentado[role="tablist"] button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.sub === app.sub)));
  $('#sub-planilla').hidden = app.sub !== 'planilla';
  $('#sub-diario').hidden = app.sub !== 'diario';
  $('#sub-mayor').hidden = app.sub !== 'mayor';
  $('#sub-apagar').hidden = app.sub !== 'apagar';
  $('#sub-compensaciones').hidden = app.sub !== 'compensaciones';
  $('#filtros').hidden = app.sub === 'mayor' || SUB_DEL_MES.includes(app.sub);
  if (app.sub !== 'planilla' && !app.editando) cerrarFormCelular();
  $('#barra-nuevo').hidden = enAnio() || (app.sub !== 'planilla' && !$('#form-mov').classList.contains('abierto'));
  $('#aviso-anio').hidden = !enAnio();
  if (enAnio()) {
    const h = app.anio.hasta.slice(5) === '12' ? 'diciembre' : nombreMes(app.anio.hasta);
    $('#aviso-anio-txt').textContent = `Viendo todo ${app.anio.anio} (enero a ${h}). Es para consultar: para cargar, modificar, borrar o conciliar, elegí un mes.`;
    $('#btn-salir-anio').textContent = `Volver a ${nombreMes(app.mes)}`;
  }
  $('#chips-filtros').hidden = app.sub === 'mayor' || SUB_DEL_MES.includes(app.sub);
  renderVolver();
  // "A pagar" (2.28.0): facturas, tarjetas (2.66.0) y lo que se repite, en su propia pestaña; la Planilla muestra un resumen.
  renderTarjetasAPagar(); renderCuotasPrestamos(); renderRecurrentes(); renderFacturas(); renderResumenAPagar();
  if (app.sub === 'planilla') renderPlanilla(lista);
  if (app.sub === 'diario') renderDiario(lista);
  if (app.sub === 'mayor') renderMayor();
  if (app.sub === 'compensaciones') renderCompensaciones();
  $('#modo-carga').hidden = esCelular();
  $$('#modo-carga [data-modo]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.modo === (modoGrilla() ? 'grilla' : 'formulario'))));
  if (app.vista === 'movimientos') anotarPaso(); // al cambiar de vista dentro de Movimientos
  $('#fab-voz').hidden = !Voz.disponible();
  $('#btn-dictar').hidden = !Voz.disponible();
  $('#btn-dictar-barra').hidden = !Voz.disponible();
}

function renderFiltros() {
  const f = app.filtros;
  if (document.activeElement !== $('#f-buscar')) $('#f-buscar').value = f.buscar; // no pisar lo que se está escribiendo
  const tipos = ['gasto', 'ingreso', 'pago_tarjeta', 'transferencia', 'prestamo', 'apertura', 'ajuste', 'arqueo'];
  $('#f-tipo').innerHTML = '<option value="">Todos los tipos</option>'
    + tipos.slice().sort((x, y) => compararNombres(TIPOS_MOV[x], TIPOS_MOV[y])).map((t) => `<option value="${t}"${f.tipo === t ? ' selected' : ''}>${TIPOS_MOV[t]}</option>`).join('');
  const rubs = rubros('5').concat(rubros('4'));
  $('#f-rubro').innerHTML = '<option value="">Todos los rubros</option>'
    + porNombreAZ(rubs).map((c) => `<option value="${c.codigo}"${f.rubro === c.codigo ? ' selected' : ''}>${esc(c.nombre)}</option>`).join('');
  const cats = f.rubro ? hojas(f.rubro, true) : categoriasGasto().concat(categoriasIngreso());
  $('#f-categoria').innerHTML = opcionesAgrupadas(cats.filter((c) => c.codigo !== f.rubro), f.categoria, 'Todas las categorías');
  $('#f-medio').innerHTML = '<option value="">Todos los medios</option>'
    + porNombreAZ(medios().concat(tarjetas())).map((c) => `<option value="${c.codigo}"${f.medio === c.codigo ? ' selected' : ''}>${esc(c.nombre)}</option>`
      + instrumentosDe(c.codigo, true).map((i) => `<option value="${c.codigo}~${i.id}"${f.medio === c.codigo + '~' + i.id ? ' selected' : ''}>\u00a0\u00a0\u00a0↳ ${esc(i.nombre)}</option>`).join('')).join('');
  const quienes = [...new Set(((app.estado && app.estado.asientos) || []).map((l) => l.usuario).concat(config.nombre || '').filter(Boolean))];
  $('#f-quien').innerHTML = '<option value="">Todas las personas</option>'
    + quienes.sort(compararNombres).map((q) => `<option${f.quien === q ? ' selected' : ''}>${esc(q)}</option>`).join('');
  renderChips();
}

function chipsTexto() {
  const f = app.filtros;
  const r = [];
  if (f.rubro) r.push(nombreCuenta(f.rubro));
  if (f.categoria) r.push(nombreCuenta(f.categoria));
  if (f.tipo) r.push(TIPOS_MOV[f.tipo]);
  if (f.medio) r.push(nombreCuenta(f.medio.split('~')[0]) + (f.medio.includes('~') ? ` (${(instrumento(f.medio.split('~')[1]) || {}).nombre || ''})` : ''));
  if (f.quien) r.push(f.quien);
  if (f.buscar) r.push('"' + f.buscar + '"');
  return r;
}

function renderChips() {
  const f = app.filtros;
  const etiquetas = { buscar: (v) => '"' + v + '"', tipo: (v) => TIPOS_MOV[v], rubro: nombreCuenta, categoria: nombreCuenta, medio: nombreCuenta, quien: (v) => v };
  const chips = Object.keys(etiquetas).filter((k) => f[k])
    .map((k) => `<span class="chip">${esc(etiquetas[k](f[k]))}<button type="button" data-quitar="${k}" aria-label="Quitar filtro">×</button></span>`);
  $('#chips-filtros').innerHTML = chips.length
    ? chips.join('') + '<button type="button" class="enlace" data-quitar="todo">Limpiar filtros</button>' : '';
  // 2.42.0: en el celular los filtros van plegados detrás de "Filtros (N)".
  const n = Object.keys(etiquetas).filter((k) => k !== 'buscar' && f[k]).length;
  const bf = $('#btn-filtros');
  if (bf) bf.querySelector('.txt').textContent = n ? `Filtros (${n})` : 'Filtros';
}

function aplicarFiltros(e) {
  if (e) e.preventDefault();
  app.filtros = {
    buscar: $('#f-buscar').value.trim(), tipo: $('#f-tipo').value, rubro: $('#f-rubro').value,
    categoria: $('#f-categoria').value, medio: $('#f-medio').value, quien: $('#f-quien').value,
  };
  if (app.filtros.categoria && app.filtros.rubro && !app.filtros.categoria.startsWith(app.filtros.rubro + '.')) app.filtros.categoria = '';
  renderMovimientos();
}

function quitarFiltro(k) {
  if (k === 'todo') app.filtros = { buscar: '', tipo: '', rubro: '', categoria: '', medio: '', quien: '' };
  else {
    app.filtros[k] = '';
    if (k === 'rubro') app.filtros.categoria = '';
  }
  if (!chipsTexto().length) app.volverA = null;
  renderMovimientos();
}

function signoMonto(d) {
  const dev = d.devolucion ? ' <span class="etiqueta">devolución</span>' : '';
  if (d.signo === 'gasto') return `<span class="m-gasto">− ${plata(d.monto).slice(2)}</span>${dev}`;
  if (d.signo === 'ingreso') return `<span class="m-ingreso">+ ${plata(d.monto).slice(2)}</span>${dev}`;
  return `<span class="m-neutro">⇄ ${plata(d.monto).slice(2)}</span>`;
}

/** Cuotas como se muestran: el saldo inicial de una tarjeta repartido por resumen dice a qué resumen va. */
function textoCuotas(txt) {
  const mes = C.resumenFijo(txt);
  return mes ? 'resumen que cierra en ' + nombreMes(mes, true) : (txt || '');
}

/** 2.42.0: ícono de la ficha del celular (el signo del monto sigue escrito al lado: el color nunca va solo). */
const ICONO_SIGNO = {
  gasto: '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 8v9H8"/></svg>',
  ingreso: '<svg viewBox="0 0 24 24"><path d="M17 17L7 7M7 16V7h9"/></svg>',
  neutro: '<svg viewBox="0 0 24 24"><path d="M4 8h14l-3-3M20 16H6l3 3"/></svg>',
};

/** 2.42.0: ícono y color de cada tile de Balance e Indicadores, por su título. */
const ICONOS_TILE = [
  [/^ingresos/i, 'azul', '<path d="M7 17L17 7M8 7h9v9"/>'],
  [/^gastos/i, 'naranja', '<path d="M7 7l10 10M17 8v9H8"/>'],
  [/^ganancia/i, 'azul', '<path d="M3 17l6-6 4 4 8-8M15 7h6v6"/>'],
  [/^p[eé]rdida/i, 'rojo', '<path d="M3 7l6 6 4-4 8 8M15 17h6v-6"/>'],
  [/^disponible/i, 'verde', '<path d="M3 7a2 2 0 0 1 2-2h12v4"/><path d="M3 7v10a2 2 0 0 0 2 2h14V9H5a2 2 0 0 1-2-2z"/><path d="M16 14h.01"/>'],
  [/tarjeta/i, 'violeta', '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h3"/>'],
  [/fin de mes/i, 'verde', '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/>'],
  [/pr[eé]stamo/i, 'ambar', '<path d="M3 10h18L12 4z"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>'],
  [/presupuesto/i, 'azul', '<circle cx="12" cy="12" r="9"/><path d="M12 3v9h9"/>'],
  [/promedio/i, 'gris', '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>'],
];
function iconoTile(titulo) {
  const x = ICONOS_TILE.find(([re]) => re.test(titulo));
  return x ? `<span class="t-ico ico-${x[1]}" aria-hidden="true"><svg viewBox="0 0 24 24">${x[2]}</svg></span>` : '';
}

/** Lo que mostraba cada columna antes de editar: la fila en edición se ordena por esto, así no se mueve de su lugar (2.61.1). */
function textosOrden(d) {
  const signo = d.signo === 'gasto' ? '− ' : d.signo === 'ingreso' ? '+ ' : '⇄ ';
  return ['', fechaCorta(d.a.fecha), d.rubro, d.categoria, d.a.concepto, signo + plata(d.monto).slice(2), d.medio, textoCuotas(d.a.cuotas), d.a.notas, d.a.usuario || ''];
}

function renderPlanilla(lista) {
  const anio = enAnio();
  const cerrado = mesCerrado(app.mes);
  // Si hay una fila en edición en la grilla, se conserva lo que se había escrito aunque la lista se vuelva a dibujar.
  const filaAbierta = app.filaEdit ? $$('#lista-mov tr.fila-edit').find((x) => x.dataset.id === app.filaEdit) : null;
  const guardada = filaAbierta ? leerFila(filaAbierta) : null;
  const foco = filaAbierta && filaAbierta.contains(document.activeElement) ? document.activeElement.dataset.f : null;
  const caja = $('#lista-mov').closest('.tabla-caja');
  const dondeEstaba = caja.scrollTop;
  $('#lista-mov').innerHTML = lista.map((d) => {
    const a = d.a;
    if (app.filaEdit === a.id && modoGrilla() && !cerrado) return `<tr data-id="${esc(a.id)}" class="fila-edit editando" data-orden="${esc(JSON.stringify(textosOrden(d)))}">${celdasFila(guardada || valoresDeAsiento(a), false)}</tr>`;
    const pend = a.lineas.some((l) => l.pendiente);
    const editable = !cerrado && ['gasto', 'ingreso', 'pago_tarjeta', 'transferencia', 'prestamo'].includes(a.tipo);
    const detalle = [fechaCorta(a.fecha), d.categoria || d.rubro, d.medio, a.usuario].filter(Boolean).join(' · ');
    return `<tr data-id="${esc(a.id)}" class="${pend ? 'pendiente' : ''}${a.id === app.filaVer ? ' fila-origen' : ''}" title="${editable ? 'Doble clic para editar' : ''}">
      <td class="c-avatar" title="${d.signo === 'gasto' ? 'Gasto' : d.signo === 'ingreso' ? 'Ingreso' : 'Entre cuentas'}"><span class="av ${d.signo === 'gasto' ? 'av-gasto' : d.signo === 'ingreso' ? 'av-ingreso' : 'av-neutro'}" aria-hidden="true">${ICONO_SIGNO[d.signo] || ICONO_SIGNO.neutro}</span></td>
      <td>${fechaCorta(a.fecha)}</td>
      <td>${esc(d.rubro)}</td>
      <td>${esc(d.categoria)}</td>
      <td class="c-concepto">${esc(a.concepto)}${a.origen === 'voz' ? '<span class="etiqueta">voz</span>' : ''}${pend ? '<span class="etiqueta">sin enviar</span>' : ''}${etiquetaAnulado(a)}</td>
      <td class="num c-monto">${signoMonto(d)}</td>
      <td>${esc(d.medio)}</td>
      <td>${esc(textoCuotas(a.cuotas))}</td>
      <td class="notas" title="${esc(a.notas)}">${esc(a.notas)}</td>
      <td>${esc(a.usuario || '')}</td>
      <td class="c-detalle">${esc(detalle)}</td>
      <td class="acciones">${anio ? '' : editable ? '<button class="icono" data-editar aria-label="Editar">✎</button>' : ''}${anio ? '' : !cerrado ? '<button class="icono" data-borrar aria-label="Borrar">🗑</button>' : anulable(a) && (app.estado.version || 0) >= 15 ? '<button class="icono" data-anular aria-label="Anular con contraasiento" title="Anular con contraasiento">⊘</button>' : ''}</td>
    </tr>`;
  }).join('');
  // Se ordena ya mismo (no en el próximo cuadro) y se vuelve a la misma altura: así la lista no salta al editar o guardar (2.61.1).
  if (typeof revisarGrillas === 'function') revisarGrillas();
  caja.scrollTop = dondeEstaba;
  if (app.filaEdit) {
    const tr = $$('#lista-mov tr.fila-edit').find((x) => x.dataset.id === app.filaEdit);
    if (!tr) app.filaEdit = null;
    else if (foco && tr.querySelector(`[data-f="${foco}"]`)) tr.querySelector(`[data-f="${foco}"]`).focus();
  }
  let gastos = 0;
  let ingresos = 0;
  // Las devoluciones restan: una devolución de gasto baja los gastos y una de ingreso baja los ingresos.
  lista.forEach((d) => {
    if (d.a.tipo === 'gasto') gastos += (d.devolucion ? -1 : 1) * C.centavos(d.monto);
    if (d.a.tipo === 'ingreso') ingresos += (d.devolucion ? -1 : 1) * C.centavos(d.monto);
  });
  $('#total-txt').textContent = `${lista.length} ${lista.length === 1 ? 'movimiento' : 'movimientos'}`
    + (gastos ? ` · gastos ${plata(C.pesos(gastos))}` : '') + (ingresos ? ` · ingresos ${plata(C.pesos(ingresos))}` : '');
  $('#total-val').innerHTML = gastos || ingresos ? `Neto ${plata(C.pesos(ingresos - gastos))}` : '';
  const vacio = $('#vacio-mov');
  vacio.hidden = lista.length > 0;
  const total = (app.estado.asientos || []).length;
  vacio.innerHTML = total ? 'Ningún movimiento coincide con los filtros. <button class="enlace" data-quitar="todo">Limpiar filtros</button>'
    : `Todavía no hay movimientos en ${nombreMes(app.mes)}. Cargá el primero en la fila de arriba${Voz.disponible() ? ' o dictalo' : ''}.`;
}

/** Orden del Libro diario: por número del ejercicio si lo hay; si no, por fecha y número interno. */
function compararAsientos(x, y) {
  if (x.nro && y.nro && x.fecha.slice(0, 4) === y.fecha.slice(0, 4)) return x.nro - y.nro;
  return x.fecha < y.fecha ? -1 : x.fecha > y.fecha ? 1 : ordenAsiento(x) - ordenAsiento(y);
}

function renderDiario(lista) {
  // Los asientos del cierre de ejercicio (refundición, cierre y apertura) se ven en el Diario, salvo que haya filtros.
  const conFiltros = Object.values(app.filtros || {}).some(Boolean);
  const formales = conFiltros ? [] : C.agrupar((enAnio() ? app.anio.formales : app.estado.formales) || []);
  const asientos = lista.map((d) => d.a).concat(formales).sort(compararAsientos);
  let debe = 0;
  let haber = 0;
  $('#lista-diario').innerHTML = asientos.map((a) => {
    const filas = a.lineas.slice().sort((x, y) => (C.centavos(y.debe) > 0) - (C.centavos(x.debe) > 0)).map((l, i) => {
      debe += C.centavos(l.debe);
      haber += C.centavos(l.haber);
      const enHaber = C.centavos(l.haber) > 0;
      return `<tr class="${i === 0 ? 'asiento-inicio' : ''}">
        <td${i === 0 && a.numero ? ` title="N.º interno de registro: ${a.numero}"` : ''}>${i === 0 ? nroAsiento(a) : ''}</td><td>${i === 0 ? fechaCorta(a.fecha) : ''}</td>
        <td class="${enHaber ? 'haber-cuenta' : ''}">${enHaber ? 'a ' : ''}${esc(l.cuenta)} ${esc(nombreCuenta(l.cuenta))}${l.instrumento && instrumento(l.instrumento) ? ` <span class="etiqueta">${esc(instrumento(l.instrumento).nombre)}</span>` : ''}</td>
        <td class="num">${C.centavos(l.debe) ? plata(l.debe).slice(2) : ''}</td><td class="num">${C.centavos(l.haber) ? plata(l.haber).slice(2) : ''}</td></tr>`;
    }).join('');
    // 🗑 (o ⊘ en un mes cerrado) también desde el Diario; los asientos del cierre de ejercicio se quitan reabriendo el ejercicio.
    const formal = ['refundicion', 'cierre', 'reapertura'].includes(a.tipo);
    const cerrado = mesCerrado(a.fecha.slice(0, 7));
    const accion = formal || enAnio() || a.lineas.some((l) => l.pendiente) ? ''
      : !cerrado ? '<button class="icono" data-borrar aria-label="Borrar asiento" title="Borrar asiento">🗑</button>'
      : anulable(a) && (app.estado.version || 0) >= 15 ? '<button class="icono" data-anular aria-label="Anular con contraasiento" title="Anular con contraasiento">⊘</button>' : '';
    return filas + `<tr data-id="${esc(a.id)}"><td></td><td></td><td class="nota" colspan="2">${esc(a.concepto)}${a.notas ? ' · ' + esc(a.notas) : ''}${etiquetaAnulado(a)}${chipsRelacionados(a)}</td><td class="acciones num">${accion}</td></tr>`;
  }).join('') || '<tr><td colspan="5" class="vacio">No hay asientos para mostrar.</td></tr>';
  $('#diario-debe').textContent = plata(C.pesos(debe)).slice(2);
  $('#diario-haber').textContent = plata(C.pesos(haber)).slice(2);
}

/** Botón "Expandir todo / Contraer todo" de la lista de cuentas del Mayor (2.46.8, pedido de la usuaria). */
function actualizarBotonMayor() {
  const b = $('#btn-mayor-todo');
  if (!b) return;
  const grupos = $$('#mayor-lista .may-grupo');
  b.hidden = !grupos.length;
  const algo = grupos.some((d) => d.open);
  b.setAttribute('aria-expanded', String(algo));
  b.querySelector('.txt').textContent = algo ? 'Contraer todo' : 'Expandir todo';
}
function alternarMayorTodo() {
  const grupos = $$('#mayor-lista .may-grupo');
  const abrir = !grupos.some((d) => d.open);
  grupos.forEach((d) => { d.open = abrir; if (abrir) app.mayorAbiertos.add(d.dataset.raiz); else app.mayorAbiertos.delete(d.dataset.raiz); });
  actualizarBotonMayor();
}

function renderMayor() {
  const filtro = sinAcentos($('#mayor-buscar').value);
  const grupos = [['1', 'Activo'], ['2', 'Pasivo'], ['3', 'Patrimonio'], ['4', 'Ingresos'], ['5', 'Gastos']];
  const resumen = app.estado.resumen;
  if (!app.mayorCuenta) app.mayorCuenta = (medios()[0] || {}).codigo || '';
  const actual = app.mayorCuenta || '';
  app.mayorAbiertos = app.mayorAbiertos || new Set([actual.charAt(0) || '1']);
  const boton = (c, sub) => {
    const v = C.saldoHasta(resumen, c.codigo, enAnio() ? app.anio.hasta : app.mes);
    return `<button type="button" data-mayor="${c.codigo}" class="may-cuenta${sub ? ' sub' : ''}${c.codigo === actual ? ' activa' : ''}" title="${esc(c.codigo + ' ' + c.nombre)}">
      <span class="cod">${c.codigo}</span><span class="nom">${esc(c.nombre)}</span><span class="num${C.centavos(v) ? '' : ' cero'}">${plata(v)}</span></button>`;
  };
  $('#mayor-lista').innerHTML = grupos.map(([raiz, titulo]) => {
    const cs = hojas(raiz).filter((c) => !filtro || sinAcentos(c.nombre + ' ' + c.codigo).includes(filtro));
    if (!cs.length) return '';
    // Agrupadas por rubro (segundo nivel): el rubro va como subtítulo y sus cuentas debajo, con sangría.
    const porRubro = [];
    cs.forEach((c) => {
      const rub = c.codigo.split('.').slice(0, 2).join('.');
      let g = porRubro.find((x) => x.rub === rub);
      if (!g) porRubro.push((g = { rub, cs: [] }));
      g.cs.push(c);
    });
    const cuerpo = porRubro.map((g) => {
      const r = cuenta(g.rub);
      const solo = g.cs.length === 1 && g.cs[0].codigo === g.rub;
      if (solo || !r) return g.cs.map((c) => boton(c, false)).join('');
      return `<div class="may-rubro"><span class="cod">${g.rub}</span><span>${esc(r.nombre)}</span></div>` + g.cs.map((c) => boton(c, true)).join('');
    }).join('');
    const abierto = filtro || app.mayorAbiertos.has(raiz);
    return `<details class="may-grupo" data-raiz="${raiz}"${abierto ? ' open' : ''}><summary><span class="cod">${raiz}</span><span class="nom">${titulo}</span><span class="contador">${cs.length}</span></summary>${cuerpo}</details>`;
  }).join('') || '<p class="nota">No hay cuentas con ese nombre o código.</p>';
  $$('#mayor-lista .may-grupo').forEach((d) => d.addEventListener('toggle', () => {
    actualizarBotonMayor();
    if (filtro) return;
    if (d.open) app.mayorAbiertos.add(d.dataset.raiz); else app.mayorAbiertos.delete(d.dataset.raiz);
  }));
  actualizarBotonMayor();
  const cod = app.mayorCuenta;
  if (!cod || !cuenta(cod)) {
    $('#mayor-titulo').textContent = 'Elegí una cuenta';
    actualizarBotonConciliacion();
    $('#mayor-saldo').textContent = '';
    $('#lista-mayor').innerHTML = '';
    $('#pie-mayor').innerHTML = '';
    return;
  }
  const anio = enAnio();
  const may = anio ? C.mayor(cod, app.anio.asientos.concat(app.anio.formales), resumen, app.anio.anio + '-01')
    : C.mayor(cod, app.estado.asientos.concat(app.estado.formales || []), resumen, app.mes);
  const cerrado = anio || mesCerrado(app.mes);
  $('#mayor-titulo').textContent = `${cod} ${nombreCuenta(cod)}`;
  actualizarBotonConciliacion();
  if (anio) { $('#btn-conciliacion').hidden = true; $('#btn-importar').hidden = true; }
  $('#mayor-saldo').textContent = 'Saldo: ' + plata(may.final);
  const sinConciliar = may.movs.filter((l) => l.conciliado !== 'si').length;
  $('#lista-mayor').innerHTML = `<tr data-fijo><td></td><td></td><td></td><td><b>Saldo al inicio del ${anio ? 'año' : 'mes'}</b></td><td></td><td></td><td class="num"><b>${plata(may.inicial).slice(0)}</b></td></tr>`
    + may.movs.map((l) => `<tr>
      <td><input type="checkbox" data-conciliar="${esc(l.id)}" data-linea="${l.linea}" ${l.conciliado === 'si' ? 'checked' : ''} ${cerrado ? 'disabled' : ''} aria-label="Conciliado"></td>
      <td>${fechaCorta(l.fecha)}</td><td>${nroAsiento(l)}</td><td>${esc(l.concepto)}${l.instrumento && instrumento(l.instrumento) ? ` <span class="etiqueta">${esc(instrumento(l.instrumento).nombre)}</span>` : ''}</td>
      <td class="num">${C.centavos(l.debe) ? plata(l.debe).slice(2) : ''}</td><td class="num">${C.centavos(l.haber) ? plata(l.haber).slice(2) : ''}</td>
      <td class="num">${plata(l.saldo)}</td></tr>`).join('');
  $('#pie-mayor').innerHTML = `<tr><td colspan="4">Totales del ${anio ? 'año' : 'mes'}${may.movs.length ? ` · ${sinConciliar} sin conciliar` : ''}</td>
    <td class="num">${plata(may.debe).slice(2)}</td><td class="num">${plata(may.haber).slice(2)}</td><td class="num">${plata(may.final)}</td></tr>`;
}

// ───────────────────────── Formulario de carga ─────────────────────────

const ETIQUETAS = {
  gasto: { medio: 'Medio de pago', categoria: 'Categoría' },
  ingreso: { medio: 'Entra en', categoria: 'Categoría' },
  pago_tarjeta: { medio: 'Pagado desde', destino: 'Tarjeta' },
  transferencia: { medio: 'Sale de', destino: 'Entra en' },
  prestamo: { medio: 'Cuenta' },
};

/** Rubro de impuestos y servicios (el del campo Vencimiento del formulario). */
function rubroImpServ() {
  return rubros('5').find((c) => /imp.*serv/i.test(sinAcentos(c.nombre))) || null;
}
function esImpServ(codigo) {
  const r = rubroImpServ();
  return !!r && !!codigo && String(codigo).startsWith(r.codigo + '.');
}

function renderForm() {
  const t = app.tipo;
  $$('#tipos button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.tipo === t)));
  $$('#form-mov [data-para]').forEach((el) => { el.hidden = !el.dataset.para.split(' ').includes(t); });
  const et = ETIQUETAS[t];
  $('#lbl-medio').textContent = t === 'prestamo'
    ? ({ recibido: 'Entra en', cobro: 'Entra en', devolucion: 'Sale de', dado: 'Sale de' }[$('#m-sentido').value] || et.medio)
    : et.medio;
  if (et.categoria) $('#lbl-categoria').textContent = et.categoria;
  if (et.destino) $('#lbl-destino').textContent = et.destino;
  const val = (id) => $(id).value;
  const cat = val('#m-categoria');
  const med = val('#m-medio');
  const des = val('#m-destino');
  const pre = val('#m-prestamo');
  const cimp = val('#m-cimpuestos');
  if (t === 'gasto' || t === 'ingreso') {
    $('#m-categoria').innerHTML = opcionesAgrupadas(t === 'gasto' ? categoriasGasto() : categoriasIngreso(), cat, 'Elegí…');
  }
  const listaMedio = listaMedioPara(t);
  $('#m-medio').innerHTML = opcionesAgrupadas(listaMedio, med, 'Elegí…', true);
  if (t === 'pago_tarjeta') $('#m-destino').innerHTML = opcionesAgrupadas(tarjetas(), des, 'Elegí…');
  if (t === 'transferencia') $('#m-destino').innerHTML = opcionesAgrupadas(medios().concat(inversiones(), bienes(), deudas(), creditos()), des, 'Elegí…');
  if (t === 'prestamo') {
    const s = val('#m-sentido');
    const raiz = s === 'dado' || s === 'cobro' ? '1' : '2';
    const lista = prestamos().filter((c) => c.codigo.startsWith(raiz + '.'));
    // Siempre se puede crear el préstamo desde acá, sin ir a Ajustes.
    $('#m-prestamo').innerHTML = opcionesAgrupadas(lista, pre, lista.length ? 'Elegí…' : 'Todavía no hay: creálo abajo')
      + '<option value="__nuevo">＋ Nuevo préstamo…</option>';
  }
  // En Préstamo, los intereses solo van al pagar una cuota (el resto del préstamo no los usa).
  const conIntereses = t === 'prestamo' && $('#m-sentido').value === 'devolucion';
  if (t === 'prestamo') { $('.c-impuestos').hidden = !conIntereses; $('.c-cimpuestos').hidden = !conIntereses; }
  // Fondeo (2.13.0): la cuota sale de una cuenta que solo se usa para el préstamo y antes se le pasa la plata desde otra.
  const conFondeo = conIntereses && !app.editando;
  $('.c-fondeo').hidden = !conFondeo;
  if (conFondeo) {
    const fon = val('#m-fondeo');
    $('#m-fondeo').innerHTML = '<option value="">No, la plata ya estaba en esa cuenta</option>'
      + opcionesAgrupadas(medios().filter((c) => c.codigo !== med), fon, '');
  }
  $('#lbl-impuestos').textContent = t === 'prestamo' ? 'Intereses de la cuota' : 'Impuestos del resumen';
  $('#lbl-cimpuestos').textContent = t === 'prestamo' ? 'Cuenta de intereses' : 'Cuenta de impuestos';
  $('#ayuda-cuotas').textContent = t === 'prestamo'
    ? ($('#m-sentido').value === 'devolucion' ? 'Qué cuota pagás, ej. 3/12' : 'Cantidad de cuotas del préstamo, ej. 12')
    : 'Cantidad, ej. 6. Monto: el total de la compra';
  $('#m-cuotas').placeholder = t === 'prestamo' && $('#m-sentido').value === 'devolucion' ? 'ej. 3/12' : t === 'prestamo' ? 'ej. 12' : 'ej. 6';
  if (t === 'pago_tarjeta' || conIntereses) {
    const sugerida = cimp || (categoriasGasto().find((c) => /interes|comision|impuesto|sello/.test(sinAcentos(c.nombre))) || {}).codigo;
    // Percepciones (dólar tarjeta, etc.): van a un crédito a recuperar, no a gasto (2.17.0).
    $('#m-cimpuestos').innerHTML = opcionesAgrupadas(categoriasGasto().concat(t === 'pago_tarjeta' ? creditos() : []), sugerida, 'Elegí…');
  }
  $('.c-vencimiento').hidden = !(t === 'gasto' && esImpServ($('#m-categoria').value));
  $('#lista-conceptos').innerHTML = ((app.estado && app.estado.conceptos) || []).slice(0, 300)
    .sort((a, b) => compararNombres(a.concepto, b.concepto)).map((c) => `<option value="${esc(c.concepto)}">`).join('');
  const cerrado = mesCerrado(app.mes) && !app.editando;
  $('#btn-guardar').disabled = false;
  $('#form-titulo').textContent = app.editando ? `Editando el N.º ${nroAsiento(app.editando)}` : 'Nuevo';
  $('#form-mov').classList.toggle('editando', !!app.editando);
  $('#btn-guardar').textContent = app.editando ? 'Guardar cambios' : 'Agregar ⏎';
  $('#btn-cancelar-edicion').hidden = !app.editando;
  $('#btn-guardar-otro').hidden = !!app.editando;
  if (!$('#m-fecha').value) $('#m-fecha').value = fechaPorDefecto();
  actualizarMonedaForm();
  if (cerrado && !$('#form-mov').dataset.avisoCerrado) {
    $('#m-asiento').textContent = `${nombreMes(app.mes)} está cerrado: lo que cargues tiene que ir con fecha de un mes abierto.`;
  } else actualizarPrevia();
}

function fechaPorDefecto() {
  const hoy = hoyIso();
  if (hoy.slice(0, 7) === app.mes) return hoy;
  return app.mes < hoy.slice(0, 7) ? ultimoDia(app.mes) : app.mes + '-01';
}

function datosForm() {
  return {
    tipo: app.tipo,
    monto: leerMonto($('#m-monto').value),
    categoria: $('#m-categoria').value,
    medio: $('#m-medio').value.split('~')[0],
    instrumento: $('#m-medio').value.split('~')[1] || '',
    destino: $('#m-destino').value,
    impuestos: leerMonto($('#m-impuestos').value),
    cuentaImpuestos: $('#m-cimpuestos').value,
    sentido: $('#m-sentido').value,
    prestamo: $('#m-prestamo').value,
    fondeo: $('.c-fondeo').hidden ? '' : $('#m-fondeo').value,
  };
}

// ───────────────────────── Moneda extranjera ─────────────────────────

const monedaDe = (codigo) => ((cuenta(codigo) || {}).moneda || '');
const SIMBOLO = { USD: 'US$', EUR: '€' };

/** Cotización del día con la configuración de la familia (null si todavía no hay). */
function cotizacionHoy(moneda, lado) {
  const e = app.estado || {};
  return C.cotizacionDe(e.cotizaciones, e.config, moneda, lado);
}

/** Pide las cotizaciones al script una vez por día (las trae de DolarAPI, con caché). */
async function actualizarCotizaciones(forzar) {
  const e = app.estado;
  if (!e || !e.config) return;
  if (!forzar && (app.cotizPedida || (e.cotizaciones && e.cotizaciones.fecha === hoyIso()))) return;
  app.cotizPedida = true;
  try {
    const j = await api('cotizaciones', {});
    e.cotizaciones = j.cotizaciones;
    if (j.cotizaciones && j.cotizaciones.error) toast(j.cotizaciones.error, true);
    actualizarMonedaForm();
    if (app.vista === 'ajustes') renderCotizacion();
    if (app.vista === 'balance') renderBalance();
  } catch (err) { if (forzar) toast(err.message, true); }
}

/** Moneda extranjera del movimiento que se está cargando ('' si todo es en pesos) y de qué lado está. */
function monedaDelForm() {
  try {
    // Con monto 1 para saber de qué lado queda la cuenta aunque todavía no haya monto.
    const ls = C.armarLineas(Object.assign(datosForm(), { monto: 1 }));
    const l = ls.find((x) => x.cuenta && monedaDe(x.cuenta));
    return l ? { moneda: monedaDe(l.cuenta), lado: C.centavos(l.debe) ? 'venta' : 'compra' } : null;
  } catch (e) { return null; }
}

/** Muestra u oculta "Monto en US$" y "Cotización" y completa la cotización del día si está vacía. */
function actualizarMonedaForm() {
  const mf = monedaDelForm();
  $('.c-montoorig').hidden = !mf;
  $('.c-cotiz').hidden = !mf;
  const capital = app.tipo === 'prestamo' && $('#m-sentido').value === 'devolucion';
  $('#lbl-monto').textContent = mf ? (capital ? 'Capital en pesos' : 'Monto en pesos') : capital ? 'Capital' : 'Monto';
  if (!mf) { $('#m-monto').readOnly = false; return; }
  $('#lbl-montoorig').textContent = `Monto en ${SIMBOLO[mf.moneda]}`;
  $('#m-monto').readOnly = true;
  const c = cotizacionHoy(mf.moneda, mf.lado);
  $('#m-cotiz-fuente').textContent = c ? `(${{ bolsa: 'MEP', oficial: 'oficial', blue: 'blue', manual: 'manual' }[c.tipo]} ${mf.lado})` : '';
  // La cotización del día se completa sola (y se actualiza si cambia el lado), salvo que la hayan escrito a mano.
  const ci = $('#m-cotiz');
  if (c && (!ci.value || ci.dataset.auto)) { ci.value = formato.format(c.valor); ci.dataset.auto = '1'; }
  if (!c) actualizarCotizaciones();
  recalcularPesos();
}

/** Monto en pesos = monto en moneda × cotización. */
function recalcularPesos() {
  if ($('.c-montoorig').hidden) return;
  const orig = leerMonto($('#m-montoorig').value);
  const cot = leerMonto($('#m-cotiz').value);
  $('#m-monto').value = orig && cot ? formato.format(C.aPesos(orig, cot)) : '';
  actualizarPrevia();
}

/** Renderiza Ajustes › Cotización. */
function renderCotizacion() {
  const e = app.estado;
  const sec = $('#aj-cotizacion');
  sec.hidden = !e || !e.config;
  if (sec.hidden) return;
  const cfg = e.config;
  if (document.activeElement !== $('#cfg-cotizacion')) $('#cfg-cotizacion').value = cfg.cotizacion || 'oficial';
  $('#cfg-manual').hidden = $('#cfg-cotizacion').value !== 'manual';
  if (!$('#cfg-manual-usd').value && cfg.manual && cfg.manual.USD) $('#cfg-manual-usd').value = formato.format(cfg.manual.USD);
  if (!$('#cfg-manual-eur').value && cfg.manual && cfg.manual.EUR) $('#cfg-manual-eur').value = formato.format(cfg.manual.EUR);
  const c = e.cotizaciones;
  const fila = (n, x) => (x ? `<li><span>${n}</span><span class="num">compra ${plata(x.compra)} · venta ${plata(x.venta)}</span></li>` : '');
  $('#cotiz-hoy').innerHTML = c
    ? `<p>Cotizaciones del ${fechaCorta(c.fecha)} (${esc(c.fuente || '')})${c.error ? ` · <b>${esc(c.error)}</b>` : ''}:</p><ul class="lista-simple">
      ${fila('Dólar MEP', c.USD && c.USD.bolsa)}${fila('Dólar oficial', c.USD && c.USD.oficial)}${fila('Dólar blue', c.USD && c.USD.blue)}${fila('Euro oficial', c.EUR && c.EUR.oficial)}</ul>`
    : '<p>Todavía no se trajo ninguna cotización. Tocá "Actualizar cotización".</p>';
}

async function guardarCotizacion() {
  const datos = { cotizacion: $('#cfg-cotizacion').value };
  if (datos.cotizacion === 'manual') datos.manual = { USD: leerMonto($('#cfg-manual-usd').value), EUR: leerMonto($('#cfg-manual-eur').value) };
  if (datos.cotizacion === 'manual' && !datos.manual.USD && !datos.manual.EUR) { toast('Cargá al menos la cotización del dólar', true); return; }
  try {
    const j = await api('configGuardar', datos);
    app.estado.config = j.config;
    toast('Cotización guardada ✓');
    renderCotizacion();
  } catch (err) { toast(err.message, true); }
}

function actualizarPrevia() {
  const m = datosForm();
  const el = $('#m-asiento');
  try {
    const ls = C.armarLineas(m);
    if (!m.monto || ls.some((l) => !l.cuenta)) { el.textContent = 'Asiento: completá monto y cuentas para verlo.'; return; }
    el.textContent = ((m.tipo === 'gasto' || m.tipo === 'ingreso') && m.monto < 0 ? 'Devolución · ' : '') + 'Asiento: ' + ls.map((l) => (C.centavos(l.debe) ? 'D ' : 'H ') + nombreCuenta(l.cuenta) + ' ' + plata(l.debe || l.haber)).join(' · ')
      + (m.fondeo && m.medio ? ` · Antes, otro asiento de transferencia: D ${nombreCuenta(m.medio)} / H ${nombreCuenta(m.fondeo)} ${plata(totalCuota(m))}` : '');
  } catch (e) { el.textContent = ''; }
}

/** Total que sale de la cuenta al pagar una cuota (capital + intereses), en pesos con 2 decimales. */
const totalCuota = (m) => C.pesos(C.centavos(m.monto) + C.centavos(m.impuestos || 0));

/** Al elegir un concepto ya usado, completa las cuentas de la última vez. */
function completarConcepto() {
  const t = sinAcentos($('#m-concepto').value.trim());
  if (!t || app.editando) return;
  const c = ((app.estado && app.estado.conceptos) || []).find((x) => sinAcentos(x.concepto) === t);
  if (!c) return;
  if (c.tipo !== app.tipo) { app.tipo = c.tipo; renderForm(); }
  const poner = (id, v) => { if (v && cuenta(v) && [...$(id).options].some((o) => o.value === v)) $(id).value = v; };
  if (c.tipo === 'gasto') { poner('#m-categoria', c.debe[0]); poner('#m-medio', c.haber[0]); }
  if (c.tipo === 'ingreso') { poner('#m-categoria', c.haber[0]); poner('#m-medio', c.debe[0]); }
  if (c.tipo === 'pago_tarjeta') { poner('#m-destino', c.debe.find((x) => C.tipoDe(x) === 'pasivo')); poner('#m-medio', c.haber[0]); }
  if (c.tipo === 'transferencia') { poner('#m-destino', c.debe[0]); poner('#m-medio', c.haber[0]); }
  renderForm();
}

/**
 * Deja el formulario listo para cargar otro: vacía todos los campos y las cuentas elegidas.
 * Se conservan el tipo y (con `mantenerFecha`) la fecha, para cargar varios del mismo día seguidos.
 */
/** Aviso arriba del formulario cuando lo completó un botón (Pagar cuota, Registrar pago): nada se guardó todavía. */
function avisoPrecarga(texto) {
  $('#form-precarga').hidden = !texto;
  $('#form-precarga-txt').textContent = texto || '';
}

function limpiarForm(mantenerFecha) {
  avisoPrecarga('');
  const fecha = $('#m-fecha').value;
  ['#m-concepto', '#m-monto', '#m-impuestos', '#m-cuotas', '#m-notas', '#m-vencimiento', '#m-montoorig', '#m-cotiz',
    '#m-categoria', '#m-medio', '#m-destino', '#m-prestamo', '#m-fondeo'].forEach((id) => { $(id).value = ''; });
  $('#m-fecha').value = mantenerFecha && fecha ? fecha : fechaPorDefecto();
  delete $('#m-cotiz').dataset.auto;
  app.origen = 'manual';
  app.ticketCuit = null;
  app.editando = null;
  renderForm();
}

async function guardarMovimiento(otro) {
  const m = datosForm();
  const fecha = $('#m-fecha').value;
  const concepto = $('#m-concepto').value.trim();
  if (!fecha) return errorForm('#m-fecha', 'Falta la fecha');
  if (mesCerrado(fecha.slice(0, 7))) return errorForm('#m-fecha', `${nombreMes(fecha.slice(0, 7))} está cerrado. Usá una fecha de un mes abierto.`);
  if (!concepto) return errorForm('#m-concepto', 'Falta el concepto');
  // En Gasto e Ingreso un monto negativo es una devolución (el asiento se invierte); en los demás tipos va en positivo.
  const admiteNegativo = app.tipo === 'gasto' || app.tipo === 'ingreso';
  if (!m.monto || (m.monto < 0 && !admiteNegativo)) return errorForm('#m-monto', admiteNegativo ? 'Falta el monto' : 'El monto tiene que ser mayor que cero');
  let lineas = C.armarLineas(m);
  const falta = lineas.find((l) => !l.cuenta);
  if (falta) {
    const id = { gasto: '#m-categoria', ingreso: '#m-categoria', pago_tarjeta: '#m-destino', transferencia: '#m-destino', prestamo: '#m-prestamo' }[app.tipo];
    return errorForm(!m.medio ? '#m-medio' : id, 'Elegí todas las cuentas');
  }
  if (app.tipo === 'transferencia' && m.medio === m.destino) return errorForm('#m-destino', 'La cuenta de origen y la de destino son la misma');
  if (!C.balanceado(lineas)) return errorForm('#m-monto', 'El asiento no balancea');
  try {
    lineas = C.anotarMoneda(lineas, monedaDe, leerMonto($('#m-montoorig').value), leerMonto($('#m-cotiz').value));
  } catch (e) { return errorForm(leerMonto($('#m-montoorig').value) ? '#m-cotiz' : '#m-montoorig', e.message); }
  const antes = app.editando;
  const vencimiento = !$('.c-vencimiento').hidden ? $('#m-vencimiento').value : '';
  const datos = {
    id: antes ? antes.id : nuevoId(), fecha, concepto, tipo: app.tipo, lineas,
    cuotas: app.tipo === 'gasto' || app.tipo === 'prestamo' ? $('#m-cuotas').value.trim() : '', notas: $('#m-notas').value.trim(),
    origen: antes ? antes.origen || 'manual' : app.origen, vencimiento,
  };
  if (m.instrumento) datos.instrumento = m.instrumento;
  const ult = leerLS(LS_ULTIMOS, {});
  ult[app.tipo] = { medio: $('#m-medio').value };
  guardarLS(LS_ULTIMOS, ult);
  // Fondeo: transferencia de la cuenta real a la del préstamo, misma fecha y el total de la cuota, como asiento aparte.
  let fondeo = null;
  if (!antes && m.fondeo && app.tipo === 'prestamo' && m.sentido === 'devolucion') {
    if (m.fondeo === m.medio) return errorForm('#m-fondeo', 'La cuenta de la que pasaste la plata es la misma de la que sale la cuota');
    if (monedaDe(m.fondeo) !== monedaDe(m.medio)) return errorForm('#m-fondeo', 'Las dos cuentas tienen que estar en la misma moneda: cargá la transferencia aparte');
    if (!monedaDe(m.medio)) {
      fondeo = { id: nuevoId(), fecha, concepto: ('Fondeo ' + concepto).slice(0, 100), tipo: 'transferencia', cuotas: '', notas: 'Para pagar: ' + concepto.slice(0, 150),
        origen: app.origen, vencimiento: '', lineas: C.armarLineas({ tipo: 'transferencia', monto: totalCuota(m), medio: m.fondeo, destino: m.medio }) };
    }
    const fon = leerLS(LS_FONDEO, {});
    fon[m.prestamo] = m.fondeo;
    guardarLS(LS_FONDEO, fon);
  } else if (!antes && app.tipo === 'prestamo' && m.sentido === 'devolucion' && m.prestamo) {
    const fon = leerLS(LS_FONDEO, {});
    if (fon[m.prestamo]) { delete fon[m.prestamo]; guardarLS(LS_FONDEO, fon); }
  }
  // Lo que conviene mirar antes de guardar (2.73.0). La pregunta queda en app.preguntando para que la fila de la grilla espere la respuesta.
  const avisos = avisosAlCargar(datos, antes, fondeo);
  if (avisos.length) {
    app.preguntando = pedir({ titulo: avisos.length > 1 ? 'Revisalo antes de guardar' : avisos[0].titulo, lineas: true, destructivo: true,
      texto: avisos.map((x) => x.texto).join('\n\n'), boton: antes ? 'Guardar igual' : 'Cargar igual' });
    const sigue = await app.preguntando;
    app.preguntando = null;
    if (!sigue) { if (!modoGrilla() || $('#m-concepto').offsetParent) $('#m-concepto').focus(); return false; }
  }
  // Lo cargado con un ticket se recuerda por CUIT, para completar solo la próxima vez.
  if (datos.origen === 'ticket' && app.ticketCuit) {
    const recordado = { concepto, categoria: m.categoria, medio: m.medio };
    const cuits = leerLS(LS_CUITS, {});
    cuits[app.ticketCuit] = recordado;
    guardarLS(LS_CUITS, cuits);
    // Con el script v12 se comparte en la planilla (sin conexión queda en la cola, como los movimientos).
    if (app.estado && app.estado.comercios) {
      const ya = app.estado.comercios.find((c) => c.cuit === app.ticketCuit) || {};
      if (ya.concepto !== concepto || ya.categoria !== m.categoria || ya.medio !== m.medio) {
        api('comercioGuardar', { lista: [Object.assign({ cuit: app.ticketCuit }, recordado)] }).catch(() => {});
      }
    }
  }
  limpiarForm(true);
  if (!otro) cerrarFormCelular();
  try {
    if (fondeo) await api('asientoGuardar', fondeo);
    const j = await api('asientoGuardar', datos);
    render();
    const otroMes = fecha.slice(0, 7) !== app.mes ? ` en ${nombreMes(fecha.slice(0, 7))}` : '';
    const msg = (antes ? 'Cambios guardados' : (fondeo ? 'Agregados el fondeo y la cuota' : 'Agregado') + otroMes) + (j.offline ? ' (sin conexión: se envía después)' : ' ✓');
    ofrecerDeshacer(msg, antes
      ? () => api('asientoGuardar', asientoADatos(antes)).then(render)
      : () => api('asientoBorrar', { id: datos.id }).then(() => (fondeo ? api('asientoBorrar', { id: fondeo.id }) : null)).then(render));
    if (!j.offline) refrescarPronto();
  } catch (e) {
    toast(e.message, true);
    if (antes) editar(antes.id);
  }
  // Si el formulario sigue a la vista (PC o "Guardar y otro"), el cursor vuelve al concepto.
  if (otro || $('#m-concepto').offsetParent) $('#m-concepto').focus();
}

function errorForm(sel, msg) {
  toast(msg, true);
  // Si se está guardando desde la grilla, el cursor va al campo de la fila y no al formulario (que está cerrado).
  if (app.filaActiva) {
    const f = { '#m-fecha': 'fecha', '#m-concepto': 'concepto', '#m-monto': 'monto', '#m-categoria': 'categoria', '#m-destino': 'categoria',
      '#m-prestamo': 'categoria', '#m-medio': 'medio', '#m-fondeo': 'medio' }[sel];
    const campo = f && app.filaActiva.querySelector(`[data-f="${f}"]`);
    if (campo) campo.focus();
    return false;
  }
  const el = $(sel);
  if (el) el.focus();
  return false;
}

function asientoADatos(a) {
  return {
    id: a.id, fecha: a.fecha, concepto: a.concepto, tipo: a.tipo, cuotas: a.cuotas || '', notas: a.notas || '', origen: a.origen || 'manual',
    vencimiento: a.vencimiento || '',
    lineas: a.lineas.map(lineaADatos),
    ...(instrumentoDeLineas(a.lineas) ? { instrumento: instrumentoDeLineas(a.lineas) } : {}),
  };
}

/** Línea para volver a mandar al script (con la moneda, si la tiene). */
function lineaADatos(l) {
  const r = { cuenta: l.cuenta, debe: l.debe || 0, haber: l.haber || 0 };
  if (l.moneda && Number(l.montoOrig)) Object.assign(r, { moneda: l.moneda, montoOrig: Number(l.montoOrig), cotizacion: Number(l.cotizacion) });
  return r;
}

function ofrecerDeshacer(msg, hacer) {
  app.deshacer = hacer;
  toast(msg, false, { texto: 'Deshacer', hacer: deshacer });
}
async function deshacer() {
  const h = app.deshacer;
  app.deshacer = null;
  if (!h) return;
  try { await h(); toast('Se deshizo'); refrescarPronto(); } catch (e) { toast(e.message, true); }
}

function asientoPorId(id) {
  return C.agrupar(app.estado.asientos).find((a) => a.id === id);
}

function editar(id, enPanel) {
  if (enAnio()) { toast('Estás viendo todo el año: para modificar, elegí el mes del movimiento.', true); return; }
  const a = asientoPorId(id);
  if (!a) return;
  // Facturas a pagar (2.25.0): su gasto se cambia desde la factura y su pago se borra y se vuelve a hacer.
  const fac = facturaDeAsiento(id);
  if (fac && fac.asiento === id) { dialogoFactura(fac); return; }
  if (fac && !mesCerrado(a.fecha.slice(0, 7))) { toast('Es el pago de una factura: si está mal, borralo (la factura vuelve a quedar pendiente) y pagala de nuevo desde Facturas a pagar.', true); return; }
  if (mesCerrado(a.fecha.slice(0, 7))) { anular(id); return; }
  if (!ETIQUETAS[a.tipo]) { toast('Los asientos de apertura, ajuste y arqueo no se editan: borralo y volvé a cargarlo.', true); return; }
  if (modoGrilla() && !enPanel) return editarEnFila(a);
  app.filaEdit = null;
  cargarEnForm(a);
  abrirFormCelular();
  $('#form-mov').scrollIntoView({ block: 'nearest' });
  $('#m-monto').focus();
}

/** Completa el formulario con un movimiento existente y lo deja "en edición". */
function cargarEnForm(a) {
  const m = C.leerLineas(a.tipo, a.lineas, esPrestamo);
  app.tipo = a.tipo;
  app.editando = { id: a.id, numero: a.numero, nro: a.nro, fecha: a.fecha, concepto: a.concepto, tipo: a.tipo, cuotas: a.cuotas, notas: a.notas,
    origen: a.origen, vencimiento: a.lineas[0].vencimiento || '', lineas: a.lineas.map(lineaADatos), instrumento: instrumentoDeLineas(a.lineas) };
  $('#m-sentido').value = m.sentido || 'recibido';
  renderForm();
  $('#m-fecha').value = a.fecha;
  $('#m-concepto').value = a.concepto;
  $('#m-monto').value = formato.format(m.monto);
  const poner = (id, v) => { if (v) $(id).value = v; };
  poner('#m-categoria', m.categoria);
  const instEd = a.lineas.find((l) => l.cuenta === m.medio && l.instrumento);
  poner('#m-medio', m.medio);
  if (instEd && [...$('#m-medio').options].some((o) => o.value === m.medio + '~' + instEd.instrumento)) $('#m-medio').value = m.medio + '~' + instEd.instrumento;
  poner('#m-destino', m.destino);
  poner('#m-prestamo', m.prestamo);
  poner('#m-cimpuestos', m.cuentaImpuestos);
  $('#m-impuestos').value = m.impuestos ? formato.format(m.impuestos) : '';
  $('#m-cuotas').value = a.cuotas || '';
  $('#m-notas').value = a.notas || '';
  $('#m-vencimiento').value = a.lineas[0].vencimiento || '';
  const lm = a.lineas.find((l) => l.moneda && Number(l.montoOrig));
  $('#m-montoorig').value = lm ? formato.format(Number(lm.montoOrig)) : '';
  $('#m-cotiz').value = lm ? formato.format(Number(lm.cotizacion)) : '';
  renderForm();
}

function cancelarEdicion() {
  limpiarForm();
  cerrarFormCelular();
}

/**
 * Anular con contraasiento (2.16.0, criterio contable): en un mes cerrado no se borra ni se edita; se carga con fecha
 * de hoy un asiento con Debe y Haber invertidos que deja sin efecto al original, y el original queda marcado "anulado".
 */
async function anular(id) {
  const a = asientoPorId(id);
  if (!a) return;
  const fac = facturaDeAsiento(id);
  if (fac && fac.asiento === id) return borrarFactura(fac.id);
  if ((app.estado.version || 0) < 15) { toast('Ese mes está cerrado. Para anular con contraasiento hay que pegar el script nuevo de la planilla (versión 15).', true); return; }
  if (!anulable(a)) { toast(((app.estado.anulados || {})[a.id]) ? 'Ese asiento ya está anulado.' : 'Ese asiento no se anula.', true); return; }
  const hoy = hoyIso();
  if (mesCerrado(hoy.slice(0, 7))) { toast(`${nombreMes(hoy.slice(0, 7))} está cerrado: la anulación va con fecha de hoy, en un mes abierto.`, true); return; }
  const ok = await pedir({
    titulo: 'Anular con contraasiento',
    texto: `${nombreMes(a.fecha.slice(0, 7))} está cerrado, así que "${a.concepto}" del ${fechaCorta(a.fecha)} no se borra ni se cambia. Se carga hoy (${fechaCorta(hoy)}) un contraasiento con las mismas cuentas y el Debe y el Haber invertidos, que lo deja sin efecto, y el original queda marcado como anulado. El efecto se ve en ${nombreMes(hoy.slice(0, 7))}. Si había que corregirlo, después cargá el movimiento correcto.`,
    boton: 'Anular',
    destructivo: true,
  });
  if (!ok) return;
  try {
    const r = await api('asientoAnular', { id, fecha: hoy });
    await cargar();
    ofrecerDeshacer('Anulado con contraasiento ✓', () => api('asientoBorrar', { id: r.id }).then(() => cargar()));
  } catch (e) { toast(e.message, true); }
}

async function borrar(id) {
  const a = asientoPorId(id);
  if (!a) return;
  if (mesCerrado(a.fecha.slice(0, 7))) return anular(id);
  // El gasto de una factura a pagar se borra con la factura; el pago, al deshacerlo, la vuelve a dejar pagada.
  const fac = facturaDeAsiento(id);
  if (fac && fac.asiento === id) return borrarFactura(fac.id);
  const ok = await pedir({ titulo: 'Borrar movimiento', texto: `¿Borrar "${a.concepto}" del ${fechaCorta(a.fecha)}? Se puede deshacer enseguida.`, boton: 'Borrar', destructivo: true });
  if (!ok) return;
  let pin;
  if (a.tipo === 'apertura') {
    pin = await pedirPin('Borrar la apertura', 'El asiento de apertura se borra solo con el PIN de administración.');
    if (!pin) return;
  }
  const copia = asientoADatos(a);
  if (fac && fac.pagado === id) copia.pagaVencimiento = fac.id;
  try {
    await api('asientoBorrar', { id, pin });
    render();
    ofrecerDeshacer('Movimiento borrado', () => api('asientoGuardar', Object.assign(copia, { pin })).then(render));
    refrescarPronto();
  } catch (e) { toast(e.message, true); }
}

function esCelular() {
  return window.matchMedia('(max-width: 760px)').matches;
}
/** Abre el formulario de carga: en la PC se despliega en su lugar; en el celular es pantalla completa. */
function abrirFormCelular() {
  $('#form-mov').classList.add('abierto');
  botonNuevo(true);
  renderFilaNueva();
  if (esCelular()) document.body.style.overflow = 'hidden';
}
/** El botón de la barra abre y cierra el formulario (pedido de la usuaria: tocarlo de nuevo lo cierra). */
function botonNuevo(abierto) {
  const b = $('#btn-abrir-form');
  b.innerHTML = abierto ? '✕ Cerrar el formulario <kbd>Esc</kbd>' : '＋ Nuevo movimiento <kbd>N</kbd>';
  b.classList.toggle('primario', !abierto);
  b.classList.toggle('secundario', abierto);
  b.setAttribute('aria-expanded', String(abierto));
  $('#barra-nuevo').classList.toggle('con-form', abierto);
}
function alternarForm() {
  if (!$('#form-mov').classList.contains('abierto')) return nuevoMovimiento();
  if (app.editando) cancelarEdicion(); else cerrarFormCelular();
}
/** Lo cierra (sin borrar lo escrito: si se vuelve a abrir, sigue ahí). */
function cerrarFormCelular() {
  const estabaAbierto = $('#form-mov').classList.contains('abierto');
  $('#form-mov').classList.remove('abierto');
  botonNuevo(false);
  renderFilaNueva();
  $('#barra-nuevo').hidden = app.sub !== 'planilla';
  document.body.style.overflow = '';
  if (estabaAbierto && !esCelular() && $('#form-mov').contains(document.activeElement)) $('#btn-abrir-form').focus();
}
function nuevoMovimiento() {
  if (app.vista !== 'movimientos') irA('movimientos');
  if (app.sub !== 'planilla') { app.sub = 'planilla'; renderMovimientos(); }
  // En la grilla, "Nuevo movimiento" lleva el cursor a la fila de carga (el formulario queda para Ticket, Dictar y "Más…").
  if (modoGrilla() && !$('#form-mov').classList.contains('abierto')) {
    renderFilaNueva();
    const c = $('#fila-nueva [data-f="concepto"]');
    if (c) { c.scrollIntoView({ block: 'nearest' }); c.focus(); }
    return;
  }
  abrirFormCelular();
  $('#m-concepto').focus();
}


// ───────────────────────── Carga en la grilla (PC) ─────────────────────────
//
// En la PC la primera fila de la planilla es la de carga y cualquier movimiento se edita en su propia fila, como en una hoja
// de cálculo. Por debajo se usa el mismo guardado del formulario (`guardarMovimiento`), así las reglas contables, la cola sin
// conexión, el Historial y el Deshacer son los mismos. Lo que no entra en celdas (moneda extranjera, intereses, fondeo) se
// completa con "Más…", que pasa lo escrito al formulario. En el celular no hay grilla: sigue el formulario de siempre.

const LS_MODO = 'hog.modoCarga';
const TIPOS_CARGA = ['gasto', 'ingreso', 'pago_tarjeta', 'transferencia', 'prestamo'];
const SENTIDOS = { recibido: 'Pedimos un préstamo', devolucion: 'Pagamos una cuota', dado: 'Le prestamos plata', cobro: 'Nos devolvieron' };
const ROTULO_CUENTA = { gasto: 'Categoría', ingreso: 'Categoría', pago_tarjeta: 'Tarjeta', transferencia: 'Entra en', prestamo: 'Préstamo' };
const CAMPO_CUENTA = { gasto: '#m-categoria', ingreso: '#m-categoria', pago_tarjeta: '#m-destino', transferencia: '#m-destino', prestamo: '#m-prestamo' };

const modoGrilla = () => !esCelular() && localStorage.getItem(LS_MODO) !== 'formulario';

function listaMedioPara(t) {
  return t === 'gasto' ? medios().concat(tarjetas(), deudas(), creditos()) : t === 'transferencia' ? medios().concat(inversiones(), bienes(), creditos()) : t === 'ingreso' ? medios().concat(inversiones(), creditos()) : medios();
}

/** Cuentas que se pueden elegir en la columna Categoría según el tipo (la misma lista que el formulario). */
function listaCuentaPara(v) {
  if (v.tipo === 'gasto') return categoriasGasto().filter((c) => enRubro(c.codigo, v.rubro));
  if (v.tipo === 'ingreso') return categoriasIngreso().filter((c) => enRubro(c.codigo, v.rubro));
  if (v.tipo === 'pago_tarjeta') return tarjetas();
  if (v.tipo === 'transferencia') return medios().concat(inversiones(), bienes(), deudas(), creditos());
  const raiz = v.sentido === 'dado' || v.sentido === 'cobro' ? '1' : '2';
  return prestamos().filter((c) => c.codigo.startsWith(raiz + '.'));
}

/** Código del rubro (segundo nivel) al que pertenece una categoría. */
const rubroCod = (codigo) => (codigo ? String(codigo).split('.').slice(0, 2).join('.') : '');
const enRubro = (codigo, rubro) => !rubro || codigo === rubro || String(codigo).startsWith(rubro + '.');

function medioHabitual(tipo, lista) {
  const m = (leerLS(LS_ULTIMOS, {})[tipo] || {}).medio;
  return m && lista.some((c) => c.codigo === m) ? m : '';
}

function valoresNuevos(tipo) {
  return { tipo, sentido: 'recibido', fecha: fechaPorDefecto(), concepto: '', monto: '', categoria: '', medio: medioHabitual(tipo, listaMedioPara(tipo)), cuotas: '', notas: '' };
}

function valoresDeAsiento(a) {
  const m = C.leerLineas(a.tipo, a.lineas, esPrestamo);
  const cuentaVar = a.tipo === 'gasto' || a.tipo === 'ingreso' ? m.categoria : a.tipo === 'prestamo' ? m.prestamo : m.destino;
  // Si el medio se pagó con un instrumento (débito automático, tarjeta de débito…), la opción lleva "cuenta~instrumento".
  const inst = a.lineas.find((l) => l.cuenta === m.medio && l.instrumento);
  return { tipo: a.tipo, sentido: m.sentido || 'recibido', fecha: a.fecha, concepto: a.concepto, monto: formato.format(m.monto),
    categoria: cuentaVar || '', medio: inst ? m.medio + '~' + inst.instrumento : (m.medio || ''), cuotas: a.cuotas || '', notas: a.notas || '' };
}

/** Celdas de una fila editable (la de carga o la de un movimiento que se edita). */
/** Opciones del campo Rubro: los rubros de gastos o de ingresos, por nombre. */
function opcionesRubro(tipo, elegido) {
  const lista = rubros(tipo === 'gasto' ? '5' : '4').filter((c) => c.codigo !== C.ARQUEO_FALTANTE && c.codigo !== C.ARQUEO_SOBRANTE)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
  return '<option value="">Todos</option>' + lista.map((c) => `<option value="${esc(c.codigo)}"${c.codigo === elegido ? ' selected' : ''}>${esc(c.nombre)}</option>`).join('');
}

function celdasFila(v, esNueva) {
  const t = v.tipo;
  const sel = (f, html, etiqueta, extra) => `<select data-f="${f}" aria-label="${esc(etiqueta)}"${extra || ''}>${html}</select>`;
  const cuotasOk = t === 'gasto' || t === 'prestamo';
  const conRubro = t === 'gasto' || t === 'ingreso';
  const rub = conRubro ? (v.rubro || rubroCod(v.categoria)) : '';
  v = Object.assign({}, v, { rubro: rub });
  const rubro = conRubro
    ? sel('rubro', opcionesRubro(t, rub), 'Rubro')
    : t === 'prestamo'
    ? sel('sentido', Object.keys(SENTIDOS).map((k) => `<option value="${k}"${k === v.sentido ? ' selected' : ''}>${SENTIDOS[k]}</option>`).join(''), '¿Qué pasó?')
    : '';
  const lblMedio = t === 'prestamo' ? 'Cuenta' : ETIQUETAS[t].medio;
  const ok = esNueva ? 'Agregar' : 'Guardar';
  return `<td>${sel('tipo', TIPOS_CARGA.map((x) => `<option value="${x}"${x === t ? ' selected' : ''}>${TIPOS_MOV[x]}</option>`).join(''), 'Tipo de movimiento', esNueva ? '' : ' disabled title="Para cambiar el tipo, borrá el movimiento y cargalo de nuevo"')}</td>
    <td><input data-f="fecha" type="date" value="${esc(v.fecha)}" aria-label="Fecha"></td>
    <td>${rubro}</td>
    <td>${sel('categoria', opcionesAgrupadas(listaCuentaPara(v), v.categoria, 'Elegí…'), ROTULO_CUENTA[t])}</td>
    <td class="c-concepto"><input data-f="concepto" list="lista-conceptos" maxlength="100" value="${esc(v.concepto)}" placeholder="Concepto" aria-label="Concepto" autocomplete="off"></td>
    <td class="num c-monto"><input data-f="monto" inputmode="decimal" value="${esc(v.monto)}" placeholder="$ 0,00" aria-label="Monto" autocomplete="off"></td>
    <td>${sel('medio', opcionesAgrupadas(listaMedioPara(t), v.medio, 'Elegí…', true), lblMedio)}</td>
    <td><input data-f="cuotas" maxlength="7" value="${esc(v.cuotas)}" placeholder="${cuotasOk ? 'ej. 6' : ''}" aria-label="Cuotas"${cuotasOk ? '' : ' disabled'}></td>
    <td><input data-f="notas" maxlength="200" value="${esc(v.notas)}" aria-label="Notas"></td>
    <td>${esc(config.nombre || '')}</td>
    <td class="acciones"><button type="button" class="primario chico" data-fila-ok>${ok}</button>${esNueva ? '<button type="button" class="secundario chico icono-fila" data-fila-limpiar aria-label="Limpiar todos los campos" title="Limpiar todos los campos de la fila">🧹</button>' : '<button type="button" class="secundario chico icono-fila" data-fila-cancel aria-label="Cancelar (Esc)" title="Cancelar (Esc)">✕</button>'}<button type="button" class="secundario chico icono-fila" data-fila-mas aria-label="Más opciones: formulario completo" title="Más opciones: pasa a formulario completo (moneda extranjera, intereses, vencimiento…)">⋯</button></td>`;
}

function leerFila(tr) {
  const g = (f) => { const el = tr.querySelector(`[data-f="${f}"]`); return el ? el.value : ''; };
  return { tipo: g('tipo') || 'gasto', sentido: g('sentido') || 'recibido', rubro: g('rubro'), fecha: g('fecha'), concepto: g('concepto'), monto: g('monto'),
    categoria: g('categoria'), medio: g('medio'), cuotas: g('cuotas'), notas: g('notas') };
}

/** Vuelve a dibujar las celdas de una fila (por ejemplo al cambiar el tipo), sin perder el cursor. */
function pintarFila(tr, v, esNueva) {
  const f = tr.contains(document.activeElement) ? document.activeElement.dataset.f : null;
  tr.innerHTML = celdasFila(v, esNueva);
  if (f) { const el = tr.querySelector(`[data-f="${f}"]`); if (el) el.focus(); }
}

/** Muestra (o esconde) la fila de carga de arriba; si ya está, solo la actualiza sin pisar lo que se esté escribiendo. */
function renderFilaNueva() {
  const tb = $('#fila-nueva');
  if (!tb) return;
  const aviso = $('#fila-aviso');
  if (!modoGrilla()) { tb.hidden = true; tb.innerHTML = ''; aviso.hidden = true; return; }
  const visible = app.sub === 'planilla' && !!app.estado && !enAnio();
  // Con el formulario abierto la fila no se usa (se pisarían): en su lugar va un aviso con el botón para cerrarlo.
  const panel = $('#form-mov').classList.contains('abierto');
  aviso.hidden = !(visible && panel);
  tb.hidden = !visible || panel;
  if (tb.hidden) return;
  const firma = cuentas().map((c) => c.codigo + '|' + c.nombre + '|' + c.activa).join(';');
  let tr = tb.querySelector('tr');
  if (!tr) {
    tr = document.createElement('tr');
    tr.className = 'fila-edit fila-nueva-tr';
    tb.appendChild(tr);
    pintarFila(tr, valoresNuevos('gasto'), true);
  } else if (tr.dataset.firma !== firma) pintarFila(tr, leerFila(tr), true);
  else if (tr.dataset.mes !== app.mes) tr.querySelector('[data-f="fecha"]').value = fechaPorDefecto();
  tr.dataset.firma = firma;
  tr.dataset.mes = app.mes;
  fijarFilaNueva(tb);
}

/** Mide los títulos para que la fila de carga quede fija justo debajo. (Sin scroll-padding: con eso, escribir en la fila fija hacía saltar la lista.) */
let midiendoFila = null;
function fijarFilaNueva(tb) {
  if (midiendoFila) return;
  const tabla = tb.closest('table');
  const medir = () => {
    const titulos = tabla.tHead.offsetHeight;
    if (titulos) tabla.style.setProperty('--alto-titulos', titulos + 'px');
  };
  midiendoFila = new ResizeObserver(medir);
  midiendoFila.observe(tabla.tHead);
  medir();
}

/** 🧹: deja la fila de carga como nueva (tipo Gasto, fecha del mes, nada elegido) para cargar otra cosa. */
function limpiarFilaNueva(tr) {
  pintarFila(tr, Object.assign(valoresNuevos('gasto'), { medio: '' }), true);
  const c = tr.querySelector('[data-f="concepto"]');
  if (c) c.focus();
}

function reiniciarFilaNueva(tr, v) {
  pintarFila(tr, Object.assign(valoresNuevos(v.tipo), { fecha: v.fecha, medio: v.medio, sentido: v.sentido }), true);
  const c = tr.querySelector('[data-f="concepto"]');
  if (c) c.focus();
}

function editarEnFila(a) {
  const m = C.leerLineas(a.tipo, a.lineas, esPrestamo);
  const conMoneda = a.lineas.some((l) => l.moneda && Number(l.montoOrig));
  if (conMoneda || m.impuestos) {
    toast(`Este movimiento tiene ${conMoneda ? 'moneda extranjera' : 'intereses o impuestos'}: se edita en el formulario.`);
    return editar(a.id, true);
  }
  app.filaEdit = a.id;
  renderPlanilla(filtrados());
  const tr = $$('#lista-mov tr.fila-edit').find((x) => x.dataset.id === a.id);
  if (!tr) return;
  tr.scrollIntoView({ block: 'nearest' });
  tr.querySelector('[data-f="monto"]').focus();
}

function cancelarFila(tr) {
  if (tr.dataset.id) { app.filaEdit = null; renderPlanilla(filtrados()); } else reiniciarFilaNueva(tr, leerFila(tr));
}

/** Pasa lo escrito en la fila a los campos del formulario (que sigue siendo el que arma y valida el asiento). */
function volcarFila(v) {
  app.tipo = v.tipo;
  $('#m-sentido').value = v.sentido || 'recibido';
  renderForm();
  $('#m-fecha').value = v.fecha;
  $('#m-concepto').value = v.concepto.trim();
  $('#m-monto').value = v.monto;
  $(CAMPO_CUENTA[v.tipo]).value = v.categoria;
  $('#m-medio').value = v.medio;
  $('#m-cuotas').value = v.cuotas;
  $('#m-notas').value = v.notas;
  renderForm();
}

/** Prepara el formulario con lo de la fila: el movimiento que se edita (si lo hay) y encima lo escrito en la fila. */
function formularioDesdeFila(tr) {
  const id = tr.dataset.id;
  const a = id ? asientoPorId(id) : null;
  if (a) cargarEnForm(a); else limpiarForm();
  volcarFila(leerFila(tr));
}

/** "Más…": abre el formulario completo con lo escrito en la fila. */
function masDesdeFila(tr, yaCargado) {
  const v = leerFila(tr);
  if (!yaCargado) formularioDesdeFila(tr);
  if (tr.dataset.id) { app.filaEdit = null; renderPlanilla(filtrados()); } else reiniciarFilaNueva(tr, v);
  abrirFormCelular();
  $('#form-mov').scrollIntoView({ block: 'nearest' });
  $('#m-concepto').focus();
}

async function confirmarFila(tr) {
  if (tr.classList.contains('guardando')) return;
  const v = leerFila(tr);
  if (tr.dataset.id && !asientoPorId(tr.dataset.id)) { cancelarFila(tr); return; }
  formularioDesdeFila(tr);
  const mf = monedaDelForm();
  if (mf) {
    toast(`Esa cuenta es en ${SIMBOLO[mf.moneda]}: completá el monto en ${SIMBOLO[mf.moneda]} en el formulario.`);
    return masDesdeFila(tr, true);
  }
  app.filaActiva = tr;
  const p = guardarMovimiento(false);
  // Si la validación falla, la respuesta es inmediata (false); si pasó, se está enviando y se puede seguir con la próxima fila.
  const r = await Promise.race([p, new Promise((ok) => setTimeout(() => ok('enviado'), 0))]);
  app.filaActiva = null;
  if (r === false) { limpiarForm(true); return; }
  // Preguntó algo antes de guardar (repetido, fecha futura, saldo negativo): si se cancela, la fila queda como estaba para corregirla.
  if (app.preguntando && !(await app.preguntando)) { limpiarForm(true); const c = tr.querySelector('[data-f="concepto"]'); if (c) c.focus(); return; }
  if (tr.dataset.id) {
    app.filaEdit = null;
    tr.classList.add('guardando');
    tr.querySelectorAll('input, select, button').forEach((el) => { el.disabled = true; });
  } else reiniciarFilaNueva(tr, v);
}

/** Al elegir un concepto ya usado en la fila de carga, completa tipo, categoría y medio de la última vez. */
function completarFila(tr) {
  if (tr.dataset.id) return;
  const v = leerFila(tr);
  const t = sinAcentos(v.concepto.trim());
  const c = t && ((app.estado && app.estado.conceptos) || []).find((x) => sinAcentos(x.concepto) === t);
  if (!c || !TIPOS_CARGA.includes(c.tipo)) return;
  const nv = Object.assign({}, v, { tipo: c.tipo, rubro: '' });
  const cat = c.tipo === 'gasto' ? c.debe[0] : c.tipo === 'ingreso' ? c.haber[0] : c.tipo === 'pago_tarjeta' ? c.debe.find((x) => C.tipoDe(x) === 'pasivo') : c.tipo === 'transferencia' ? c.debe[0] : '';
  const med = c.tipo === 'ingreso' || c.tipo === 'gasto' ? (c.tipo === 'gasto' ? c.haber[0] : c.debe[0]) : c.haber[0];
  const esta = (lista, cod) => cod && lista.some((x) => x.codigo === cod);
  if (c.tipo !== 'prestamo') {
    nv.categoria = esta(listaCuentaPara(nv), cat) ? cat : '';
    if (esta(listaMedioPara(c.tipo), med)) nv.medio = med;
  }
  pintarFila(tr, nv, true);
}

function conectarGrilla() {
  const tabla = $('.tabla-mov');
  tabla.addEventListener('change', (e) => {
    const tr = e.target.closest('tr.fila-edit');
    const f = e.target.dataset && e.target.dataset.f;
    if (!tr || !f) return;
    if (f === 'tipo') {
      const v = leerFila(tr);
      v.categoria = '';
      v.rubro = '';
      v.cuotas = '';
      if (!listaMedioPara(v.tipo).some((c) => c.codigo === v.medio)) v.medio = medioHabitual(v.tipo, listaMedioPara(v.tipo));
      pintarFila(tr, v, !tr.dataset.id);
    } else if (f === 'sentido') {
      const v = leerFila(tr);
      v.categoria = '';
      pintarFila(tr, v, !tr.dataset.id);
    } else if (f === 'rubro') {
      // Al elegir el rubro, la categoría muestra solo las suyas (y se vacía si era de otro rubro).
      const v = leerFila(tr);
      if (v.categoria && !enRubro(v.categoria, v.rubro)) v.categoria = '';
      pintarFila(tr, v, !tr.dataset.id);
    } else if (f === 'categoria') {
      // Al elegir una categoría, el rubro se completa solo.
      const r = tr.querySelector('[data-f="rubro"]');
      if (r && e.target.value) r.value = rubroCod(e.target.value);
    } else if (f === 'concepto') completarFila(tr);
  });
  tabla.addEventListener('keydown', (e) => {
    const tr = e.target.closest('tr.fila-edit');
    if (!tr) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (tr.dataset.id) cancelarFila(tr); else e.target.blur();
    } else if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
      e.preventDefault();
      // En el concepto, Enter pasa al monto (así no se corta al elegir una sugerencia); en el resto guarda la fila.
      if (e.target.dataset.f === 'concepto') { e.target.dispatchEvent(new Event('change', { bubbles: true })); const m = tr.querySelector('[data-f="monto"]'); if (m) m.focus(); } else confirmarFila(tr);
    }
  });
  tabla.addEventListener('click', (e) => {
    if (e.target.closest('[data-fila-cerrar-form]')) {
      if (app.editando) cancelarEdicion(); else cerrarFormCelular();
      const c = $('#fila-nueva [data-f="concepto"]');
      if (c) c.focus();
      return;
    }
    const tr = e.target.closest('tr.fila-edit');
    if (!tr) return;
    if (e.target.closest('[data-fila-ok]')) confirmarFila(tr);
    else if (e.target.closest('[data-fila-cancel]')) cancelarFila(tr);
    else if (e.target.closest('[data-fila-limpiar]')) limpiarFilaNueva(tr);
    else if (e.target.closest('[data-fila-mas]')) masDesdeFila(tr);
  });
  $$('#modo-carga [data-modo]').forEach((b) => b.addEventListener('click', () => {
    const grilla = b.dataset.modo === 'grilla';
    if (grilla === modoGrilla()) return;
    localStorage.setItem(LS_MODO, grilla ? 'grilla' : 'formulario');
    app.filaEdit = null;
    // Al pasar a la grilla, el formulario abierto se cierra (si no se estaba editando algo).
    if (grilla && $('#form-mov').classList.contains('abierto') && !app.editando) cerrarFormCelular();
    renderMovimientos();
    toast(grilla ? 'Cargás en la grilla: la primera fila de la planilla.' : 'Cargás con el formulario: tocá ＋ Nuevo movimiento.');
  }));
}

// ───────────────────────── Atajos ─────────────────────────

function renderAtajos() {
  const at = (app.estado && app.estado.atajos) || [];
  $('#atajos').innerHTML = at.map((a) => `<button type="button" data-atajo="${esc(a.id)}">${esc(a.nombre)}</button>`).join('');
}

function usarAtajo(id) {
  const a = ((app.estado && app.estado.atajos) || []).find((x) => x.id === id);
  if (!a) return;
  if (app.editando) cancelarEdicion();
  app.tipo = a.tipo || 'gasto';
  renderForm();
  if (a.categoria) {
    if (app.tipo === 'gasto' || app.tipo === 'ingreso') $('#m-categoria').value = a.categoria;
    else $('#m-destino').value = a.categoria;
  }
  if (a.medio) $('#m-medio').value = a.medio;
  $('#m-concepto').value = a.concepto || a.nombre;
  app.origen = 'atajo';
  renderForm();
  abrirFormCelular();
  $('#m-monto').focus();
}

async function guardarAtajo() {
  const m = datosForm();
  const concepto = $('#m-concepto').value.trim();
  if (!concepto && !m.categoria) { toast('Completá al menos el concepto o la categoría', true); return; }
  const datos = await dialogoAtajo({
    id: '', nombre: concepto, tipo: app.tipo,
    categoria: app.tipo === 'gasto' || app.tipo === 'ingreso' ? m.categoria : m.destino, medio: m.medio, concepto,
    orden: ((app.estado && app.estado.atajos) || []).length, monto: m.monto > 0 ? m.monto : '', dia: '',
  });
  if (!datos) return;
  datos.id = nuevoId();
  try {
    await api('atajoGuardar', datos);
    renderAtajos();
    renderRecurrentes();
    toast('Atajo guardado ✓');
  } catch (e) { toast(e.message, true); }
}

// ───────────────────────── Dictado por voz ─────────────────────────

let escucha = null;
let entendido = null;

function abrirVoz() {
  if (!Voz.disponible()) { toast('Este navegador no permite dictar. Probá con Chrome.', true); return; }
  entendido = null;
  $('#voz-texto').textContent = '';
  $('#voz-resultado').innerHTML = '';
  $('#voz-usar').disabled = true;
  $('#voz-estado').textContent = 'Tocá el micrófono y decí, por ejemplo: "panadería 2.100 pesos con Mercado Pago ayer".';
  $('#dlg-voz').showModal();
  escuchar();
}

async function escuchar() {
  if (escucha) { escucha.parar(); return; }
  const mic = $('#voz-mic');
  mic.classList.add('escuchando');
  $('#voz-estado').textContent = 'Escuchando… (tocá el micrófono para terminar)';
  try {
    escucha = Voz.escuchar((t) => { $('#voz-texto').textContent = t; });
    const texto = await escucha.promesa;
    if (!texto) { $('#voz-estado').textContent = 'No se escuchó nada. Tocá el micrófono para probar de nuevo.'; return; }
    interpretarVoz(texto);
  } catch (e) {
    $('#voz-estado').textContent = e.message;
  } finally {
    escucha = null;
    mic.classList.remove('escuchando');
  }
}

function interpretarVoz(texto) {
  const r = Voz.interpretar(texto, {
    medios: medios().concat(tarjetas()), categoriasGasto: categoriasGasto(), categoriasIngreso: categoriasIngreso(),
    conceptos: (app.estado && app.estado.conceptos) || [], quien: config.nombre || '', hoy: new Date(),
  });
  entendido = r;
  // Resalta en el texto lo que entendió.
  let html = esc(texto);
  r.resaltar.forEach((x) => {
    if (!x.texto) return;
    const re = new RegExp('(' + x.texto.split('').map((ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('') + ')', 'i');
    html = html.replace(re, `<mark class="r-${x.que}">$1</mark>`);
  });
  $('#voz-texto').innerHTML = html;
  const filas = [
    ['Tipo', TIPOS_MOV[r.tipo]], ['Monto', r.monto ? plata(r.monto) : '¿?'], ['Categoría', r.categoria ? nombreCuenta(r.categoria) : '¿?'],
    ['Medio', r.medio ? nombreCuenta(r.medio) : '¿?'], ['Fecha', r.fecha ? fechaCorta(r.fecha) : 'hoy'], ['Concepto', r.concepto],
  ];
  $('#voz-resultado').innerHTML = filas.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
  $('#voz-estado').textContent = 'Revisá lo que entendí. Lo que falte lo completás en el formulario.';
  $('#voz-usar').disabled = false;
}

// ───────────────────────── Tickets con QR ─────────────────────────

/** Lee el QR fiscal de un ticket y completa el formulario de gasto. Nunca guarda solo. */
async function cargarTicket() {
  const texto = await Ticket.escanear();
  if (!texto) return;
  const t = Ticket.leerQr(texto);
  if (!t) { toast('Ese QR no es el de un ticket o factura de ARCA. Probá con el QR fiscal (suele estar abajo del ticket).', true); return; }
  if (app.editando) cancelarEdicion();
  app.tipo = 'gasto';
  renderForm();
  const previo = comercioDe(t.cuit);
  $('#m-fecha').value = t.fecha;
  $('#m-monto').value = formato.format(t.importe);
  $('#m-concepto').value = previo.concepto || '';
  const poner = (id, v) => { if (v && [...$(id).options].some((o) => o.value === v)) $(id).value = v; };
  poner('#m-categoria', previo.categoria);
  poner('#m-medio', previo.medio);
  const moneda = t.moneda !== 'PES' ? ` · ${t.moneda} ${formato.format(t.importeOriginal)} a ${formato.format(t.cotizacion)}` : '';
  $('#m-notas').value = [t.comprobante, t.cuit ? `CUIT ${t.cuit}` : ''].filter(Boolean).join(' · ') + moneda;
  app.origen = 'ticket';
  app.ticketCuit = t.cuit || null;
  renderForm();
  actualizarPrevia();
  irA('movimientos');
  abrirFormCelular();
  if (t.notaCredito) toast('Es una nota de crédito (una devolución): revisá si conviene cargarla como Ingreso › Reintegros.', true);
  else if (mesCerrado(t.fecha.slice(0, 7))) toast(`El ticket es de ${nombreMes(t.fecha.slice(0, 7))}, que está cerrado: cambiá la fecha a un mes abierto.`, true);
  else toast(`El QR dice ${plata(t.importe)}: revisá que coincida con el total del ticket. ` + (previo.concepto ? 'Después tocá Agregar.' : 'Escribí el concepto, elegí categoría y medio, y tocá Agregar.'));
  (previo.concepto ? $('#btn-guardar') : $('#m-concepto')).focus();
}

function usarVoz() {
  const r = entendido;
  if (!r) return;
  $('#dlg-voz').close();
  if (app.editando) cancelarEdicion();
  app.tipo = r.tipo === 'pago_tarjeta' ? 'pago_tarjeta' : r.tipo;
  renderForm();
  $('#m-fecha').value = r.fecha || hoyIso();
  $('#m-concepto').value = r.concepto || '';
  $('#m-monto').value = r.monto ? formato.format(r.monto) : '';
  if (r.categoria && (app.tipo === 'gasto' || app.tipo === 'ingreso')) $('#m-categoria').value = r.categoria;
  if (r.medio) $('#m-medio').value = r.medio;
  app.origen = 'voz';
  renderForm();
  irA('movimientos');
  abrirFormCelular();
  $('#btn-guardar').focus();
}

// ───────────────────────── Descargas ─────────────────────────

const fechaLarga = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

// ─── Descargar asientos: uno o varios meses, como Planilla o Libro diario, en .xlsx o CSV ───

const MAX_MESES_DESCARGA = 36;

function abrirDescargar() {
  if (!app.estado) return;
  $('#dsc-desde').value = app.mes;
  $('#dsc-hasta').value = app.mes;
  const hayFiltros = chipsTexto().length > 0;
  $('#dsc-filtros').checked = hayFiltros;
  $('#dsc-filtros').closest('label').hidden = !hayFiltros;
  $('#dsc-nota').textContent = '';
  formaDescargar();
  $('#dlg-descargar').showModal();
}

function formaDescargar() {
  $('#dsc-filtros').closest('label').hidden = chipsTexto().length === 0;
}

/** Las líneas de asiento de cada mes del rango (el mes que se mira ya está en memoria; los otros se piden). */
async function lineasDeMeses(desde, hasta, avance, conFormales) {
  const lineas = [];
  let i = 0;
  for (let m = desde; m <= hasta; m = C.mesSiguiente(m)) {
    avance(m, ++i);
    const j = m === app.mes ? app.estado : await llamar('estado', { mes: m });
    lineas.push(...(j.asientos || []));
    if (conFormales) lineas.push(...(j.formales || []));
  }
  return lineas;
}

async function descargarAsientos(e) {
  e.preventDefault();
  const desde = $('#dsc-desde').value;
  const hasta = $('#dsc-hasta').value;
  if (!desde || !hasta) return;
  if (desde > hasta) { $('#dsc-nota').textContent = '"Desde" tiene que ser antes que "Hasta".'; return; }
  let n = 0;
  for (let m = desde; m <= hasta; m = C.mesSiguiente(m)) n++;
  if (n > MAX_MESES_DESCARGA) { $('#dsc-nota').textContent = `Como máximo ${MAX_MESES_DESCARGA} meses por descarga.`; return; }
  const que = $('input[name="dsc-que"]:checked').value;
  const formato = $('input[name="dsc-formato"]:checked').value;
  const conFiltros = $('#dsc-filtros').checked && !$('#dsc-filtros').closest('label').hidden;
  $('#dsc-ok').disabled = true;
  ocupado(1);
  try {
    const lineas = await lineasDeMeses(desde, hasta, (m, i) => { $('#dsc-nota').textContent = `Trayendo ${nombreMes(m)} (${i} de ${n})…`; }, que === 'diario' && !conFiltros);
    // Del más viejo al más nuevo, y dentro del día por número de asiento.
    const asientos = C.agrupar(lineas).sort(compararAsientos);
    let filas;
    let moneda;
    let anchos;
    if (que === 'planilla') {
      filas = [['Fecha', 'Rubro', 'Categoría', 'Concepto', 'Monto', 'Medio de pago', 'Cuotas', 'Notas', 'Quién', 'Tipo', 'N.º asiento']];
      asientos.map(describirAsiento).filter((d) => !conFiltros || pasaFiltros(d)).forEach((d) => {
        const a = d.a;
        const signo = d.signo === 'gasto' ? -1 : 1;
        filas.push([fechaLarga(a.fecha), d.rubro, d.categoria, a.concepto, signo * d.monto, d.medio, a.cuotas || '', a.notas || '', a.usuario || '', TIPOS_MOV[a.tipo] || a.tipo, nroAsiento(a)]);
      });
      moneda = [4];
      anchos = [12, 18, 24, 32, 16, 22, 8, 24, 12, 16, 10];
    } else {
      filas = [['N.º', 'Fecha', 'Concepto', 'Código', 'Cuenta', 'Debe', 'Haber', 'Tipo', 'Notas', 'Quién', 'Conciliado', 'N.º interno']];
      asientos.filter((a) => !conFiltros || pasaFiltros(describirAsiento(a))).forEach((a) => a.lineas.forEach((l) => {
        filas.push([nroAsiento(a), fechaLarga(a.fecha), a.concepto, l.cuenta, nombreMedio(l.cuenta, [l]), Number(l.debe) || '', Number(l.haber) || '', TIPOS_MOV[a.tipo] || a.tipo, a.notas || '', a.usuario || '', l.conciliado ? 'sí' : '', a.numero || '']);
      }));
      moneda = [5, 6];
      anchos = [8, 12, 32, 10, 28, 16, 16, 16, 24, 12, 10];
    }
    const nombre = `${que === 'planilla' ? 'movimientos' : 'diario'}-${desde}${hasta !== desde ? '-a-' + hasta : ''}`;
    if (formato === 'xlsx') {
      descargar(nombre + '.xlsx', Xlsx.crear(que === 'planilla' ? 'Movimientos' : 'Libro diario', filas, { anchos, moneda }));
    } else {
      descargar(nombre + '.csv', csv(filas));
    }
    $('#dlg-descargar').close();
    toast(`Descargado: ${filas.length - 1} ${que === 'planilla' ? 'movimientos' : 'líneas'} de ${desde === hasta ? nombreMes(desde) : nombreMes(desde) + ' a ' + nombreMes(hasta)}.`);
  } catch (err) {
    $('#dsc-nota').textContent = err.message;
  } finally {
    ocupado(-1);
    $('#dsc-ok').disabled = false;
  }
}

function exportarCsvFiltrado() {
  const filas = [['Fecha', 'Tipo', 'Rubro', 'Categoría', 'Concepto', 'Monto', 'Medio de pago', 'Cuotas', 'Notas', 'Quién', 'N.º asiento']];
  filtrados().forEach((d) => {
    const a = d.a;
    const signo = d.signo === 'gasto' ? -1 : 1;
    filas.push([a.fecha, TIPOS_MOV[a.tipo], d.rubro, d.categoria, a.concepto, signo * d.monto, d.medio, a.cuotas || '', a.notas || '', a.usuario || '', nroAsiento(a)]);
  });
  descargar(`movimientos-${app.mes}.csv`, csv(filas));
}

function exportarCsvDiario() {
  const filas = [['N.º', 'Fecha', 'Concepto', 'Cuenta', 'Nombre', 'Debe', 'Haber', 'Tipo', 'Notas', 'Quién', 'Conciliado']];
  C.agrupar(app.estado.asientos).reverse().forEach((a) => a.lineas.forEach((l) => {
    filas.push([nroAsiento(a), a.fecha, a.concepto, l.cuenta, nombreCuenta(l.cuenta), l.debe || 0, l.haber || 0, TIPOS_MOV[a.tipo], a.notas || '', a.usuario || '', l.conciliado || '']);
  }));
  descargar(`diario-${app.mes}.csv`, csv(filas));
}

// ───────────────────────── Balance ─────────────────────────

/**
 * Capital de préstamos devuelto por mes: no es gasto (baja la deuda), pero sale plata. Se muestra aparte, debajo
 * del resultado, para ver el pago completo de la cuota (los intereses ya están en gastos). Solo préstamos que debemos.
 */
function filasCapitalPrestamos(meses, cols, filaTotal) {
  const r = app.estado.resumen || {};
  const lista = prestamos().filter((c) => C.tipoDe(c.codigo) === 'pasivo')
    .map((c) => ({ c, vals: meses.map((m) => C.pesos(C.centavos(((r[c.codigo] || {})[m] || [0, 0])[0]))) }))
    .filter((x) => x.vals.some((v) => C.centavos(v)));
  if (!lista.length) return '';
  return `<tr class="seccion"><td colspan="${cols}"><span class="fija">Capital de préstamos pagado (no es gasto)</span></td></tr>`
    + lista.map((x) => filaTotal(esc(x.c.nombre), x.vals, '')).join('');
}

/**
 * Balance "por cuota": mueve el gasto de cada compra en cuotas con tarjeta desde el mes de la compra a los meses de
 * sus resúmenes (C.gastosPorCuota). Cambia solo lo que se muestra; los asientos quedan como están.
 */
function repartirCuotasBalance(b, meses) {
  const lineas = (app.estado.tarjetas || []).filter((l) => C.centavos(l.haber) && C.cantidadCuotas(l.cuotas) > 1);
  if (lineas.length && !lineas.some((l) => l.gastos)) return { sinDatos: true };
  const compras = lineas.filter((l) => l.gastos).map((l) => {
    const c = cuenta(l.cuenta);
    return { fecha: l.fecha, cuotas: l.cuotas, gastos: l.gastos, t: c ? datosTarjeta(c) : {} };
  });
  const d = C.gastosPorCuota(compras);
  const delta = meses.map(() => 0);
  let previo = 0; // lo que se movió desde o hacia meses anteriores a los que se ven (para el acumulado)
  Object.keys(d).forEach((cta) => {
    const fila = b.gastos.find((f) => cta === f.codigo || cta.startsWith(f.codigo + '.'));
    Object.keys(d[cta]).forEach((m) => {
      const i = meses.indexOf(m);
      if (i < 0) { if (m < meses[0]) previo += d[cta][m]; return; }
      delta[i] += d[cta][m];
      if (fila) fila.valores[i] = C.pesos(C.centavos(fila.valores[i]) + d[cta][m]);
    });
  });
  let acum = previo;
  meses.forEach((m, i) => {
    acum += delta[i];
    b.totalGastos[i] = C.pesos(C.centavos(b.totalGastos[i]) + delta[i]);
    b.saldoMensual[i] = C.pesos(C.centavos(b.saldoMensual[i]) - delta[i]);
    if (b.acumulado) b.acumulado[i] = C.pesos(C.centavos(b.acumulado[i]) - acum);
  });
  return { compras: compras.length };
}

/** Arriba del Balance: ingresos, gastos y resultado del mes que se mira, con la variación contra el mes anterior. */
/** Flecha dibujada de "subió" o "bajó" (2.61.0, pedido de la usuaria), del color del texto. El triángulo oculto lo leen los lectores de pantalla y el orden de las grillas. */
function flechaVar(sube) {
  return `<span class="fl-caja"><svg class="fl-var" viewBox="0 0 14 14" aria-hidden="true"><path d="${sube ? 'M7 12V2M3 6l4-4 4 4' : 'M7 2v10M3 8l4 4 4-4'}"/></svg><span class="oculto">${sube ? '▲' : '▼'}</span></span>`;
}

function renderResumenBalance(b, meses, real) {
  const i = meses.indexOf(app.mes);
  if (i < 0) { $('#bal-resumen').innerHTML = ''; return; }
  const variacion = (vals, buenoSiSube) => {
    if (i < 1) return '';
    const a = C.centavos(vals[i - 1]);
    const h = C.centavos(vals[i]);
    if (!a) return '';
    const pct = Math.round(((h - a) / Math.abs(a)) * 100);
    if (!pct) return '<small class="nota">igual que el mes anterior</small>';
    const bueno = buenoSiSube ? pct > 0 : pct < 0;
    return `<small class="${bueno ? 'positivo' : 'negativo'}">${flechaVar(pct > 0)} ${Math.abs(pct)} % contra ${nombreMes(meses[i - 1], true)}</small>`;
  };
  const res = b.saldoMensual[i];
  const tile = (titulo, v, extra, clase = '') => `<div class="bal-tile${clase}"><span class="t-cab">${iconoTile(titulo)}<span>${titulo}${/^(Ingresos|Gastos)$/.test(titulo) ? `<span class="bal-mes"> de ${nombreMes(app.mes, true)}</span>` : ''}</span></span><strong>${plata(v)}</strong>${extra}</div>`;
  $('#bal-resumen').innerHTML = tile('Ingresos', b.totalIngresos[i], variacion(b.totalIngresos, true))
    + tile('Gastos', b.totalGastos[i], variacion(b.totalGastos, false))
    + tile(C.centavos(res) >= 0 ? 'Ganancia del mes' : 'Pérdida del mes', res,
      real ? '' : `<small class="nota">acumulado ${plata(b.acumulado[i])}</small>`, C.centavos(res) >= 0 ? ' gana' : ' pierde');
}

function renderBalance() {
  const e = app.estado;
  const meses = C.mesesHasta(app.mes, app.balanceMeses);
  const b = C.balance(cuentas(), e.resumen, meses);
  const cuotasInfo = app.balanceCuotas ? repartirCuotasBalance(b, meses) : null;
  // "Pesos de hoy": cada mes llevado a pesos del mes que se mira, con el IPC (sin índice, queda en pesos de su mes).
  const idx = indicesInflacion();
  const base = mesBaseInflacion(idx);
  const real = !!app.balanceReal && !!base;
  $$('#balance-real button').forEach((x) => x.setAttribute('aria-pressed', String((x.dataset.real === '1') === real)));
  // El IPC del INDEC sale con unas semanas de atraso: si el mes que se mira todavía no tiene índice, se usa el último
  // publicado y se dice cuál es, para que no parezca un error.
  const atrasado = base && base !== app.mes;
  $('#btn-balance-real').textContent = base ? `Pesos de ${nombreMes(base, true)}${atrasado ? ' (último IPC)' : ''}` : 'Pesos de hoy';
  $('#btn-balance-real').title = !base ? 'Todavía no hay datos de inflación.'
    : atrasado ? `El INDEC publicó la inflación hasta ${nombreMes(base)}. ${nombreMes(app.mes)} todavía no tiene índice: podés cargarlo a mano en Ajustes › Inflación.`
      : `Lleva cada mes a pesos de ${nombreMes(base)} con la inflación del INDEC.`;
  $('#btn-balance-real').disabled = !base;
  $('#balance-ipc-nota').hidden = !atrasado;
  $('#balance-ipc-nota').textContent = atrasado
    ? `"Pesos de ${nombreMes(base, true)}": es el último mes con inflación publicada por el INDEC. Cuando salga la de ${nombreMes(app.mes, true)} (o si la cargás a mano en Ajustes › Inflación) va a decir ${nombreMes(app.mes, true)}.` : '';
  const sinIndice = new Set();
  if (real) {
    const conv = (vals) => vals.map((v, i) => { const x = C.enPesosDe(v, meses[i], base, idx); if (x === null) { sinIndice.add(meses[i]); return v; } return x; });
    b.ingresos.forEach((f) => { f.valores = conv(f.valores); });
    b.gastos.forEach((f) => { f.valores = conv(f.valores); });
    b.totalIngresos = conv(b.totalIngresos);
    b.totalGastos = conv(b.totalGastos);
    b.saldoMensual = conv(b.saldoMensual);
  }
  $('#balance-real-nota').hidden = !real;
  $('#balance-real-nota').textContent = real ? `Montos en pesos de ${nombreMes(base)} según el IPC del INDEC${sinIndice.size ? ` (${[...sinIndice].map((m) => nombreMes(m, true)).join(', ')} sin índice: quedan en pesos de su mes, en cursiva)` : ''}. El resultado acumulado no se muestra en este modo.` : '';
  $$('#balance-rango button').forEach((x) => x.setAttribute('aria-pressed', String(Number(x.dataset.meses) === app.balanceMeses)));
  $$('#balance-cuotas button').forEach((x) => x.setAttribute('aria-pressed', String((x.dataset.cuotas === '1') === app.balanceCuotas)));
  $('#balance-cuotas-nota').textContent = !app.balanceCuotas
    ? 'Las compras con tarjeta en cuotas cuentan completas el mes de la compra (como la contabilidad). Con "Por cuota" cada cuota cuenta el mes en que vence su resumen (cuando se paga).'
    : cuotasInfo && cuotasInfo.sinDatos
      ? 'Para ver las compras por cuota hay que actualizar el script de la planilla (versión 11). Mientras tanto se ven completas el mes de la compra.'
      : `Por cuota: cada cuota de las compras con tarjeta cuenta el mes en que vence su resumen, según el cierre y el vencimiento de la tarjeta${cuotasInfo && cuotasInfo.compras ? ` (${cuotasInfo.compras} ${cuotasInfo.compras === 1 ? 'compra' : 'compras'})` : ''}. Es solo una forma de mirar: lo cargado no cambia, y Movimientos y el Estado patrimonial siguen contando la compra completa el mes en que se hizo.`;
  const suma = (vals) => C.pesos(vals.reduce((s, v) => s + C.centavos(v), 0));
  const celda = (v, cod, mes, clase = '') => `<td class="num ${clase}${C.centavos(v) ? '' : ' cero'}${cod ? ' clic' : ''}${mes === app.mes ? ' mes-actual' : ''}${sinIndice.has(mes) ? ' sin-ipc' : ''}"${cod ? ` data-rubro="${cod}" data-mes="${mes || ''}"` : ''}>${plata(v).replace('$ ', '')}</td>`;
  const fila = (f) => `<tr><td class="clic" data-rubro="${f.codigo}" data-mes="">${esc(f.nombre)}</td>${f.valores.map((v, i) => celda(v, f.codigo, meses[i])).join('')}${celda(suma(f.valores), f.codigo, '')}</tr>`;
  const filaTotal = (titulo, vals, clase) => `<tr class="${clase}" data-fijo><td>${titulo}</td>${vals.map((v, i) => `<td class="num${meses[i] === app.mes ? ' mes-actual' : ''}${v < 0 ? ' negativo' : ''}">${plata(v).replace('$ ', '')}</td>`).join('')}<td class="num">${plata(suma(vals)).replace('$ ', '')}</td></tr>`;
  // Las diferencias de arqueo solo aparecen si se usaron en el período.
  const usada = (f) => !/\.9$/.test(f.codigo) || f.valores.some(Boolean);
  b.ingresos = b.ingresos.filter(usada);
  b.gastos = b.gastos.filter(usada);
  // Rubros sin movimientos en el período: se ocultan (con un botón para verlos) así la tabla muestra lo que importa.
  const conMov = (f) => f.valores.some((v) => C.centavos(v));
  const ocultos = b.ingresos.filter((f) => !conMov(f)).length + b.gastos.filter((f) => !conMov(f)).length;
  if (!app.balanceCeros) { b.ingresos = b.ingresos.filter(conMov); b.gastos = b.gastos.filter(conMov); }
  $('#btn-balance-ceros').hidden = !ocultos;
  $('#btn-balance-ceros').textContent = app.balanceCeros ? 'Ocultar los rubros sin movimientos'
    : `Mostrar ${ocultos} ${ocultos === 1 ? 'rubro' : 'rubros'} sin movimientos en estos meses`;
  renderResumenBalance(b, meses, real);
  const cols = meses.length + 2;
  $('#tabla-balance').innerHTML = `<thead><tr><th>Rubro</th>${meses.map((m) => `<th class="num${m === app.mes ? ' mes-actual' : ''}">${nombreMes(m, true)}</th>`).join('')}<th class="num">Total</th></tr></thead>
    <tbody>
      <tr class="seccion"><td colspan="${cols}"><span class="fija">Ingresos</span></td></tr>
      ${b.ingresos.map(fila).join('')}
      ${filaTotal('Total ingresos', b.totalIngresos, 'total')}
      <tr class="seccion"><td colspan="${cols}"><span class="fija">Gastos</span></td></tr>
      ${b.gastos.map(fila).join('')}
      ${filaTotal('Total gastos', b.totalGastos, 'total')}
      ${filaTotal('Resultado del mes (ganancia o pérdida)', b.saldoMensual, 'resultado')}
      ${real ? '' : filaTotal('Resultado acumulado', b.acumulado, '')}
      ${real ? '' : filasCapitalPrestamos(meses, cols, filaTotal)}
    </tbody>`;
  // Con la pantalla angosta la tabla no entra: se corre sola hasta el mes que se mira (queda a la derecha).
  const caja = $('#tabla-balance').parentElement;
  if (caja.scrollWidth > caja.clientWidth) {
    const th = $('#tabla-balance th.mes-actual');
    const fija = $('#tabla-balance th').offsetWidth;
    caja.scrollLeft = th ? Math.max(0, th.offsetLeft - fija - 40) : caja.scrollWidth;
  }
  renderSaldos();
  renderPatrimonio();
  renderPresupuesto();
  $('#btn-revaluar').hidden = !cuentasEnMoneda().length;
  $('#btn-amortizar').hidden = !bienesAmortizables().length; // amortizar es opcional (2.59.0): solo si algún bien tiene vida útil
  renderSumasSaldos();
  renderEstadoResultados();
  renderEvolucionPN();
  const cerrado = mesCerrado(app.mes);
  $('#btn-cerrar-mes').textContent = cerrado ? 'Reabrir mes' : 'Cerrar mes';
  // Cierre del ejercicio (2.16.0): se ofrece en diciembre, con el script v15.
  const anio = app.mes.slice(0, 4);
  const ej = app.mes.endsWith('-12') && (app.estado.version || 0) >= 15;
  $('#btn-ejercicio').hidden = !ej;
  if ($('#btn-carpeta')) $('#btn-carpeta').textContent = `📁 Carpeta del ejercicio ${anio}`;
  if (ej) $('#btn-ejercicio').textContent = (app.estado.ejercicios || {})[anio] ? `Reabrir el ejercicio ${anio}` : `Cerrar el ejercicio ${anio}`;
  // En el celular las opciones van plegadas y el botón dice lo elegido (2.73.1).
  $('#btn-bal-opciones .txt').textContent = 'Opciones: ' + $$('#bal-controles [aria-pressed="true"]').map((x) => x.textContent.trim().toLowerCase().replace(/\(.*\)/, '').trim()).join(' · ');
}

/** Cierra o reabre el ejercicio del año que se mira (con PIN). Los asientos los arma el script. */
async function cerrarOReabrirEjercicio() {
  const anio = app.mes.slice(0, 4);
  const cerrado = !!(app.estado.ejercicios || {})[anio];
  // Antes de pedir el PIN, el control previo (2.39.0): lo que falta para cerrar y los ajustes de cierre.
  if (!cerrado && !(await controlCierreEjercicio(anio))) return;
  const r = app.estado.resumen;
  let resC = 0;
  for (let m = anio + '-01'; m <= anio + '-12'; m = C.mesSiguiente(m)) resC += C.centavos(C.resultado(r, m));
  const res = C.pesos(resC);
  const pin = await pedirPin(cerrado ? `Reabrir el ejercicio ${anio}` : `Cerrar el ejercicio ${anio}`, cerrado
    ? `Se quitan la refundición y el asiento de cierre del 31/12/${anio} y la apertura del 1/1/${Number(anio) + 1}. Después podés reabrir los meses que haga falta. Queda registrado en el historial.`
    : `Se cargan tres asientos: al 31/12/${anio} la refundición de resultados (ingresos y gastos del año contra "Resultados no asignados", ${res >= 0 ? 'ganancia' : 'pérdida'} de ${plata(Math.abs(res))}) y el asiento de cierre (activo, pasivo y patrimonio a cero), y al 1/1/${Number(anio) + 1} el asiento de apertura, que es el N.º 1 del ejercicio nuevo. El Balance y los saldos de ${anio} se siguen viendo antes del cierre; desde enero las cuentas de resultado arrancan en cero y el resultado de ${anio} queda en Resultados no asignados.`);
  if (!pin) return;
  try {
    await api(cerrado ? 'ejercicioReabrir' : 'ejercicioCerrar', { anio, pin });
    toast(cerrado ? `Ejercicio ${anio} reabierto` : `Ejercicio ${anio} cerrado ✓`);
    await cargar();
  } catch (e) { toast(e.message, true); }
}

function renderSaldos() {
  const r = app.estado.resumen;
  let ceros = 0;
  // Disponible e inversiones: un saldo negativo es raro (falta cargar algo) y va en rojo. Deudas: se ven "a pagar".
  const grupo = (titulo, lista, signo = 1) => {
    if (!lista.length) return '';
    const total = C.pesos(lista.reduce((s, c) => s + C.centavos(C.saldoHasta(r, c.codigo, app.mes)), 0));
    const visibles = lista.filter((c) => app.saldosCeros || C.centavos(C.saldoHasta(r, c.codigo, app.mes)));
    ceros += lista.length - visibles.length;
    const fila = (c) => {
      const v = signo * C.saldoHasta(r, c.codigo, app.mes);
      return `<div class="fila-saldo sub"${abre('cuenta:' + c.codigo)}><span>${esc(c.nombre)}${saldoMonedaTexto(c)}</span><span class="num${v < 0 ? ' negativo' : C.centavos(v) ? '' : ' cero'}">${plata(v)}</span></div>`;
    };
    return `<div class="grupo-saldos"><span>${titulo}</span><span class="num">${plata(signo * total)}</span></div>`
      + (visibles.length ? visibles.map(fila).join('') : '<div class="fila-saldo sub"><span class="nota">Todas en $ 0,00</span></div>');
  };
  $('#saldos-cuentas').innerHTML = (grupo('Disponible', medios()) + grupo('Inversiones', inversiones()) + grupo(NOMBRE_BIENES, bienesConRegularizadoras()) + grupo('Créditos a cobrar', creditos()) + grupo('Deuda de tarjetas', tarjetas())
    + grupo('Préstamos', prestamos()) + grupo('Deudas a pagar', deudas())) || '<p class="nota">Todavía no hay medios de pago. Agregalos en Ajustes › Plan de cuentas.</p>';
  $('#saldos-fecha').textContent = 'a fin de ' + nombreMes(app.mes, true);
  $('#btn-saldos-ceros').hidden = !ceros && !app.saldosCeros;
  $('#btn-saldos-ceros').textContent = app.saldosCeros ? 'Ocultar las cuentas en $ 0,00' : `Ver ${ceros} ${ceros === 1 ? 'cuenta' : 'cuentas'} en $ 0,00`;
}

// ───────────────────────── Presupuesto ─────────────────────────

/** Barra de uso con texto: "72 % usado", "▲ se pasó $ X". En ingresos, cobrar de más no es malo. */
function usoPresupuesto(f, ingreso) {
  if (!f.presupuesto) return '<span class="nota">sin presupuesto</span>';
  const pct = Math.round(f.uso * 100);
  const pasado = !ingreso && f.diferencia < 0;
  const clase = pasado ? ' pasado' : !ingreso && pct >= 85 ? ' alto' : '';
  const texto = ingreso
    ? (f.diferencia > 0 ? `falta cobrar ${plata(f.diferencia)}` : `✓ cobrado (${pct} %)`)
    : pasado ? `${flechaVar(true)} se pasó ${plata(-f.diferencia)}` : `${pct} % usado · quedan ${plata(f.diferencia)}`;
  // En el celular las columnas de montos se ocultan: el real y el presupuesto van acá.
  return `<div class="pres-uso${clase}"><div class="riel"><i style="width:${Math.min(100, Math.max(2, pct))}%"></i></div><small>${texto}</small>`
    + `<small class="pres-montos">${plata(f.real)} de ${plata(f.presupuesto)}</small></div>`;
}

/** Balance › Presupuesto: presupuesto contra real del mes que se mira, por rubro y categoría. */
function renderPresupuesto() {
  const e = app.estado;
  $('#presupuesto-mes').textContent = nombreMes(app.mes);
  const cont = $('#presupuesto');
  $('#btn-presupuesto').hidden = !e.presupuesto;
  if (!e.presupuesto) {
    cont.innerHTML = '<p class="nota">Para cargar un presupuesto hay que actualizar el script de la planilla (versión 4).</p>';
    return;
  }
  const montos = C.presupuestoDelMes(e.presupuesto, app.mes);
  if (!Object.keys(montos).length) {
    cont.innerHTML = `<p class="nota">Todavía no hay presupuesto para ${nombreMes(app.mes)}. Tocá "Cargar presupuesto" para poner cuánto piensan gastar en cada rubro.</p>`;
    $('#btn-presupuesto').textContent = 'Cargar presupuesto';
    return;
  }
  $('#btn-presupuesto').textContent = 'Editar presupuesto';
  const tabla = (raiz, titulo) => {
    const p = C.presupuestoVsReal(cuentas(), e.resumen, montos, app.mes, raiz);
    if (!p.total.presupuesto) return '';
    const ingreso = raiz === '4';
    const fila = (f, clase) => `<tr class="pres-fila ${clase}"><td>${esc(f.nombre)}</td><td class="num">${f.presupuesto ? plata(f.presupuesto) : '–'}</td>
      <td class="num">${plata(f.real)}</td><td>${usoPresupuesto(f, ingreso)}</td></tr>`;
    return `<tr class="seccion"><td colspan="4">${titulo}</td></tr>`
      + p.filas.map((f) => fila(f, 'rubro') + (f.propio ? '' : f.hijas.map((h) => fila(h, 'cat')).join(''))).join('')
      + fila(Object.assign({ nombre: 'Total' }, p.total), 'total');
  };
  cont.innerHTML = `<div class="tabla-caja"><table class="tabla"><thead><tr><th>Rubro</th><th class="num">Presupuesto</th><th class="num">Real</th><th>Uso</th></tr></thead>
    <tbody>${tabla('5', 'Gastos')}${tabla('4', 'Ingresos')}</tbody></table></div>`;
}

/** Tile de Indicadores: cuánto del presupuesto de gastos se usó en el mes. */
function tilePresupuesto(tile) {
  const e = app.estado;
  if (!e.presupuesto) return '';
  const p = C.presupuestoVsReal(cuentas(), e.resumen, C.presupuestoDelMes(e.presupuesto, app.mes), app.mes, '5').total;
  if (!p.presupuesto) return tile('Presupuesto de gastos', '—', 'todavía no lo cargaron', 'presupuesto');
  const pct = Math.round(p.uso * 100);
  return tile('Presupuesto de gastos', `${pct} % usado`, p.diferencia < 0 ? `${flechaVar(true)} se pasaron ${plata(-p.diferencia)}` : `quedan ${plata(p.diferencia)} de ${plata(p.presupuesto)}`, 'presupuesto');
}

function abrirPresupuesto() {
  const e = app.estado;
  const mes = app.mes;
  const ant = C.mesAnterior(mes);
  const actual = C.presupuestoDelMes(e.presupuesto, mes);
  const anterior = C.presupuestoDelMes(e.presupuesto, ant);
  $('#pres-mes').textContent = nombreMes(mes);
  $('#pres-copiar-nota').textContent = Object.keys(anterior).length ? '' : `No hay presupuesto de ${nombreMes(ant)}.`;
  $('#pres-copiar').disabled = !Object.keys(anterior).length;
  const fila = (c, clase) => `<tr class="${clase}"><td>${esc(c.nombre)}</td>
    <td class="num">${anterior[c.codigo] ? plata(anterior[c.codigo]) : '–'}</td>
    <td class="num">${plata(C.saldoDelMes(e.resumen, c.codigo, ant))}</td>
    <td><input inputmode="decimal" data-pres="${c.codigo}" value="${actual[c.codigo] ? formato.format(actual[c.codigo]) : ''}" placeholder="$ 0,00" aria-label="Presupuesto de ${esc(c.nombre)}"></td></tr>`;
  const seccion = (raiz, titulo) => {
    const rs = rubros(raiz).filter((c) => c.codigo !== raiz + '.9' && activa(c));
    if (!rs.length) return '';
    return `<tr class="seccion"><td colspan="4">${titulo}</td></tr>`
      + rs.map((r) => fila(r, 'rubro') + hijos(r.codigo).filter(activa).map((c) => fila(c, 'cat')).join('')).join('');
  };
  $('#lista-presupuesto').innerHTML = seccion('5', 'Gastos') + seccion('4', 'Ingresos');
  $('#dlg-presupuesto').showModal();
}

function copiarPresupuestoAnterior() {
  const anterior = C.presupuestoDelMes(app.estado.presupuesto, C.mesAnterior(app.mes));
  $$('#lista-presupuesto [data-pres]').forEach((inp) => {
    const v = anterior[inp.dataset.pres];
    inp.value = v ? formato.format(v) : '';
  });
  toast('Copiado del mes anterior: revisalo y guardá');
}

async function guardarPresupuesto(e) {
  e.preventDefault();
  const montos = {};
  $$('#lista-presupuesto [data-pres]').forEach((inp) => { montos[inp.dataset.pres] = leerMonto(inp.value); });
  try {
    await api('presupuestoGuardar', { mes: app.mes, montos });
    $('#dlg-presupuesto').close();
    toast('Presupuesto guardado ✓');
    await cargar();
  } catch (err) { toast(err.message, true); }
}

/** En las cuentas en otra moneda: "US$ 1.000,00 · hoy ≈ $ 1.165.500,00 (MEP)". */
function saldoMonedaTexto(c) {
  if (!c.moneda) return '';
  const m = (app.estado.monedas || {})[c.codigo];
  const saldo = m ? m.saldo : 0;
  // Se valúa con la venta (decisión de la familia: oficial del Banco Nación, venta).
  const cot = cotizacionHoy(c.moneda, 'venta');
  const hoy = cot && saldo ? ` · hoy ≈ ${plata(C.aPesos(saldo, cot.valor))}` : '';
  return `<br><small class="nota">${SIMBOLO[c.moneda]} ${formato.format(saldo)}${hoy}</small>`;
}

function renderPatrimonio() {
  const p = C.patrimonio(app.estado.resumen, app.mes);
  $('#patrimonio-fecha').textContent = 'al ' + fechaLarga(ultimoDia(app.mes));
  const res = p.resultadoMes;
  // Corriente = se cobra, se usa o vence dentro de los 12 meses de la fecha del estado (2.76.0).
  const k = corrientes(app.mes);
  const filaPlazo = (texto, v) => (C.centavos(v) ? `<div class="fila-saldo sub"><span>${texto}</span><span class="num">${plata(v)}</span></div>` : '');
  const capital = C.pesos(C.centavos(k.activo.corriente) - C.centavos(k.pasivo.corriente));
  $('#patrimonio').innerHTML = `
    <div class="fila-saldo"><span>Activo (lo que tienen)</span><span class="num">${plata(p.activo)}</span></div>
    ${filaPlazo('Corriente', k.activo.corriente)}${filaPlazo('No corriente', k.activo.no)}
    <div class="fila-saldo"><span>Pasivo (lo que deben)</span><span class="num">${plata(p.pasivo)}</span></div>
    ${filaPlazo('Corriente', k.pasivo.corriente)}${filaPlazo('No corriente', k.pasivo.no)}
    <div class="fila-saldo fuerte"><span>Patrimonio neto</span><span class="num">${plata(p.neto)}</span></div>
    <div class="fila-saldo sub"><span>Saldos iniciales</span><span class="num">${plata(p.iniciales)}</span></div>
    ${C.centavos(p.noAsignados) ? `<div class="fila-saldo sub"><span>Resultados no asignados (ejercicios cerrados)</span><span class="num">${plata(p.noAsignados)}</span></div>` : ''}
    <div class="fila-saldo sub"><span>Resultados de meses anteriores</span><span class="num">${plata(p.anteriores)}</span></div>
    <div class="fila-saldo sub"><span>${res >= 0 ? 'Ganancia' : 'Pérdida'} del mes</span><span class="num ${res < 0 ? 'negativo' : ''}">${plata(res)}</span></div>
    <p class="nota">${p.cuadra ? '✓ Cuadra: activo − pasivo = saldos iniciales + resultados.' : '⚠ No cuadra: revisá el asiento de apertura.'}</p>
    <div class="fila-saldo fuerte"><span>Capital corriente</span><span class="num ${capital < 0 ? 'negativo' : ''}">${plata(capital)}</span></div>
    <p class="nota">${capital < 0 ? 'Lo que vence en los próximos 12 meses supera lo que hoy tienen para pagarlo, sin contar los ingresos que van a entrar.' : 'Es lo que les queda de lo disponible y a cobrar después de pagar lo que vence en los próximos 12 meses.'}${k.sinPlazo.length ? ` Sin cronograma, va todo como corriente: ${esc(k.sinPlazo.join(', '))}.` : ''}</p>`;
}

function irAMovimientosFiltrados(rubro, mes) {
  guardarPaso();
  app.volverA = { vista: app.vista, mes: app.mes, y: window.scrollY };
  app.filtros = { buscar: '', tipo: '', rubro, categoria: '', medio: '', quien: '' };
  app.sub = 'planilla';
  if (mes && mes !== app.mes) { app.mes = mes; desdeCache(mes); cargar(); }
  irA('movimientos');
}

async function cerrarOReabrirMes(mes = app.mes) {
  const cerrado = mesCerrado(mes);
  if (!cerrado && !(await controlCierreMes(mes))) return; // revaluación, amortización y lo demás se ven ahí (2.72.0)
  const pin = await pedirPin(cerrado ? `Reabrir ${nombreMes(mes)}` : `Cerrar ${nombreMes(mes)}`,
    cerrado ? 'Al reabrirlo se puede volver a editar. Queda registrado quién lo reabrió.'
      : 'Un mes cerrado no se puede editar ni borrar: para corregir algo se anula o se ajusta en un mes abierto.');
  if (!pin) return;
  try {
    await api(cerrado ? 'mesReabrir' : 'mesCerrar', { mes, pin });
    toast(cerrado ? 'Mes reabierto' : 'Mes cerrado 🔒');
    await cargar();
  } catch (e) { toast(e.message, true); }
}

// ───────────────────────── Revaluación (diferencia de cambio) ─────────────────────────

/** Cuentas en moneda extranjera con saldo o con movimientos. */
function cuentasEnMoneda() {
  const m = (app.estado && app.estado.monedas) || {};
  return cuentas().filter((c) => c.moneda && (m[c.codigo] || C.saldoHasta(app.estado.resumen, c.codigo, '9999-12')));
}

/** ¿Ya hay una revaluación cargada en el mes? (el script la carga como ajuste del sistema) */
function revaluadoEn(mes) {
  return (app.estado.asientos || []).some((l) => l.fecha.slice(0, 7) === mes && l.tipo === 'ajuste' && l.origen === 'sistema' && /^Diferencia de cambio/.test(l.concepto));
}

function abrirRevaluar() {
  const lista = cuentasEnMoneda();
  if (!lista.length) return;
  if (mesCerrado(app.mes)) { toast(`${nombreMes(app.mes)} está cerrado: revaluá en un mes abierto.`, true); return; }
  const hoy = hoyIso();
  $('#rev-fecha').value = hoy.slice(0, 7) === app.mes ? hoy : ultimoDia(app.mes);
  const monedas = [...new Set(lista.map((c) => c.moneda))];
  // Se valúa con la venta de la cotización elegida (oficial del Banco Nación por defecto).
  $('#rev-cotiz').innerHTML = monedas.map((m) => {
    const c = cotizacionHoy(m, 'venta');
    return `<label>Cotización ${SIMBOLO[m]} 1 =<input inputmode="decimal" data-rev-cotiz="${m}" value="${c ? formato.format(c.valor) : ''}" placeholder="$ 0,00"></label>`;
  }).join('');
  if (monedas.some((m) => !cotizacionHoy(m, 'venta'))) actualizarCotizaciones();
  previaRevaluar();
  $('#dlg-revaluar').showModal();
}

/** Vista previa: la cuenta definitiva la hace el script con todos los movimientos hasta la fecha. */
function previaRevaluar() {
  const cot = {};
  $$('[data-rev-cotiz]').forEach((i) => { cot[i.dataset.revCotiz] = leerMonto(i.value); });
  const mes = ($('#rev-fecha').value || app.mes).slice(0, 7);
  const lista = cuentasEnMoneda().map((c) => ({
    codigo: c.codigo, saldoMoneda: ((app.estado.monedas || {})[c.codigo] || {}).saldo || 0, libros: C.saldoHasta(app.estado.resumen, c.codigo, mes),
  }));
  const rv = C.lineasRevaluacion(lista, (m) => cot[m] || 0, monedaDe, 'ganancia', 'perdida');
  $('#lista-revaluar').innerHTML = rv.detalle.map((d) => {
    const c = cuenta(d.codigo);
    const signo = C.tipoDe(d.codigo) === 'activo' ? 1 : -1;
    return `<tr><td>${esc(c.nombre)}</td><td class="num">${SIMBOLO[c.moneda]} ${formato.format(d.saldoMoneda)}</td><td class="num">${plata(d.libros)}</td>
      <td class="num">${cot[c.moneda] ? plata(d.valor) : '–'}</td><td class="num ${d.diferencia * signo < 0 ? 'negativo' : ''}">${cot[c.moneda] ? plata(d.diferencia) : '–'}</td></tr>`;
  }).join('');
  const neto = rv.lineas.reduce((s, l) => s + (l.cuenta === 'ganancia' ? C.centavos(l.haber) : l.cuenta === 'perdida' ? -C.centavos(l.debe) : 0), 0);
  const faltan = Object.keys(cot).some((m) => !cot[m]);
  $('#rev-total').textContent = faltan ? 'Falta la cotización.' : !rv.lineas.length ? 'No hay diferencia: los saldos ya están al día.'
    : neto > 0 ? `Ganancia por diferencia de cambio: ${plata(C.pesos(neto))}` : `Pérdida por diferencia de cambio: ${plata(C.pesos(-neto))}`;
  $('#rev-ok').disabled = faltan || !rv.lineas.length;
}

async function confirmarRevaluar(e) {
  e.preventDefault();
  const cotizaciones = {};
  $$('[data-rev-cotiz]').forEach((i) => { cotizaciones[i.dataset.revCotiz] = leerMonto(i.value); });
  try {
    const j = await api('revaluar', { fecha: $('#rev-fecha').value, cotizaciones });
    $('#dlg-revaluar').close();
    toast(j.sinCambios ? 'No había diferencia de cambio para cargar' : `Ajuste cargado: ${j.neto >= 0 ? 'ganancia' : 'pérdida'} de ${plata(Math.abs(j.neto))} ✓`);
    await cargar();
  } catch (err) { toast(err.message, true); }
}

// ───────────────────────── Arqueo ─────────────────────────

function abrirArqueo() {
  const r = app.estado.resumen;
  const lista = medios().concat(tarjetas());
  if (!lista.length) { toast('Todavía no hay medios de pago', true); return; }
  $('#lista-arqueo').innerHTML = lista.map((c) => {
    const libros = C.saldoHasta(r, c.codigo, '9999-12');
    // Una cuenta en dólares o euros se cuenta en su moneda (2.72.0: antes el saldo real se tomaba como pesos).
    const calc = c.moneda ? Number(((app.estado.monedas || {})[c.codigo] || {}).saldo) || 0 : libros;
    return `<tr data-cuenta="${c.codigo}" data-calc="${calc}" data-libros="${libros}" data-moneda="${c.moneda || ''}"><td>${esc(c.nombre)}${c.uso === 'tarjeta' ? ' <span class="etiqueta">deuda</span>' : ''}</td>
      <td class="num arq-calc">${enSuMoneda(calc, c.moneda)}${c.moneda ? `<br><small class="nota">${plata(libros)}</small>` : ''}</td><td><input inputmode="decimal" class="arq-real" placeholder="${c.moneda ? SIMBOLO[c.moneda] : '$'} 0,00" aria-label="Saldo real de ${esc(c.nombre)}${c.moneda ? ', en ' + SIMBOLO[c.moneda] : ''}"></td>
      <td class="num arq-dif"></td><td class="arq-accion"></td></tr>`;
  }).join('');
  $('#dlg-arqueo').showModal();
}

const enSuMoneda = (v, moneda) => (moneda ? `${v < 0 ? '−' : ''}${SIMBOLO[moneda]} ${formato.format(Math.abs(v))}` : plata(v));

/**
 * Una cuenta de plata que da negativo no se ajusta: casi siempre le falta el saldo inicial (o una entrada), y el arqueo lo metería como un
 * ingreso que no existió (2.72.0). Se lleva a cargarlo. Si el saldo real también es negativo, es un descubierto y sí se puede ajustar.
 */
const faltaSaldoInicial = (tr, real) => C.tipoDe(tr.dataset.cuenta) === 'activo' && C.centavos(Number(tr.dataset.calc)) < 0 && real >= 0;

function actualizarArqueo(tr) {
  const v = tr.querySelector('.arq-real').value.trim();
  const real = leerMonto(v);
  const dif = v ? C.pesos(C.centavos(real) - C.centavos(Number(tr.dataset.calc))) : 0;
  tr.querySelector('.arq-dif').innerHTML = v ? (dif ? `<span class="${(C.tipoDe(tr.dataset.cuenta) === 'pasivo' ? dif > 0 : dif < 0) ? 'negativo' : 'm-ingreso'}">${enSuMoneda(dif, tr.dataset.moneda)}</span>` : '✓ coincide') : '';
  tr.querySelector('.arq-accion').innerHTML = !dif ? ''
    : faltaSaldoInicial(tr, real) ? '<button type="button" class="secundario arq-inicial" title="La cuenta da negativo: seguramente le falta el saldo inicial. Ajustarla lo cargaría como un ingreso que no existió.">Falta el saldo inicial ›</button>'
      : '<button type="button" class="secundario arq-ajustar">Ajustar</button>';
}

/** Lleva a cargar el saldo inicial que falta: en pesos, "Empezar a registrar desde un mes"; en otra moneda, el de esa cuenta. */
async function arqueoASaldoInicial(tr) {
  const cod = tr.dataset.cuenta;
  $('#dlg-arqueo').close();
  if (tr.dataset.moneda) { abrirSaldoInicial(cod); return; }
  const si = await pedir({
    titulo: 'Falta el saldo inicial',
    texto: `${nombreCuenta(cod)} da ${plata(Number(tr.dataset.calc))}, y una cuenta de plata no puede tener menos que cero. Lo más probable es que falte lo que había cuando empezaste a registrar. Si la ajustás por arqueo, esa plata queda como un ingreso de este mes que no existió. En la pantalla que sigue poné el saldo real al último día del mes anterior.`,
    boton: 'Cargar el saldo inicial',
  });
  if (si) abrirArranque();
}

async function ajustarArqueo(tr) {
  const cod = tr.dataset.cuenta;
  const moneda = tr.dataset.moneda;
  const calc = Number(tr.dataset.calc);
  const real = leerMonto(tr.querySelector('.arq-real').value);
  const pasivo = C.tipoDe(cod) === 'pasivo';
  if (faltaSaldoInicial(tr, real)) { arqueoASaldoInicial(tr); return; }
  if (moneda && pasivo) { toast('Una deuda en otra moneda no se ajusta por arqueo: revisala en el Mayor.', true); return; }
  let lineas;
  try {
    // En un pasivo (tarjeta) más deuda es faltante: se invierte el sentido.
    lineas = moneda ? C.lineasArqueoMoneda(cod, moneda, calc, Number(tr.dataset.libros), real, (cotizacionHoy(moneda, 'venta') || {}).valor)
      : pasivo ? C.lineasArqueo(cod, -calc, -real) : C.lineasArqueo(cod, calc, real);
  } catch (e) { toast(e.message, true); return; }
  if (!lineas.length) return;
  const fecha = hoyIso();
  if (mesCerrado(fecha.slice(0, 7))) { toast('El mes actual está cerrado: reabrilo para ajustar', true); return; }
  const dif = C.pesos(C.centavos(real) - C.centavos(calc));
  const enPesos = C.pesos(lineas.reduce((s, l) => s + C.centavos(l.debe), 0));
  const gasto = lineas.some((l) => l.cuenta === C.ARQUEO_FALTANTE);
  const ok = await pedir({ titulo: 'Ajustar por arqueo',
    texto: `${nombreCuenta(cod)}: diferencia de ${enSuMoneda(dif, moneda)}. Se carga hoy como ${gasto ? 'un gasto' : 'un ingreso'} de ${plata(enPesos)} en Diferencias de arqueo${moneda ? ` (a ${plata(lineas.find((l) => l.moneda).cotizacion)} por ${SIMBOLO[moneda]})` : ''}, y cambia el resultado de este mes. ¿Ya revisaste en el Mayor que no falte cargar algo?`,
    boton: 'Ajustar' });
  if (!ok) return;
  try {
    await api('asientoGuardar', { id: nuevoId(), fecha, concepto: 'Ajuste por arqueo · ' + nombreCuenta(cod), tipo: 'arqueo', lineas, origen: 'manual' });
    const libros = C.pesos(C.centavos(Number(tr.dataset.libros)) + (moneda ? (dif > 0 ? 1 : -1) * C.centavos(enPesos) : C.centavos(dif)));
    tr.dataset.calc = String(real);
    tr.dataset.libros = String(libros);
    tr.querySelector('.arq-calc').innerHTML = enSuMoneda(real, moneda) + (moneda ? `<br><small class="nota">${plata(libros)}</small>` : '');
    actualizarArqueo(tr);
    toast('Ajuste cargado ✓');
    render();
    refrescarPronto();
  } catch (e) { toast(e.message, true); }
}

// ───────────────────────── Indicadores ─────────────────────────

function renderIndicadores() {
  const r = app.estado.resumen;
  const mes = app.mes;
  const ing = C.saldoDelMes(r, '4', mes);
  const gas = C.saldoDelMes(r, '5', mes);
  const res = C.resultado(r, mes);
  const ahorro = ing ? Math.round((res / ing) * 100) : 0;
  const hero = $('#ind-hero');
  hero.classList.toggle('perdida', res < 0);
  hero.dataset.abrir = 'balance';
  hero.innerHTML = `<span class="etiqueta-hero">${res >= 0 ? 'Ganancia' : 'Pérdida'} de ${nombreMes(mes)}</span>
    <span class="valor-hero">${plata(res)}</span>
    <span class="detalle-hero">${ing ? (res >= 0 ? `Ahorraron el ${ahorro} % de los ingresos` : `Gastaron un ${-ahorro} % más de lo que ingresó`) : 'Todavía no hay ingresos cargados este mes'}</span>`;
  const anteriores = C.mesesHasta(C.mesAnterior(mes), 6);
  // Promedio solo de los meses que tienen gastos cargados.
  const conGasto = anteriores.map((m) => C.saldoDelMes(r, '5', m)).filter((v) => v > 0);
  const promGasto = conGasto.length ? C.pesos(conGasto.reduce((s, v) => s + C.centavos(v), 0) / conGasto.length) : 0;
  const gasAnt = C.saldoDelMes(r, '5', C.mesAnterior(mes));
  const varGasto = gasAnt ? Math.round(((gas - gasAnt) / gasAnt) * 100) : null;
  const disponible = C.pesos(medios().reduce((s, c) => s + C.centavos(C.saldoHasta(r, c.codigo, mes)), 0));
  const deuda = C.pesos(tarjetas().reduce((s, c) => s + C.centavos(C.saldoHasta(r, c.codigo, mes)), 0));
  // Cada cuadro es el resumen de algo que está más completo en otro lado: al tocarlo se va ahí (2.69.0).
  const tile = (etq, val, det, ir) => `<button type="button" class="tile"${abre(ir, true)}><div class="t-cab">${iconoTile(etq)}<div class="t-etq">${etq}</div></div><div class="t-val">${val}</div><div class="t-det">${det || ''}</div></button>`;
  $('#ind-tiles').innerHTML = tile('Ingresos del mes', plata(ing), '', 'ingresos')
    + tile('Gastos del mes', plata(gas), varGasto === null ? '' : !varGasto ? 'igual que el mes anterior' : `${flechaVar(varGasto > 0)} ${Math.abs(varGasto)} % contra el mes anterior`, 'rubros')
    + tile('Disponible', plata(disponible), 'efectivo, bancos y billeteras', 'disponible')
    + tile('Deuda en tarjetas', plata(deuda), proximoVencimientoTexto() || 'a pagar en los próximos resúmenes', 'tarjetas')
    + tileFlujo(tile)
    + tilePrestamos(tile, r, mes)
    + tilePresupuesto(tile)
    + tile('Gasto promedio', conGasto.length ? plata(promGasto) : '—', conGasto.length ? `meses anteriores (${conGasto.length} con datos)` : 'todavía no hay meses anteriores', 'grafico');
  renderGrafico();
  renderAnual();
  renderFijos();
  renderInversiones();
  renderPrestamos();
  renderInflacion();
  renderFlujo();
  renderSalud();
  renderRubros();
  renderAvisos();
}

/**
 * Indicadores › Gastos por rubro: cada rubro se abre y muestra sus categorías, de mayor a menor. Reemplaza también a "Dónde más gastan",
 * que era este mismo detalle cortado aparte (2.69.0, pedido de la usuaria).
 */
function renderRubros() {
  const r = app.estado.resumen;
  const mes = app.mes;
  const total = C.saldoDelMes(r, '5', mes);
  const conGasto = (lista) => lista.map((c) => ({ c, v: C.saldoDelMes(r, c.codigo, mes) })).filter((x) => C.centavos(x.v)).sort((x, y) => y.v - x.v);
  const lista = conGasto(rubros('5'));
  const max = lista.length ? Math.max(1, lista[0].v) : 1;
  const parte = (v) => (total ? `${Math.round((v / total) * 100)} %` : '');
  const abiertos = new Set($$('#ind-categorias details[open]').map((d) => d.dataset.rubro));
  $('#ind-cat-titulo').textContent = 'Gastos por rubro · ' + nombreMes(mes);
  $('#ind-categorias').innerHTML = lista.map((x) => {
    const cats = conGasto(hojas(x.c.codigo, true).filter((c) => c.codigo !== x.c.codigo));
    const cabeza = `<span class="rb-nombre">${esc(x.c.nombre)}</span><span class="rb-parte">${parte(x.v)}</span><span class="num">${plata(x.v)}</span><span class="riel"><i style="width:${Math.max(2, (x.v / max) * 100)}%"></i></span>`;
    if (!cats.length) return `<div class="rubro-fila rb-suelto"${abre('cuenta:' + x.c.codigo)}>${cabeza}</div>`;
    return `<details class="rubro-fila" data-rubro="${x.c.codigo}"${abiertos.has(x.c.codigo) ? ' open' : ''}><summary>${cabeza}</summary>
      <ol class="lista-simple">${cats.map((y) => `<li${abre('cuenta:' + y.c.codigo)}><span>${esc(y.c.nombre)}</span><span class="num">${plata(y.v)}</span></li>`).join('')}</ol></details>`;
  }).join('') || '<p class="nota">Sin gastos este mes.</p>';
  actualizarBotonRubros();
}
function actualizarBotonRubros() {
  const b = $('#btn-rubros-todo');
  const ds = $$('#ind-categorias details');
  const algo = ds.some((d) => d.open);
  b.hidden = !ds.length;
  b.setAttribute('aria-expanded', String(algo));
  b.querySelector('.txt').textContent = algo ? 'Contraer todo' : 'Expandir todo';
}
function alternarRubrosTodo() {
  const ds = $$('#ind-categorias details');
  const abrir = !ds.some((d) => d.open);
  ds.forEach((d) => { d.open = abrir; });
  actualizarBotonRubros();
}

function renderGrafico() {
  const r = app.estado.resumen;
  const meses = C.mesesHasta(app.mes, 12);
  const datos = meses.map((m) => ({ m, ing: C.saldoDelMes(r, '4', m), gas: C.saldoDelMes(r, '5', m) }));
  const max = Math.max(1, ...datos.map((d) => Math.max(d.ing, d.gas)));
  const W = 720;
  const H = 240;
  // El margen de la izquierda sigue al largo del número más grande, para que los millones no queden cortados (2.65.1).
  const izq = Math.max(56, plata(max).replace('$ ', '').length * 7 + 10);
  const abajo = 24;
  const alto = H - abajo - 10;
  const paso = (W - izq) / meses.length;
  const ancho = Math.min(14, paso / 3);
  const y = (v) => 10 + alto - (v / max) * alto;
  const marcas = [0, 0.5, 1].map((f) => max * f);
  const barra = (x, v, color) => {
    const h = Math.max(0, (v / max) * alto);
    if (!h) return '';
    const r4 = Math.min(4, h);
    const yy = 10 + alto - h;
    return `<path d="M${x},${10 + alto} V${yy + r4} Q${x},${yy} ${x + r4},${yy} H${x + ancho - r4} Q${x + ancho},${yy} ${x + ancho},${yy + r4} V${10 + alto} Z" fill="${color}"/>`;
  };
  $('#ind-grafico').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ingresos y gastos de los últimos 12 meses">
    ${marcas.map((v) => `<line class="grilla" x1="${izq}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text class="eje" x="${izq - 6}" y="${y(v) + 4}" text-anchor="end">${plata(v).replace('$ ', '')}</text>`).join('')}
    ${datos.map((d, i) => {
      const x0 = izq + i * paso + paso / 2 - ancho - 1;
      return `<g data-i="${i}" data-abrir="mes:${d.m}">${barra(x0, d.ing, '#257DE0')}${barra(x0 + ancho + 2, d.gas, '#F47230')}
        <rect x="${izq + i * paso}" y="0" width="${paso}" height="${H}" fill="transparent"/>
        <text class="eje" x="${izq + i * paso + paso / 2}" y="${H - 6}" text-anchor="middle">${nombreMes(d.m, true)}</text></g>`;
    }).join('')}
  </svg><div class="globo" hidden></div>`;
  const svg = $('#ind-grafico svg');
  const globo = $('#ind-grafico .globo');
  svg.addEventListener('pointermove', (ev) => {
    const g = ev.target.closest('g[data-i]');
    if (!g) { globo.hidden = true; return; }
    const d = datos[Number(g.dataset.i)];
    globo.innerHTML = `<b>${nombreMes(d.m)}</b><br>Ingresos ${plata(d.ing)}<br>Gastos ${plata(d.gas)}<br>Resultado ${plata(C.pesos(C.centavos(d.ing) - C.centavos(d.gas)), true)}`;
    const caja = $('#ind-grafico').getBoundingClientRect();
    globo.style.left = (ev.clientX - caja.left) + 'px';
    globo.style.top = (ev.clientY - caja.top) + 'px';
    globo.hidden = false;
  });
  svg.addEventListener('pointerleave', () => { globo.hidden = true; });
}

// ───────────────────────── Año anterior, fijos y variables ─────────────────────────

/** "▲ 25 %", "▼ 10 %", "= igual" o "nuevo" (si el año pasado no hubo nada). En gastos subir es malo; en ingresos, bueno. */
function textoVariacion(v, actual, esGasto) {
  if (v === null) return actual ? '<span class="var-nuevo">nuevo</span>' : '';
  const pct = Math.round(v * 100);
  if (!pct) return '<span class="var-igual">= igual</span>';
  const malo = esGasto ? pct > 0 : pct < 0;
  return `<span class="${malo ? 'var-malo' : 'var-bueno'}">${flechaVar(pct > 0)} ${Math.abs(pct)} %</span>`;
}

/** Indicadores › Contra el año anterior: el mes que se mira contra el mismo mes del año pasado. */
function renderAnual() {
  const c = C.comparacionAnual(cuentas(), app.estado.resumen, app.mes);
  $('#ind-anual-titulo').textContent = `${nombreMes(app.mes)} contra ${nombreMes(c.anterior)}`;
  const t = c.totales;
  if (!t.ingresos.anterior && !t.gastos.anterior) {
    $('#ind-anual').innerHTML = `<p class="nota">Todavía no hay movimientos de ${nombreMes(c.anterior)} para comparar. Cuando pase un año de carga, acá vas a ver cuánto subió o bajó cada rubro.</p>`;
    return;
  }
  const idx = indicesInflacion();
  const conReal = C.inflacionEntre(idx, c.anterior, app.mes) !== null;
  const fila = (f, esGasto, clase = '') => `<tr class="${clase}"${clase || !f.codigo ? '' : abre('cuenta:' + f.codigo)}><td>${esc(f.nombre)}</td><td class="num">${plata(f.anterior)}</td><td class="num">${plata(f.actual)}</td><td class="num">${textoVariacion(f.variacion, f.actual, esGasto)}</td>${conReal ? `<td class="num">${textoVariacion(C.variacionReal(f.actual, app.mes, f.anterior, c.anterior, idx), f.actual, esGasto)}</td>` : ''}</tr>`;
  // El resultado puede ser negativo (pérdida): la variación se mide sobre el valor absoluto, así "más pérdida" baja.
  const filaResultado = () => {
    const x = t.resultado;
    const b = C.centavos(x.anterior);
    const vn = b ? (C.centavos(x.actual) - b) / Math.abs(b) : null;
    const bReal = conReal ? C.centavos(C.enPesosDe(x.anterior, c.anterior, app.mes, idx)) : 0;
    const vr = conReal && bReal ? (C.centavos(x.actual) - bReal) / Math.abs(bReal) : null;
    return `<tr class="total"><td>Resultado del mes</td><td class="num">${plata(x.anterior)}</td><td class="num">${plata(x.actual)}</td>
      <td class="num">${textoVariacion(vn, x.actual, false)}</td>${conReal ? `<td class="num">${textoVariacion(vr, x.actual, false)}</td>` : ''}</tr>`;
  };
  const inf = conReal ? ` <span class="nota">(inflación del período: ${pct(C.inflacionEntre(idx, c.anterior, app.mes))})</span>` : '';
  $('#ind-anual').innerHTML = `<div class="tabla-caja"><table class="tabla tabla-anual"><thead><tr><th>Rubro</th><th class="num">${nombreMes(c.anterior, true)}</th><th class="num">${nombreMes(app.mes, true)}</th><th class="num">Variación</th>${conReal ? '<th class="num">Real</th>' : ''}</tr></thead><tbody>
    ${c.gastos.map((f) => fila(f, true)).join('')}${fila(t.gastos, true, 'total')}
    ${c.ingresos.map((f) => fila(f, false)).join('')}${fila(t.ingresos, false, 'total')}
    ${filaResultado()}</tbody></table></div>${inf}`;
}

/** Indicadores › Gastos fijos y variables del mes. */
/** Botón "Expandir todo / Contraer todo" de Gastos fijos y variables (2.56.1, pedido de la usuaria), como el del Mayor. */
function actualizarBotonFijos() {
  const b = $('#btn-fijos-todo');
  const grupos = $$('#ind-fijos .fijos-grupo');
  const algo = grupos.some((d) => d.open);
  b.hidden = !grupos.length;
  b.setAttribute('aria-expanded', String(algo));
  b.querySelector('.txt').textContent = algo ? 'Contraer todo' : 'Expandir todo';
}
function alternarFijosTodo() {
  const grupos = $$('#ind-fijos .fijos-grupo');
  const abrir = !grupos.some((d) => d.open);
  grupos.forEach((d) => { d.open = abrir; });
  actualizarBotonFijos();
}

function renderFijos() {
  dibujarFijos();
  actualizarBotonFijos();
  acomodarFijos();
}

/**
 * Arriba de Indicadores hay una sola grilla de columnas iguales (8, 4 o 2 según el ancho), así la línea del medio coincide con la de las
 * tarjetas de abajo (2.68.1, pedido de la usuaria). La ganancia ocupa dos columnas y Gastos fijos y variables, la mitad derecha de la
 * última fila de cuadros; si esa mitad ya tiene cuadros, va en una fila entera.
 */
let midiendoCuadros = null;
function acomodarFijos() {
  const caja = $('.ind-arriba');
  const cuadros = [...$('#ind-tiles').children];
  const n = cuadros.length;
  cuadros.concat($('#ind-fijos-sec')).forEach((x) => { x.style.gridColumn = ''; }); // antes de contar: una posición vieja agrega columnas
  const cols = getComputedStyle(caja).gridTemplateColumns.split(' ').length;
  const hero = $('#ind-hero');
  let sueltos; // cuadros en la mitad izquierda de la última fila
  let libre = false; // ¿queda libre la mitad derecha?
  hero.style.gridRow = '';
  if (cols === 8) {
    sueltos = n % 6;
    libre = sueltos === 1 || sueltos === 2;
    hero.style.gridRow = `1 / span ${Math.ceil(n / 6) + (libre ? 0 : 1)}`;
  } else if (cols === 4) {
    sueltos = (n - 2) % 4;
    libre = sueltos === 1 || sueltos === 2;
  } else sueltos = n % 2;
  $('#ind-fijos-sec').style.gridColumn = libre ? `${cols / 2 + 1} / -1` : cols === 8 ? '3 / -1' : '1 / -1';
  if (sueltos === 1 && (libre || cols === 2)) cuadros[n - 1].style.gridColumn = 'span 2'; // que no quede un hueco
  if (!midiendoCuadros) { midiendoCuadros = new ResizeObserver(() => { if (app.vista === 'indicadores') acomodarFijos(); }); midiendoCuadros.observe(caja); }
}

function dibujarFijos() {
  const f = C.fijosVariables(cuentas(), app.estado.resumen, app.mes);
  const hayMarcas = cuentas().some((c) => c.fijo === 'si');
  if (!hayMarcas) {
    $('#ind-fijos').innerHTML = '<p class="nota">Todavía no hay gastos marcados como fijos. En Ajustes, tocá el nombre de una categoría o rubro (alquiler, expensas, servicios…) y marcá "Gasto fijo".</p>';
    return;
  }
  if (!f.total) { $('#ind-fijos').innerHTML = '<p class="nota">Sin gastos este mes.</p>'; return; }
  const pf = Math.round((f.fijos / f.total) * 100);
  // La barra y sus referencias quedan fijas; se desplaza solo el detalle (2.56.2, pedido de la usuaria).
  const desplazado = ($('#ind-fijos .fijos-detalle') || {}).scrollTop || 0;
  // Un desplegable por grupo (2.56.0, pedido de la usuaria: solo se veían los fijos); arrancan contraídos y al redibujar quedan como estaban.
  const grupo = (clave, titulo, lista) => {
    if (!lista.length) return '';
    const antes = $(`#ind-fijos details[data-grupo="${clave}"]`);
    const rubro = (cod) => { const r = cod.split('.').slice(0, 2).join('.'); return r === cod ? '' : ` <small class="nota">${esc(nombreCuenta(r))}</small>`; };
    return `<details class="fijos-grupo" data-grupo="${clave}"${antes && antes.open ? ' open' : ''}><summary>${titulo} · ${lista.length} ${lista.length === 1 ? 'categoría' : 'categorías'}</summary>
      <ol class="lista-simple">${lista.map((d) => `<li${abre('cuenta:' + d.codigo)}><span>${esc(d.nombre)}${rubro(d.codigo)}</span><span class="num">${plata(d.monto)}</span></li>`).join('')}</ol></details>`;
  };
  $('#ind-fijos').innerHTML = `<div class="fijos-barra" role="img" aria-label="Fijos ${pf} %, variables ${100 - pf} %"><i class="fijos-f" style="width:${pf}%"></i><i class="fijos-v" style="width:${100 - pf}%"></i></div>
    <div class="fijos-leyenda"><span><i class="punto fijos-f"></i>Fijos <b>${plata(f.fijos)}</b> (${pf} %)</span><span><i class="punto fijos-v"></i>Variables <b>${plata(f.variables)}</b> (${100 - pf} %)</span></div>
    <div class="fijos-detalle">${grupo('fijos', 'Fijos', f.detalle) || '<p class="nota">Este mes no hubo gastos fijos.</p>'}
    ${grupo('variables', 'Variables', f.detalleVariables)}</div>`;
  $('#ind-fijos .fijos-detalle').scrollTop = desplazado;
}

// ───────────────────────── Inflación ─────────────────────────

/** "2,5 %" con signo cuando hace falta. */
const pct = (x) => (x === null || x === undefined ? '—' : `${x < 0 ? '−' : ''}${(Math.round(Math.abs(x) * 1000) / 10).toString().replace('.', ',')} %`);

/** Índices del IPC (oficiales del script más los cargados a mano para los meses que faltan). */
function indicesInflacion() {
  const e = app.estado || {};
  return C.indicesIPC((e.ipc && e.ipc.serie) || {}, (e.config && e.config.ipcManual) || {});
}

/** Mes base para "pesos de hoy": el que se mira o, si todavía no tiene índice, el último que tenga. */
function mesBaseInflacion(idx) {
  if (idx[app.mes]) return app.mes;
  const ms = Object.keys(idx).filter((m) => m <= app.mes).sort();
  return ms[ms.length - 1] || '';
}

/** Pide el IPC al script una vez por día. */
async function actualizarInflacion(forzar) {
  const e = app.estado;
  if (!e || e.version < 8) return;
  if (!forzar && (app.ipcPedido || (e.ipc && e.ipc.actualizado && e.ipc.actualizado.slice(0, 10) === hoyIso()))) return;
  app.ipcPedido = true;
  try {
    const j = await api('inflacion', {});
    e.ipc = j.ipc;
    if (j.ipc && j.ipc.error) toast(j.ipc.error, true);
    if (forzar) toast('IPC actualizado ✓');
    render();
  } catch (err) { if (forzar) toast(err.message, true); }
}

/** Indicadores › Inflación: último dato, interanual y gastos/ingresos contra el mes anterior en términos reales. */
function renderInflacion() {
  const e = app.estado;
  const cont = $('#ind-inflacion');
  if (e.version < 8) { cont.innerHTML = '<p class="nota">Para ver la inflación hay que actualizar el script de la planilla (versión 8).</p>'; return; }
  actualizarInflacion();
  const idx = indicesInflacion();
  const oficial = (e.ipc && e.ipc.serie) || {};
  const ultimos = Object.keys(oficial).sort();
  if (!ultimos.length) { cont.innerHTML = '<p class="nota">Todavía no se trajo el IPC. Se pide solo; si no llega, probá en Ajustes › Inflación › "Actualizar IPC".</p>'; return; }
  const u = ultimos[ultimos.length - 1];
  const anio = C.mesesHasta(u, 13)[0];
  const r = e.resumen;
  const ant = C.mesAnterior(app.mes);
  const dato = (etq, val, det) => `<div class="infl-dato"><div class="t-etq">${etq}</div><div class="t-val">${val}</div><div class="t-det">${det || ''}</div></div>`;
  const real = (codigo, esGasto, nombre) => {
    const a = C.saldoDelMes(r, codigo, app.mes);
    const b = C.saldoDelMes(r, codigo, ant);
    const vr = C.variacionReal(a, app.mes, b, ant, idx);
    if (!b) return dato(`${nombre} contra ${nombreMes(ant, true)}`, '—', 'sin datos del mes anterior');
    return dato(`${nombre} contra ${nombreMes(ant, true)}`, vr === null ? pct(C.variacion(a, b)) : textoVariacion(vr, a, esGasto),
      vr === null ? 'nominal (falta el IPC de estos meses)' : `real · nominal ${pct(C.variacion(a, b))}`);
  };
  cont.innerHTML = `<div class="infl-grilla">
    ${dato(`Inflación de ${nombreMes(u)}`, pct(C.inflacionMensual(idx, u)), 'IPC INDEC, último dato publicado')}
    ${dato('Últimos 12 meses', pct(C.inflacionEntre(idx, anio, u)), `de ${nombreMes(anio, true)} a ${nombreMes(u, true)}`)}
    ${real('5', true, 'Gastos')}
    ${real('4', false, 'Ingresos')}
  </div>${e.ipc.error ? `<p class="nota">${esc(e.ipc.error)}</p>` : ''}`;
}

/** Ajustes › Inflación: estado del IPC y carga a mano de los meses que el INDEC todavía no publicó. */
function renderIpcAjustes() {
  const e = app.estado;
  const sec = $('#aj-inflacion');
  sec.hidden = !e || e.version < 8;
  if (sec.hidden) return;
  const oficial = (e.ipc && e.ipc.serie) || {};
  const ms = Object.keys(oficial).sort();
  const u = ms[ms.length - 1];
  $('#ipc-estado').innerHTML = u
    ? `Último dato oficial: <b>${nombreMes(u)}</b> (${pct(C.inflacionMensual(oficial, u))}) · ${esc(e.ipc.fuente || '')}${e.ipc.error ? ` · ${esc(e.ipc.error)}` : ''}`
    : 'Todavía no se trajo el IPC. Tocá "Actualizar IPC".';
  const manual = (e.config && e.config.ipcManual) || {};
  const faltan = [];
  if (u) for (let m = C.mesSiguiente(u); m <= hoyIso().slice(0, 7); m = C.mesSiguiente(m)) faltan.push(m);
  $('#ipc-manual').innerHTML = faltan.length
    ? '<p class="nota">Meses sin dato oficial todavía: podés cargar una estimación (% mensual). Cuando el INDEC lo publique, se usa el oficial.</p>'
      + faltan.map((m) => `<label>${nombreMes(m)}<input inputmode="decimal" data-ipc="${m}" value="${manual[m] !== undefined ? String(manual[m]).replace('.', ',') : ''}" placeholder="% mensual"></label>`).join('')
    : '<p class="nota">Están todos los meses al día.</p>';
  $('#btn-ipc-guardar').hidden = !faltan.length;
}

async function guardarIpcManual() {
  const ipcManual = {};
  $$('[data-ipc]').forEach((i) => { const v = i.value.trim().replace(',', '.'); if (v !== '' && isFinite(Number(v))) ipcManual[i.dataset.ipc] = Number(v); });
  try {
    const j = await api('configGuardar', { ipcManual });
    app.estado.config = j.config;
    toast('Inflación guardada ✓');
    render();
  } catch (err) { toast(err.message, true); }
}

// ───────────────────────── Inversiones ─────────────────────────

const NOMBRE_INV_GANANCIA = 'Resultados de inversiones (ganancia)';
const NOMBRE_INV_PERDIDA = 'Resultados de inversiones (pérdida)';

/** Indicadores › Inversiones: aportado, valor actual y rendimiento de cada una. */
function renderInversiones() {
  const lista = inversiones();
  $('#ind-inversiones-sec').hidden = !lista.length;
  if (!lista.length) return;
  const e = app.estado;
  if (!e.inversiones) {
    $('#ind-inversiones').innerHTML = '<p class="nota">Para ver el rendimiento hay que actualizar el script de la planilla (versión 7).</p>';
    return;
  }
  let tA = 0;
  let tV = 0;
  const filas = lista.map((c) => {
    const saldo = C.saldoHasta(e.resumen, c.codigo, '9999-12');
    const x = e.inversiones[c.codigo] || { aportes: 0, retiros: 0 };
    const r = C.rendimientoInversion({ saldo, aportes: x.aportes, retiros: x.retiros });
    tA += C.centavos(r.aportado);
    tV += C.centavos(saldo);
    const pct = r.porcentaje === null ? '' : ` (${r.porcentaje >= 0 ? '+' : '−'}${Math.abs(Math.round(r.porcentaje * 1000) / 10).toString().replace('.', ',')} %)`;
    return `<tr><td>${esc(c.nombre)}${saldoMonedaTexto(c)}</td><td class="num">${plata(r.aportado)}</td><td class="num">${plata(saldo)}</td>
      <td class="num ${r.resultado < 0 ? 'var-malo' : r.resultado > 0 ? 'var-bueno' : ''}">${r.resultado > 0 ? '+' : ''}${plata(r.resultado)}${pct}</td>
      <td><button type="button" class="secundario" data-valuar="${c.codigo}">Actualizar valor</button></td></tr>`;
  }).join('');
  const tr = C.rendimientoInversion({ saldo: C.pesos(tV), aportes: C.pesos(tA), retiros: 0 });
  $('#ind-inversiones').innerHTML = `<div class="tabla-caja"><table class="tabla"><thead><tr><th>Inversión</th><th class="num">Aportado</th><th class="num">Valor</th><th class="num">Rendimiento</th><th><span class="oculto">Acción</span></th></tr></thead>
    <tbody>${filas}<tr class="total"><td><b>Total</b></td><td class="num"><b>${plata(tr.aportado)}</b></td><td class="num"><b>${plata(C.pesos(tV))}</b></td>
    <td class="num"><b>${tr.resultado > 0 ? '+' : ''}${plata(tr.resultado)}</b></td><td></td></tr></tbody></table></div>`;
}

/** Cuenta de resultado para las inversiones ('4' ganancia, '5' pérdida); la crea si no existe. */
async function cuentaResultadoInversion(raiz) {
  const nombre = raiz === '4' ? NOMBRE_INV_GANANCIA : NOMBRE_INV_PERDIDA;
  const ya = cuentas().find((c) => c.padre === raiz && c.nombre === nombre);
  if (ya) return ya.codigo;
  const j = await api('cuentaGuardar', { padre: raiz, nombre });
  return j.codigo;
}

/** Carga el valor actual de una inversión (fondos, acciones) y ajusta la diferencia contra resultados. */
async function valuarInversion(codigo) {
  const c = cuenta(codigo);
  if (!c) return;
  const libros = C.saldoHasta(app.estado.resumen, codigo, '9999-12');
  const fecha = hoyIso().slice(0, 7) === app.mes ? hoyIso() : ultimoDia(app.mes);
  if (mesCerrado(fecha.slice(0, 7))) { toast(`${nombreMes(fecha.slice(0, 7))} está cerrado: actualizá el valor en un mes abierto.`, true); return; }
  const texto = await pedir({ titulo: `Valor de ${c.nombre}`, campo: 'texto', etiqueta: `¿Cuánto vale hoy, en pesos? (en libros: ${plata(libros)})`,
    valor: formato.format(libros), boton: 'Actualizar',
    texto: 'Se carga un ajuste por la diferencia: si vale más es ganancia del mes y si vale menos, pérdida (en "Resultados de inversiones"). Para lo que pusiste o sacaste usá Transferencia; para intereses cobrados, Ingreso a la inversión.' });
  if (!texto) return;
  const valor = leerMonto(texto);
  if (!(valor >= 0)) { toast('Monto inválido', true); return; }
  try {
    const dif = C.pesos(C.centavos(valor) - C.centavos(libros));
    if (!dif) { toast('El valor es el mismo que en libros: no hay nada para ajustar'); return; }
    const gan = dif > 0 ? await cuentaResultadoInversion('4') : '';
    const per = dif < 0 ? await cuentaResultadoInversion('5') : '';
    if (!cuenta(gan || per)) await cargar();
    const lineas = C.lineasValuacion(codigo, libros, valor, gan, per);
    await api('asientoGuardar', { id: nuevoId(), fecha, concepto: `Valuación de ${c.nombre}`, tipo: 'ajuste', origen: 'sistema',
      notas: `Valor ${plata(valor)} (antes ${plata(libros)})`, lineas });
    toast(`Valor actualizado: ${dif > 0 ? 'ganancia' : 'pérdida'} de ${plata(Math.abs(dif))} ✓`);
    await cargar();
  } catch (err) { toast(err.message, true); }
}

// ───────────────────────── Tarjetas a pagar ─────────────────────────

/** Resúmenes de una tarjeta (cuotas, cierre y vencimiento) con lo que manda el script v4. */
function resumenesDe(c) {
  const e = app.estado;
  let lineas = (e.tarjetas || []).filter((l) => l.cuenta === c.codigo);
  let desde = e.desdeTarjetas || '';
  // Si la deuda inicial se cargó por resumen (2.23.0), lo de antes ya está adentro: se mira desde esa fecha.
  const arranque = lineas.filter((l) => l.tipo === 'apertura' && C.resumenFijo(l.cuotas)).map((l) => l.fecha).sort()[0];
  if (arranque && arranque > desde) {
    desde = arranque;
    lineas = lineas.filter((l) => l.fecha >= arranque);
  }
  const anterior = desde ? C.saldoHasta(e.resumen, c.codigo, C.mesAnterior(desde.slice(0, 7))) : 0;
  return C.resumenesTarjeta(Object.assign(datosTarjeta(c), { hoy: hoyIso(), desde, saldoAnterior: anterior, lineas }));
}

/** Día fijo de cierre y vencimiento de la tarjeta, más las fechas reales cargadas por resumen (script v6). */
function datosTarjeta(c) {
  const fechas = {};
  ((app.estado && app.estado.resumenes) || []).filter((r) => r.tarjeta === c.codigo)
    .forEach((r) => { fechas[r.mes] = { cierre: r.cierre, vencimiento: r.vencimiento }; });
  return { cierre: c.cierre, vencimiento: c.vencimiento, fechas };
}

/** AAAA-MM-DD → dd/mm/aa. */
function fechaDMA(iso) {
  if (!iso) return '';
  const [a, m, d] = iso.split('-');
  return `${d}/${m}/${a.slice(2)}`;
}

/** "cierra 28/12/26 · vence 08/01/27", con "(estimado)" en lo que sale del día fijo y no de la fecha real. */
/**
 * Cada resumen se nombra por el mes en que se paga (pedido de la usuaria): "A pagar en ene 27".
 * Sin vencimiento conocido queda el mes de cierre.
 */
function nombreResumen(x, largo) {
  return x.vence ? `A pagar en ${nombreMes(x.vence.slice(0, 7), !largo)}` : `Resumen ${nombreMes(x.mes, !largo)}`;
}

function textoFechasResumen(x) {
  const est = '<small class="estimado">(estimado)</small>';
  if (!x.cierre) return '';
  return `cierra ${fechaDMA(x.cierre)}${x.cierreEstimado ? ' ' + est : ''}${x.vence ? ` · vence ${fechaDMA(x.vence)}${x.venceEstimado ? ' ' + est : ''}` : ''}`;
}

/** Diálogo para cargar las fechas reales de cierre y vencimiento de los resúmenes de una tarjeta. */
function abrirFechasResumenes(codigo) {
  const c = cuenta(codigo);
  if (!c) return;
  if (!app.estado.resumenes) { toast('Para cargar las fechas de cada resumen hay que actualizar el script de la planilla (versión 6).', true); return; }
  const t = datosTarjeta(c);
  const actual = C.mesResumenDe(hoyIso(), t);
  let m = C.mesAnterior(C.mesAnterior(actual));
  const meses = [];
  for (let i = 0; i < 6; i++) { meses.push(m); m = C.mesSiguiente(m); }
  $('#res-titulo').textContent = c.nombre;
  $('#form-resumenes').dataset.tarjeta = codigo;
  $('#lista-resumenes').innerHTML = meses.map((mes) => {
    const real = t.fechas[mes] || {};
    const est = C.fechasResumen({ cierre: c.cierre, vencimiento: c.vencimiento }, mes);
    const ayuda = (v) => (v ? `<small class="nota">día fijo: ${fechaDMA(v)}</small>` : '');
    return `<tr data-mes="${mes}"${mes === actual ? ' class="actual"' : ''}><td>${nombreMes(mes, true)}${mes === actual ? ' <span class="etiqueta">actual</span>' : ''}</td>
      <td><input type="date" data-res="cierre" value="${real.cierre || ''}" data-antes="${real.cierre || ''}" aria-label="Cierre del resumen de ${nombreMes(mes)}">${Number(c.cierre) ? ayuda(est.cierre) : ''}</td>
      <td><input type="date" data-res="vencimiento" value="${real.vencimiento || ''}" data-antes="${real.vencimiento || ''}" aria-label="Vencimiento del resumen de ${nombreMes(mes)}">${Number(c.vencimiento) ? ayuda(est.vence) : ''}</td></tr>`;
  }).join('');
  $('#dlg-resumenes').showModal();
}

async function guardarFechasResumenes(e) {
  e.preventDefault();
  const tarjeta = $('#form-resumenes').dataset.tarjeta;
  const cambios = $$('#lista-resumenes tr').map((tr) => {
    const ci = tr.querySelector('[data-res="cierre"]');
    const ve = tr.querySelector('[data-res="vencimiento"]');
    return (ci.value !== ci.dataset.antes || ve.value !== ve.dataset.antes) ? { tarjeta, mes: tr.dataset.mes, cierre: ci.value, vencimiento: ve.value } : null;
  }).filter(Boolean);
  if (!cambios.length) { $('#dlg-resumenes').close(); return; }
  try {
    for (const d of cambios) await api('resumenGuardar', d);
    $('#dlg-resumenes').close();
    toast(cambios.length === 1 ? 'Fechas del resumen guardadas ✓' : `Fechas de ${cambios.length} resúmenes guardadas ✓`);
    await cargar();
  } catch (err) { toast(err.message, true); }
}

const ESTADOS_RESUMEN = {
  vencido: '⚠️ Vencido', 'a pagar': 'A pagar', abierto: 'Abierto (sigue sumando)', futuro: 'Cuotas futuras', pagado: 'Pagado',
};

/** "Próximo: $ X el 5/1" para el tile de deuda. */
function proximoVencimientoTexto() {
  if (!app.estado.tarjetas) return '';
  const prox = [];
  tarjetas().forEach((c) => resumenesDe(c).resumenes.forEach((x) => {
    if (x.pendiente > 0 && x.vence && (x.estado === 'a pagar' || x.estado === 'vencido' || x.estado === 'abierto')) prox.push(x);
  }));
  if (!prox.length) return '';
  const f = prox.map((x) => x.vence).sort()[0];
  const total = C.pesos(prox.filter((x) => x.vence === f).reduce((s, x) => s + C.centavos(x.pendiente), 0));
  return `próximo vencimiento: ${plata(total)} el ${fechaDMA(f)}`;
}

/** Movimientos › A pagar › Tarjetas a pagar (en Indicadores hasta 2.65): por tarjeta, los resúmenes con deuda, su vencimiento y el detalle (con cuotas). */
/**
 * Indicadores › Deuda de préstamos: el capital que falta pagar (saldo de los préstamos pedidos). Baja con cada cuota
 * por el capital; los intereses y comisiones de la cuota van a gasto, así no inflan la deuda. Igual con lo que nos deben.
 */
function tilePrestamos(tile, r, mes) {
  const lado = (raiz) => prestamos().filter((c) => c.codigo.startsWith(raiz + '.'))
    .map((c) => ({ c, saldo: C.saldoHasta(r, c.codigo, mes) })).filter((x) => C.centavos(x.saldo) > 0);
  const debemos = lado('2');
  const nosDeben = lado('1');
  const total = (xs) => C.pesos(xs.reduce((s, x) => s + C.centavos(x.saldo), 0));
  // El nombre y el saldo de cada uno están en Préstamos: acá, cuántos son y cuándo vence la próxima cuota.
  const cuantos = (xs) => (xs.length === 1 ? '1 préstamo' : `${xs.length} préstamos`);
  const prox = debemos.map((x) => (cronogramaDe(x.c.codigo).length ? datosPrestamo(x.c.codigo).proxima : null)).filter((q) => q && q.vencimiento).map((q) => q.vencimiento).sort()[0];
  return (debemos.length ? tile('Deuda de préstamos', plata(total(debemos)), `${cuantos(debemos)}${prox ? ` · próxima cuota ${fechaDMA(prox)}` : ' · capital que falta pagar'}`, 'prestamos') : '')
    + (nosDeben.length ? tile('Préstamos que nos deben', plata(total(nosDeben)), cuantos(nosDeben), 'prestamos') : '');
}

// ─── Préstamos: cronograma de cuotas (script v10) ───

/** Lo prestado y lo devuelto de un préstamo (toda la historia), según el lado: debemos (pasivo) o nos deben (activo). */
function movPrestamo(codigo) {
  const meses = (app.estado.resumen || {})[codigo] || {};
  // Sin los asientos del cierre de ejercicio: el cierre y la apertura no son préstamos ni devoluciones.
  const cierres = (app.estado.resumenCierres || {})[codigo] || {};
  let d = 0;
  let h = 0;
  let futuro = 0;
  const mesHoy = hoyIso().slice(0, 7);
  const debemos = C.tipoDe(codigo) === 'pasivo';
  Object.keys(meses).forEach((m) => {
    const x = cierres[m] || [0, 0];
    d += C.centavos(meses[m][0]) - C.centavos(x[0]); h += C.centavos(meses[m][1]) - C.centavos(x[1]);
    if (m > mesHoy) futuro += C.centavos(meses[m][debemos ? 0 : 1]) - C.centavos(x[debemos ? 0 : 1]);
  });
  // futuro: devoluciones cargadas con fecha de un mes que todavía no llegó (cuotas cargadas por adelantado).
  return { prestado: C.pesos(debemos ? h : d), devuelto: C.pesos(debemos ? d : h), futuro: C.pesos(futuro) };
}

/**
 * Movimientos de un préstamo en toda la historia (2.48.0, pedido de la usuaria): para ver, editar o borrar todo y volver
 * a cargarlo cuando quedó mal (por ejemplo, sin los montos de antes de empezar a usar la app).
 */
async function movsDePrestamo(codigo) {
  const meses = Object.keys((app.estado.resumen || {})[codigo] || {}).filter((m) => /^\d{4}-\d{2}$/.test(m)).sort();
  const lista = [];
  for (const m of meses) {
    const j = m === app.mes ? app.estado : await llamar('estado', { mes: m });
    C.agrupar(j.asientos || []).forEach((x) => {
      const ls = x.lineas.filter((l) => l.cuenta === codigo);
      if (!ls.length) return;
      const capital = ls.reduce((s, l) => s + C.centavos(l.debe) - C.centavos(l.haber), 0);
      lista.push({ a: x, mes: m, capital: C.pesos(Math.abs(capital)), total: C.pesos(x.lineas.reduce((s, l) => s + C.centavos(l.debe), 0)) });
    });
  }
  return lista.sort((x, y) => (x.a.fecha < y.a.fecha ? -1 : x.a.fecha > y.a.fecha ? 1 : 0));
}

async function abrirMovsPrestamo(codigo) {
  const c = cuenta(codigo);
  if (!c) return;
  app.pmCuenta = codigo;
  $('#pm-titulo').textContent = c.nombre;
  $('#pm-lista').innerHTML = '<tr><td colspan="6" class="nota">Trayendo los movimientos…</td></tr>';
  $('#pm-nota').textContent = '';
  $('#pm-total').textContent = '';
  if (!$('#dlg-prest-movs').open) $('#dlg-prest-movs').showModal();
  try { await pintarMovsPrestamo(codigo); } catch (e) { $('#pm-lista').innerHTML = `<tr><td colspan="6" class="nota">No se pudieron traer: ${esc(e.message)}</td></tr>`; }
}

async function pintarMovsPrestamo(codigo) {
  const lista = await movsDePrestamo(codigo);
  app.pmLista = lista;
  const debemos = C.tipoDe(codigo) === 'pasivo';
  $('#pm-lista').innerHTML = lista.map(({ a, mes, capital, total }) => {
    const cerrado = mesCerrado(mes);
    const rotulo = a.tipo === 'apertura' ? 'saldo inicial' : TIPOS_MOV[a.tipo] || a.tipo;
    const editable = a.tipo !== 'apertura';
    return `<tr data-id="${esc(a.id)}" data-mes="${mes}"><td>${fechaCorta(a.fecha)}</td><td>${esc(a.concepto)} <span class="etiqueta">${esc(rotulo)}</span>${cerrado ? ' <span class="etiqueta">mes cerrado</span>' : ''}</td>
      <td class="num">${plata(capital)}</td><td class="num">${plata(total)}</td><td>${esc(textoCuotas(a.cuotas))}</td>
      <td class="acciones">${editable ? `<button type="button" class="icono" data-pm-editar aria-label="${cerrado ? 'Ver en su mes' : 'Editar'}" title="${cerrado ? 'Ver en su mes' : 'Editar'}">✎</button>` : ''}${editable && !cerrado ? '<button type="button" class="icono" data-pm-borrar aria-label="Borrar" title="Borrar">🗑</button>' : ''}</td></tr>`;
  }).join('') || '<tr><td colspan="6" class="nota">Este préstamo no tiene movimientos.</td></tr>';
  const m = movPrestamo(codigo);
  $('#pm-nota').textContent = `Son todos los movimientos de esta cuenta, de todos los meses. ${debemos ? 'Recibido' : 'Prestado'}: ${plata(m.prestado)} · devuelto: ${plata(m.devuelto)}. Editá o borrá los que están mal y cargá de nuevo lo que falta. Los de un mes cerrado no se borran: se anulan con contraasiento desde Movimientos.`;
  $('#pm-total').textContent = lista.length ? `${lista.length} ${lista.length === 1 ? 'movimiento' : 'movimientos'}.` : '';
  $('#pm-borrar-todo').disabled = !lista.some((x) => x.a.tipo !== 'apertura' && !mesCerrado(x.mes));
  $('#pm-con-crono').parentElement.hidden = !cronogramaDe(codigo).length;
  $('#pm-con-crono').checked = false;
}

async function editarDePrestamo(id, mes) {
  $('#dlg-prest-movs').close();
  if (mes !== app.mes) { app.mes = mes; app.anio = null; desdeCache(mes); await cargar(); }
  app.filtros = { buscar: '', tipo: '', rubro: '', categoria: '', medio: '', quien: '' };
  app.sub = 'planilla';
  irA('movimientos');
  editar(id);
}

async function borrarDePrestamo(id) {
  const f = (app.pmLista || []).find((x) => x.a.id === id);
  if (!f) return;
  const ok = await pedir({ titulo: 'Borrar movimiento', texto: `¿Borrar "${f.a.concepto}" del ${fechaCorta(f.a.fecha)}? Se puede deshacer enseguida.`, boton: 'Borrar', destructivo: true });
  if (!ok) return;
  const copia = asientoADatos(f.a);
  try {
    await api('asientoBorrar', { id });
    if (f.mes === app.mes) await cargar();
    await pintarMovsPrestamo(app.pmCuenta);
    ofrecerDeshacer('Movimiento borrado', () => api('asientoGuardar', copia).then(() => cargar()));
  } catch (e) { toast(e.message, true); }
}

async function borrarTodoPrestamo() {
  const codigo = app.pmCuenta;
  const borrables = (app.pmLista || []).filter((x) => x.a.tipo !== 'apertura' && !mesCerrado(x.mes));
  if (!borrables.length) return;
  const noBorra = (app.pmLista || []).length - borrables.length;
  const conCrono = $('#pm-con-crono').checked && cronogramaDe(codigo).length;
  const ok = await pedir({
    titulo: 'Borrar todos los movimientos',
    texto: `Se van a borrar ${borrables.length} ${borrables.length === 1 ? 'movimiento' : 'movimientos'} de "${nombreCuenta(codigo)}" (también la parte de la otra cuenta de cada asiento: por ejemplo, el pago desde el banco)${conCrono ? ' y el cronograma de cuotas' : ''}. `
      + (noBorra ? `${noBorra} no se tocan (saldo inicial o meses cerrados). ` : '') + 'Queda en el Historial y se puede deshacer enseguida.',
    boton: 'Borrar todo', destructivo: true,
  });
  if (!ok) return;
  const copias = borrables.map((x) => asientoADatos(x.a));
  const crono = conCrono ? cronogramaDe(codigo).map((q) => ({ vencimiento: q.vencimiento, monto: q.monto })) : null;
  try {
    for (const x of borrables) await api('asientoBorrar', { id: x.a.id });
    if (crono) await api('cronogramaGuardar', { prestamo: codigo, cuotas: [] });
    await cargar();
    await pintarMovsPrestamo(codigo);
    ofrecerDeshacer(`Se borraron ${borrables.length} movimientos`, async () => {
      for (const d of copias) await api('asientoGuardar', d);
      if (crono) await api('cronogramaGuardar', { prestamo: codigo, cuotas: crono });
      await cargar();
    });
  } catch (e) { toast(e.message, true); await cargar(); }
}

/** "Cargar de nuevo": abre Movimientos con el formulario del préstamo, la cuenta elegida y "Pedimos un préstamo". */
function cargarPrestamoDeNuevo() {
  const codigo = app.pmCuenta;
  $('#dlg-prest-movs').close();
  irA('movimientos');
  app.sub = 'planilla';
  renderMovimientos();
  if (app.editando) cancelarEdicion();
  app.tipo = 'prestamo';
  $('#m-sentido').value = C.tipoDe(codigo) === 'pasivo' ? 'recibido' : 'dado';
  renderForm();
  $('#m-prestamo').value = codigo;
  renderForm();
  abrirFormCelular();
  $('#m-concepto').focus();
}

const LS_PAGADAS = 'hog.cuotasPagadas'; // por préstamo, solo si el script no guarda la numeración (antes de la v32)

function cronogramaDe(codigo) {
  return ((app.estado && app.estado.cronogramas) || []).filter((q) => q.prestamo === codigo).sort((a, b) => a.cuota - b.cuota);
}

/** Tabla de amortización del préstamo con vencimientos, y la próxima cuota a pagar. */
function datosPrestamo(codigo) {
  const crono = cronogramaDe(codigo);
  const { prestado, devuelto, futuro } = movPrestamo(codigo);
  // Numeración del banco (2.52.0): `cuota` de la planilla (script v32) o, si el script es viejo, lo anotado en este dispositivo.
  const off = crono.length ? Math.max(0, Number(crono[0].cuota) - 1) || Number(leerLS(LS_PAGADAS, {})[codigo]) || 0 : 0;
  const tabla = C.amortizacion(prestado, crono.map((q) => q.monto)).map((q, i) => Object.assign(q, { vencimiento: crono[i].vencimiento, cuota: off + i + 1 }));
  const resto = C.centavos(prestado) - C.centavos(devuelto);
  // Nunca se muestra un "falta pagar" negativo: lo devuelto de más se avisa aparte (sobrante).
  const totalCuotas = crono.reduce((t, q) => t + C.centavos(q.monto), 0);
  return { crono, off, total: off + tabla.length, prestado, devuelto, futuro, tabla, totalCuotas: C.pesos(totalCuotas),
    intereses: C.pesos(Math.max(0, totalCuotas - C.centavos(prestado))), proxima: C.proximaCuota(tabla, devuelto),
    pendiente: C.pesos(Math.max(0, resto)), sobrante: C.pesos(Math.max(0, -resto)) };
}

function renderPrestamos() {
  const sec = $('#ind-prestamos-sec');
  // Se ven todos los préstamos creados (2.51.2, pedido de la usuaria: no encontraba la sección porque todavía no tenía saldo).
  const todos = prestamos();
  const lista = todos.filter((c) => C.centavos(movPrestamo(c.codigo).prestado));
  const sinSaldo = todos.filter((c) => !lista.includes(c));
  sec.hidden = !todos.length;
  if (!todos.length) return;
  const hayScript = !!app.estado.cronogramas;
  // Cada préstamo se despliega (2.65.0, pedido de la usuaria) y arranca contraído; en el título queda lo que conviene ver siempre.
  if (!app.prestAbiertos) app.prestAbiertos = new Set();
  const caja = (c, resumen, cuerpo) => `<details class="prest-tarjeta" data-prest="${c.codigo}"${app.prestAbiertos.has(c.codigo) ? ' open' : ''}><summary><span class="prest-nombre">${esc(c.nombre)}</span><span class="prest-resumen">${resumen}</span></summary><div class="prest-cuerpo">${cuerpo}</div></details>`;
  const tarjetaVacia = (c) => caja(c, 'sin saldo cargado', `
      <p class="nota">Todavía no tiene saldo. Si es un préstamo que ya venía de antes, cargá el capital que falta pagar como saldo inicial (y después el cronograma con las cuotas que faltan). Si lo pedís ahora, cargalo en Movimientos como "Pedimos un préstamo".</p>
      <div class="botones">${puedeSaldoInicial(c) ? `<button type="button" class="primario" data-saldo-inicial="${c.codigo}">⊕ Saldo inicial</button>` : ''}
        ${hayScript ? `<button type="button" class="secundario" data-cronograma="${c.codigo}">📅 Cronograma</button>` : ''}</div>`);
  $('#ind-prestamos').innerHTML = lista.map((c) => {
    const p = datosPrestamo(c.codigo);
    const debemos = C.tipoDe(c.codigo) === 'pasivo';
    const q = p.proxima;
    const prox = !p.crono.length ? '<p class="nota">Sin cronograma cargado.</p>'
      : q ? `<p><strong>Próxima: cuota ${q.cuota}/${p.total}</strong> · vence ${fechaDMA(q.vencimiento)} · ${plata(q.monto)}<br><small class="nota">capital ${plata(q.capital)} + intereses ${plata(q.interes)}</small></p>`
        : '<p>✓ Todas las cuotas pagadas.</p>';
    const aviso = avisoPrestamo(p, debemos);
    const detalle = detallePrestamo(c.codigo, p, debemos);
    const vencida = debemos && q && q.vencimiento && q.vencimiento < hoyIso();
    const resumen = `${debemos ? 'falta pagar' : 'nos deben'} <strong>${plata(p.pendiente)}</strong>`
      + (q ? ` · cuota ${q.cuota}/${p.total} ${vencida ? 'venció' : 'vence'} el ${fechaDMA(q.vencimiento)}` : p.crono.length ? ' · todo pagado ✓' : '')
      + (vencida ? ' <span class="etiqueta prest-ojo">⚠ vencida</span>' : '')
      + (aviso || detalle.includes('fila-mal') ? ' <span class="etiqueta prest-ojo">⚠ revisar</span>' : '');
    return caja(c, resumen, `
      <p>${debemos ? 'Falta pagar' : 'Nos deben'}: <strong>${plata(p.pendiente)}</strong> <small class="nota">de ${plata(p.prestado)} (capital)</small></p>
      ${p.crono.length ? `<p class="nota">${p.crono.length} ${p.crono.length === 1 ? 'cuota' : 'cuotas'}${p.off ? ` (de la ${p.off + 1} a la ${p.total})` : ''} por ${plata(p.totalCuotas)} = capital ${plata(p.prestado)} + intereses y gastos <strong>${plata(p.intereses)}</strong></p>` : ''}
      ${prox}${aviso}${detalle}
      <div class="botones">
        <button type="button" class="secundario" data-prest-movs="${c.codigo}" title="Ver, editar y borrar todos los movimientos de este préstamo">🗂 Movimientos</button>
        ${hayScript ? `<button type="button" class="secundario" data-cronograma="${c.codigo}">📅 Cronograma</button>` : ''}
        ${debemos && q ? `<button type="button" class="primario" data-pagar-cuota="${c.codigo}">Pagar cuota ${q.cuota}</button>` : ''}
      </div>`);
  }).join('') + sinSaldo.map(tarjetaVacia).join('') + (hayScript ? '' : '<p class="nota">Para cargar el cronograma de cuotas hay que actualizar el script de la planilla (versión 10).</p>');
  actualizarBotonPrestamos();
}

/** Un solo botón que alterna, como en el Mayor. Expandir abre también el "Mes por mes" de cada préstamo. */
function actualizarBotonPrestamos() {
  const b = $('#btn-prest-todo');
  const cajas = $$('#ind-prestamos .prest-tarjeta');
  const algo = cajas.some((d) => d.open);
  app.prestAbiertos = new Set(cajas.filter((d) => d.open).map((d) => d.dataset.prest));
  b.hidden = !cajas.length;
  b.setAttribute('aria-expanded', String(algo));
  b.querySelector('.txt').textContent = algo ? 'Contraer todo' : 'Expandir todo';
}
function alternarPrestamosTodo() {
  const abrir = !$$('#ind-prestamos .prest-tarjeta').some((d) => d.open);
  $$('#ind-prestamos details').forEach((d) => { d.open = abrir; });
  actualizarBotonPrestamos();
}

/**
 * Mes por mes: lo que entró del préstamo, el capital devuelto según lo cargado y el capital que dice el cronograma.
 * Sirve para encontrar cuotas cargadas de más, en otro mes o sin separar los intereses (⚠ donde no coincide).
 */
function detallePrestamo(codigo, p, debemos) {
  const meses = (app.estado.resumen || {})[codigo] || {};
  const esperado = {};
  const esperadoInt = {};
  const esperadoTot = {};
  p.tabla.forEach((q) => {
    const m = (q.vencimiento || '').slice(0, 7);
    if (!m) return;
    esperado[m] = (esperado[m] || 0) + C.centavos(q.capital);
    esperadoInt[m] = (esperadoInt[m] || 0) + C.centavos(q.interes);
    esperadoTot[m] = (esperadoTot[m] || 0) + C.centavos(q.monto);
  });
  const lista = [...new Set([...Object.keys(meses), ...Object.keys(esperado)])].sort();
  if (!lista.length) return '';
  const mesHoy = hoyIso().slice(0, 7);
  let malos = 0;
  const suma = { entro: 0, pago: 0, esp: 0, int: 0, tot: 0 }; // para la fila de totales
  const filas = lista.map((m) => {
    const x = meses[m] || [0, 0];
    const entro = C.centavos(debemos ? x[1] : x[0]);
    const pago = C.centavos(debemos ? x[0] : x[1]);
    const esp = esperado[m] || 0;
    const interes = esperadoInt[m] || 0;
    const total = esperadoTot[m] || 0;
    suma.entro += entro; suma.pago += pago; suma.esp += esp; suma.int += interes; suma.tot += total;
    const mal = p.crono.length && (m <= mesHoy || pago) && Math.abs(pago - esp) > 100;
    if (mal) malos++;
    return `<tr${mal ? ' class="fila-mal"' : ''}><td>${nombreMes(m, true)}</td><td class="num">${entro ? plata(C.pesos(entro)) : ''}</td>
      <td class="num">${pago ? plata(C.pesos(pago)) : ''}</td><td class="num">${esp ? plata(C.pesos(esp)) : ''}</td>
      <td class="num">${interes ? plata(C.pesos(interes)) : ''}</td><td class="num">${total ? plata(C.pesos(total)) : ''}</td><td>${mal ? '⚠' : ''}</td></tr>`;
  }).join('');
  const celdaTot = (v) => `<td class="num">${v ? plata(C.pesos(v)) : ''}</td>`;
  const pie = `<tfoot><tr><td>Total</td>${celdaTot(suma.entro)}${celdaTot(suma.pago)}${celdaTot(suma.esp)}${celdaTot(suma.int)}${celdaTot(suma.tot)}<td></td></tr></tfoot>`;
  return `<details class="prest-detalle"${malos ? ' open' : ''}><summary>Mes por mes${malos ? ` · ${malos} ${malos === 1 ? 'mes no coincide' : 'meses no coinciden'} con el cronograma` : ''}</summary>
    <p class="nota">"Devuelto" es lo que bajó la deuda según los movimientos (capital). Tiene que coincidir con el capital del cronograma de ese mes; a su derecha van los intereses y el total de la cuota, para compararlos con el banco. Donde no coincide (⚠), revisá los movimientos de ese mes: puede haber una cuota de más, en otro mes o con los intereses adentro.</p>
    <div class="tabla-caja"><table class="tabla"><thead><tr><th>Mes</th><th class="num">${debemos ? 'Recibido' : 'Prestado'}</th><th class="num">Devuelto</th><th class="num">Capital del cronograma</th><th class="num">Intereses</th><th class="num">Total (cuota)</th><th></th></tr></thead><tbody>${filas}</tbody>${pie}</table></div></details>`;
}

/** Avisos de un préstamo cuando lo cargado no cierra: devoluciones con fecha futura o más devuelto que el capital. */
function avisoPrestamo(p, debemos) {
  const avisos = [];
  if (C.centavos(p.futuro)) {
    avisos.push(`Hay ${plata(p.futuro)} cargados como ${debemos ? 'cuotas pagadas' : 'devoluciones'} con fecha de meses que todavía no llegaron. `
      + 'Si son cuotas que aún no se pagaron, borralas de Movimientos: las que vienen ya están en el cronograma.');
  }
  if (C.centavos(p.sobrante)) {
    avisos.push(`Se ${debemos ? 'devolvieron' : 'cobraron'} ${plata(p.sobrante)} más que el capital. `
      + 'Puede que las cuotas se hayan cargado con el total, sin separar los intereses: editalas y poné los intereses en «Intereses de la cuota».');
  }
  return avisos.map((t) => `<p class="aviso aviso-amarillo">⚠ ${esc(t)}</p>`).join('');
}

/** Abre Movimientos con la cuota del préstamo completa: capital, intereses y "k/N". La fecha y la cuenta se pueden cambiar. */
/**
 * Registrar el pago de un resumen de tarjeta: abre "Pago de tarjeta" con la tarjeta, lo que falta pagar del resumen
 * y la fecha de vencimiento (editable, por si se pagó otro día). La cuenta que paga la elige la persona.
 */
async function pagarResumen(codigo, mes) {
  const c = cuenta(codigo);
  const x = c && resumenesDe(c).resumenes.find((r) => r.mes === mes);
  if (!x) return;
  // Confirmación por si se tocó sin querer (pedido de la usuaria).
  const si = await pedir({
    titulo: 'Registrar pago del resumen',
    texto: `¿Querés registrar el pago de ${c.nombre} ${nombreResumen(x, true).replace('A pagar', 'que vence')}${x.cierre ? ` (cerró el ${fechaDMA(x.cierre)})` : ''} por ${plata(x.pendiente)}? Se completa el formulario para que lo revises; no se guarda hasta que toques Agregar.`,
    boton: 'Sí, completar el pago',
    destructivo: true,
  });
  if (!si) return;
  if (app.editando) cancelarEdicion();
  app.tipo = 'pago_tarjeta';
  app.sub = 'planilla'; // se toca desde A pagar: el formulario va en la Planilla
  renderForm();
  $('#m-fecha').value = x.vence || hoyIso();
  $('#m-destino').value = codigo;
  $('#m-concepto').value = `Pago ${c.nombre}${x.vence ? ' vto ' + fechaDMA(x.vence) : ' resumen ' + nombreMes(mes, true)}`.slice(0, 100);
  $('#m-monto').value = formato.format(x.pendiente);
  $('#m-impuestos').value = '';
  const ult = (leerLS(LS_ULTIMOS, {}).pago_tarjeta || {}).medio;
  if (ult && [...$('#m-medio').options].some((o) => o.value === ult)) $('#m-medio').value = ult;
  renderForm();
  actualizarPrevia();
  irA('movimientos');
  abrirFormCelular();
  avisoPrecarga(`Pago de ${c.nombre}, ${nombreResumen(x, true).toLowerCase()}: todavía no se guardó. Revisá la fecha (dice la del vencimiento), la cuenta de la que sale y el monto, y tocá Agregar. Después vas a poder deshacerlo.`);
  $('#m-fecha').focus();
}

async function pagarCuota(codigo) {
  const p = datosPrestamo(codigo);
  const q = p.proxima;
  if (!q) return;
  const si = await pedir({
    titulo: 'Pagar cuota',
    texto: `¿Querés registrar la cuota ${q.cuota}/${p.total} de ${nombreCuenta(codigo)} por ${plata(q.capital + (q.interes || 0))}? Se completa el formulario para que lo revises; no se guarda hasta que toques Agregar.`,
    boton: 'Sí, completar la cuota',
    destructivo: true,
  });
  if (!si) return;
  if (app.editando) cancelarEdicion();
  app.sub = 'planilla'; // se toca también desde A pagar: el formulario va en la Planilla
  app.tipo = 'prestamo';
  $('#m-sentido').value = 'devolucion';
  renderForm();
  $('#m-fecha').value = hoyIso();
  $('#m-prestamo').value = codigo;
  $('#m-concepto').value = `Cuota ${q.cuota}/${p.total} ${nombreCuenta(codigo)}`.slice(0, 100);
  $('#m-monto').value = formato.format(q.capital);
  $('#m-impuestos').value = q.interes ? formato.format(q.interes) : '';
  $('#m-cuotas').value = `${q.cuota}/${p.total}`;
  const ult = (leerLS(LS_ULTIMOS, {}).prestamo || {}).medio;
  if (ult && [...$('#m-medio').options].some((o) => o.value === ult)) $('#m-medio').value = ult;
  renderForm();
  const fon = leerLS(LS_FONDEO, {})[codigo];
  if (fon && [...$('#m-fondeo').options].some((o) => o.value === fon)) $('#m-fondeo').value = fon;
  actualizarPrevia();
  irA('movimientos');
  abrirFormCelular();
  avisoPrecarga(`Cuota ${q.cuota}/${p.total} de ${nombreCuenta(codigo)}: todavía no se guardó. Revisá la fecha, la cuenta de la que sale y la de intereses, y tocá Agregar. Después vas a poder deshacerlo.`);
  $('#m-fecha').focus();
}

/** Diálogo del cronograma de un préstamo. */
function abrirCronograma(codigo) {
  const c = cuenta(codigo);
  if (!c) return;
  if (!app.estado.cronogramas) { toast('Para cargar el cronograma hay que actualizar el script de la planilla (versión 10).', true); return; }
  $('#cro-titulo').textContent = c.nombre;
  $('#form-cronograma').dataset.prestamo = codigo;
  const crono = cronogramaDe(codigo);
  $('#cro-cant').value = crono.length || '';
  $('#cro-primero').value = crono[0] ? crono[0].vencimiento : '';
  $('#cro-pagadas').value = datosPrestamo(codigo).off || '';
  $('#cro-monto').value = crono[0] ? formato.format(crono[0].monto) : '';
  $('#lista-cronograma').innerHTML = '';
  crono.forEach((q) => filaCronograma(q.vencimiento, q.monto));
  previaCronograma();
  $('#dlg-cronograma').showModal();
}

function filaCronograma(venc, monto) {
  const n = $$('#lista-cronograma tr').length + 1;
  $('#lista-cronograma').insertAdjacentHTML('beforeend', `<tr><td data-cro="n">${n}</td>
    <td><input type="date" data-cro="venc" value="${venc || ''}" aria-label="Vencimiento de la cuota ${n}"></td>
    <td class="num"><input inputmode="decimal" data-cro="monto" value="${monto ? formato.format(monto) : ''}" placeholder="$ 0,00" aria-label="Monto de la cuota ${n}"></td>
    <td class="num" data-cro="capital"></td><td class="num" data-cro="interes"></td></tr>`);
}

function sumarMeses(fecha, n) {
  const [a, m, d] = fecha.split('-').map(Number);
  const fin = new Date(a, m - 1 + n + 1, 0).getDate();
  const x = new Date(a, m - 1 + n, Math.min(d, fin));
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

function armarCronograma() {
  const n = Number($('#cro-cant').value);
  const primero = $('#cro-primero').value;
  const monto = leerMonto($('#cro-monto').value);
  if (!(n > 0 && n <= 480)) { toast('Poné la cantidad de cuotas', true); $('#cro-cant').focus(); return; }
  if (!primero) { toast('Poné el vencimiento de la primera cuota', true); $('#cro-primero').focus(); return; }
  $('#lista-cronograma').innerHTML = '';
  for (let i = 0; i < n; i++) filaCronograma(sumarMeses(primero, i), monto);
  previaCronograma();
}

function leerCronograma() {
  return $$('#lista-cronograma tr').map((tr) => ({ vencimiento: tr.querySelector('[data-cro="venc"]').value, monto: leerMonto(tr.querySelector('[data-cro="monto"]').value) }));
}

function previaCronograma() {
  const codigo = $('#form-cronograma').dataset.prestamo;
  const cuotas = leerCronograma();
  const { prestado } = movPrestamo(codigo);
  const tabla = C.amortizacion(prestado, cuotas.map((q) => q.monto || 0));
  $$('#lista-cronograma tr').forEach((tr, i) => {
    const q = tabla[i];
    tr.querySelector('[data-cro="capital"]').textContent = q ? plata(q.capital) : '';
    tr.querySelector('[data-cro="interes"]').textContent = q ? plata(q.interes) : '';
  });
  // El número de cada cuota sigue al de "cuotas ya pagadas" (la numeración del banco).
  const off = Math.max(0, Math.floor(Number($('#cro-pagadas').value) || 0));
  $$('#lista-cronograma tr').forEach((tr, i) => { tr.querySelector('[data-cro="n"]').textContent = off + i + 1; });
  const total = C.pesos(cuotas.reduce((s, q) => s + C.centavos(q.monto || 0), 0));
  $('#cro-total').textContent = cuotas.length
    ? `${cuotas.length} cuotas · total ${plata(total)} · prestado ${plata(prestado)} · intereses y gastos ${plata(C.pesos(Math.max(0, C.centavos(total) - C.centavos(prestado))))}`
    : 'Todavía no hay cuotas.';
}

async function guardarCronograma(e) {
  e.preventDefault();
  const prestamo = $('#form-cronograma').dataset.prestamo;
  const cuotas = leerCronograma();
  const mala = cuotas.findIndex((q) => !q.vencimiento || !(q.monto > 0));
  if (mala >= 0) { toast(`Completá el vencimiento y el monto de la cuota ${mala + 1}`, true); return; }
  const pagadas = Math.max(0, Math.floor(Number($('#cro-pagadas').value) || 0));
  try {
    await api('cronogramaGuardar', { prestamo, cuotas, pagadas });
    // Con el script viejo la planilla no guarda la numeración: se recuerda en este dispositivo.
    const ls = leerLS(LS_PAGADAS, {});
    if (pagadas && cuotas.length) ls[prestamo] = pagadas; else delete ls[prestamo];
    guardarLS(LS_PAGADAS, ls);
    $('#dlg-cronograma').close();
    toast(cuotas.length ? `Cronograma guardado: ${cuotas.length} cuotas ✓${pagadas && (app.estado.version || 0) < 32 ? ' (para que la numeración del banco quede en la planilla para las dos personas, hay que pegar el script nuevo)' : ''}` : 'Cronograma borrado');
    await cargar();
  } catch (err) { toast(err.message, true); }
}

function renderTarjetasAPagar() {
  const cont = $('#tarjetas-lista');
  const lista = app.estado ? tarjetas() : [];
  app.tarjAPagar = { n: 0, total: 0 }; // resúmenes sin pagar que vencen hasta el mes que se mira (para el número rojo)
  $('#tarjetas-sec').hidden = !lista.length;
  $('#tarjetas-total').textContent = '';
  if (!lista.length) return;
  const abiertos = new Set([...cont.querySelectorAll('details[open]')].map((d) => d.dataset.resumen)); // no cerrar lo que se está mirando
  // Al entrar a A pagar se abren todos (2.67.2, pedido de la usuaria); si estaban todos abiertos, siguen así al cambiar de mes.
  const cajas = [...cont.querySelectorAll('details')];
  const todos = app.abrirResumenes || (cajas.length > 0 && cajas.every((d) => d.open));
  app.abrirResumenes = false;
  let debe = 0;
  if (!app.estado.tarjetas) {
    cont.innerHTML = '<p class="nota">Para ver los resúmenes, las cuotas y los vencimientos hay que actualizar el script de la planilla (versión 4).</p>';
    return;
  }
  cont.innerHTML = lista.map((c) => {
    const { resumenes, aFavor, deuda } = resumenesDe(c);
    // Los que tienen algo por pagar y, aunque ya esté pagado, el que cierra o vence en el mes que se mira (para controlarlo).
    const delMes = (x) => x.mes === app.mes || String(x.vence || '').slice(0, 7) === app.mes;
    const pendientes = resumenes.filter((x) => x.pendiente > 0 || (delMes(x) && x.items.length)).slice(0, 8);
    debe += C.centavos(deuda);
    resumenes.filter((x) => x.pendiente > 0 && x.vence && x.vence.slice(0, 7) <= app.mes).forEach((x) => { app.tarjAPagar.n++; app.tarjAPagar.total += C.centavos(x.pendiente); });
    const t = datosTarjeta(c);
    const sinDias = (!Number(c.cierre) || !Number(c.vencimiento)) && !Object.keys(t.fechas).length;
    const filas = pendientes.map((x) => {
      const cuotas = x.items.filter((i) => i.cuota);
      const enCuotas = cuotas.length ? `<li class="r-cuotas"><span>De ese total, en cuotas (${cuotas.length})</span><span class="num">${plata(C.pesos(cuotas.reduce((s, i) => s + C.centavos(i.monto), 0)))}</span></li>` : '';
      const clave = c.codigo + '|' + x.mes;
      return `<details class="resumen-tarj estado-${x.estado.replace(' ', '-')}" data-resumen="${clave}"${todos || abiertos.has(clave) ? ' open' : ''}>
      <summary><span class="r-mes">${nombreResumen(x)}</span>
        ${sinDias ? '<span class="r-fechas">compras del mes</span>' : `<span class="r-fechas">${textoFechasResumen(x)}</span>`}
        <span class="etiqueta r-estado">${ESTADOS_RESUMEN[x.estado]}</span>
        <span class="num r-monto">${plata(x.pendiente > 0 ? x.pendiente : x.pagado)}</span></summary>
      <ul class="lista-simple">${x.items.map((i) => `<li><span>${fechaCorta(i.fecha)} · ${esc(i.concepto || '')}${i.cuota ? ` <span class="etiqueta">cuota ${i.cuota}</span>` : ''}</span><span class="num">${plata(i.monto)}</span></li>`).join('')}
      ${enCuotas}${x.pagado ? `<li><span>Ya pagado de este resumen</span><span class="num">−${plata(x.pagado).replace('$ ', '$ ')}</span></li>` : ''}</ul>
      ${x.estado !== 'futuro' && x.pendiente > 0 ? `<div class="botones"><button type="button" class="secundario" data-pagar-resumen="${c.codigo}" data-mes="${x.mes}">💳 Registrar pago</button></div>` : ''}
    </details>`;
    }).join('');
    return `<div class="tarj-bloque"><div class="tarj-cabeza"><b>${esc(c.nombre)}</b><span class="num">Debe ${plata(deuda)}</span></div>
      <button type="button" class="enlace" data-fechas-tarj="${c.codigo}">📅 Cargar fechas de los resúmenes</button>
      ${sinDias ? '<p class="nota">Cargá las fechas de cierre y vencimiento de cada resumen (o el día fijo en Ajustes) para ver bien a qué resumen va cada compra.</p>' : ''}
      ${filas || '<p class="nota">No hay nada para pagar. 👌</p>'}
      ${aFavor ? `<p class="nota">Saldo a favor: ${plata(aFavor)}</p>` : ''}</div>`;
  }).join('');
  const t = app.tarjAPagar;
  $('#tarjetas-total').textContent = t.n ? `${t.n} ${t.n === 1 ? 'resumen' : 'resúmenes'} hasta ${nombreMes(app.mes)} · ${plata(C.pesos(t.total))}`
    : debe > 0 ? `nada vence hasta ${nombreMes(app.mes)} · deuda total ${plata(C.pesos(debe))}` : 'nada pendiente ✓';
}

function renderAvisos() {
  const r = app.estado.resumen;
  const mes = app.mes;
  const avisos = [];
  // Rubros que crecieron mucho contra el promedio de los 3 meses anteriores.
  const prev = C.mesesHasta(C.mesAnterior(mes), 3);
  rubros('5').forEach((c) => {
    const v = C.saldoDelMes(r, c.codigo, mes);
    const prom = prev.reduce((s, m) => s + C.saldoDelMes(r, c.codigo, m), 0) / 3;
    if (prom > 0 && v > prom * 1.3 && v - prom > 1000) avisos.push(['📈', `${c.nombre} subió ${Math.round((v / prom - 1) * 100)}% contra el promedio de los últimos 3 meses.`, 'cuenta:' + c.codigo]);
  });
  // Vencimientos de tarjetas: por resumen (script v4) o, si no, por el día de vencimiento.
  const hoy = new Date();
  const hoyF = hoyIso();
  const diasHasta = (f) => Math.round((new Date(f + 'T00:00') - new Date(hoyF + 'T00:00')) / 86400000);
  if (app.estado.tarjetas) {
    tarjetas().forEach((c) => {
      resumenesDe(c).resumenes.forEach((x) => {
        if (x.estado === 'vencido') avisos.push(['⚠️', `${c.nombre}: el resumen que venció el ${fechaDMA(x.vence)} tiene ${plata(x.pendiente)} sin pagar.`, 'tarjetas']);
        else if (x.estado === 'a pagar' && x.vence && diasHasta(x.vence) <= 7) {
          const n = diasHasta(x.vence);
          avisos.push(['💳', `${c.nombre} vence ${n === 0 ? 'hoy' : `en ${n} ${n === 1 ? 'día' : 'días'}`} (${fechaDMA(x.vence)}${x.venceEstimado ? ', estimado' : ''}): ${plata(x.pendiente)}.`, 'tarjetas']);
        }
      });
    });
  } else tarjetas().forEach((c) => {
    const d = Number(c.vencimiento);
    if (!d) return;
    let falta = d - hoy.getDate();
    if (falta < 0) falta += new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0).getDate();
    if (falta <= 7) avisos.push(['💳', `${c.nombre} vence ${falta === 0 ? 'hoy' : `en ${falta} ${falta === 1 ? 'día' : 'días'}`} (día ${d}). Deuda: ${plata(C.saldoHasta(r, c.codigo, '9999-12'))}.`, 'tarjetas']);
  });
  prestamos().filter((c) => C.tipoDe(c.codigo) === 'pasivo').forEach((c) => {
    const q = cronogramaDe(c.codigo).length ? datosPrestamo(c.codigo).proxima : null;
    if (!q || !q.vencimiento) return;
    const n = diasHasta(q.vencimiento);
    if (n < 0) avisos.push(['⚠️', `${c.nombre}: la cuota ${q.cuota} venció el ${fechaDMA(q.vencimiento)} (${plata(q.monto)}) y no figura pagada.`, 'cuotas']);
    else if (n <= 7) avisos.push(['🏦', `${c.nombre}: la cuota ${q.cuota} vence ${n === 0 ? 'hoy' : `en ${n} ${n === 1 ? 'día' : 'días'}`} (${fechaDMA(q.vencimiento)}): ${plata(q.monto)}.`, 'cuotas:' + q.vencimiento.slice(0, 7)]);
  });
  if (app.estado.presupuesto) {
    C.presupuestoVsReal(cuentas(), r, C.presupuestoDelMes(app.estado.presupuesto, mes), mes, '5').filas
      .filter((f) => f.presupuesto && f.diferencia < 0)
      .forEach((f) => avisos.push([flechaVar(true), `${f.nombre} se pasó del presupuesto de ${nombreMes(mes)} en ${plata(-f.diferencia)}.`, 'presupuesto']));
  }
  // Lo que hace a los libros (mes sin cerrar, revaluar, amortizar, cola) está al lado, en Control de la contabilidad (2.68.0).
  // Las deudas que tienen facturas se avisan factura por factura (abajo): acá, solo las demás, para no repetir.
  const conFacturas = new Set((app.estado.vencimientos || []).map((v) => v.deuda));
  deudas().forEach((c) => { const v = C.saldoHasta(r, c.codigo, '9999-12'); if (C.centavos(v) > 0 && !conFacturas.has(c.codigo)) avisos.push(['🧾', `${c.nombre}: quedan ${plata(v)} a pagar.`, 'cuenta:' + c.codigo]); });
  avisosRecurrentes(avisos);
  avisosFacturas(avisos);
  const sinConc = (app.estado.asientos || []).filter((l) => l.conciliado !== 'si' && (cuenta(l.cuenta) || {}).uso && ['medio', 'tarjeta'].includes(cuenta(l.cuenta).uso)).length;
  if (sinConc) avisos.push(['☑', `${sinConc} movimientos de bancos y tarjetas sin conciliar en ${nombreMes(mes)}.`, 'cuenta:' + ((medios()[0] || {}).codigo || '')]);
  $('#ind-avisos').innerHTML = avisos.map(([i, t, ir]) => `<div class="aviso-item"${abre(ir)}><span>${i}</span><span>${esc(t)}</span></div>`).join('')
    || '<p class="nota">Nada por ahora. 👌</p>';
}

// ───────────────────────── Ajustes ─────────────────────────

function renderAjustes() {
  $('#cfg-nombre').value = config.nombre || '';
  // Ya conectados y sin PIN: la dirección y la clave no se muestran (ni quedan en la página).
  const bloqueada = conexionBloqueada();
  $('#conexion-datos').hidden = bloqueada;
  $('#conexion-bloqueada').hidden = !bloqueada;
  $('#cfg-url').value = bloqueada ? '' : config.url || '';
  $('#cfg-clave').value = bloqueada ? '' : config.clave || '';
  $('#btn-invitar').hidden = !app.pin || !config.url;
  const e = app.estado;
  $('#pin-estado').textContent = !e ? '' : !e.hayPin ? 'Todavía no hay PIN: el primero que pongas queda como PIN de administración.'
    : app.pin ? 'Estás como administración en este dispositivo (hasta cerrar la app).' : '';
  $('#btn-salir-admin').hidden = !app.pin;
  avisarVersionScript();
  if (!e) {
    // Sin conexión funcionando, la sección Conexión se abre para poder corregirla.
    $('#aj-conexion').open = true;
    $('#clasificadores').innerHTML = '<p class="nota">Completá la conexión (más abajo) para ver y cargar rubros, categorías, medios de pago y tarjetas.</p>';
    return;
  }
  renderClasificadores();
  renderCotizacion();
  renderIpcAjustes();
  $('#lista-atajos').innerHTML = (e.atajos || []).map((a) => `<div class="fila-lista"><span>${esc(a.nombre)} <span class="nota">${esc(TIPOS_MOV[a.tipo] || '')} · ${esc(nombreCuenta(a.categoria))}${Number(a.dia) ? ` · 🔁 todos los meses el día ${Number(a.dia)}${Number(a.monto) ? ', ' + plata(a.monto) : ''}` : ''}</span></span>
    <button class="icono" data-editar-atajo="${esc(a.id)}" aria-label="Modificar atajo">✎</button><button class="icono" data-borrar-atajo="${esc(a.id)}" aria-label="Borrar atajo">🗑</button></div>`).join('') || '<p class="nota">No hay atajos.</p>';
  const meses = C.mesesHasta(hoyIso().slice(0, 7), 12).reverse();
  // 2.44.1 (pedido de la usuaria): candado en vez de botón. Cerrado → candado cerrado, tocarlo reabre;
  // abierto → candado abierto, tocarlo cierra. El texto de la izquierda sigue diciendo el estado.
  const CAND_CERRADO = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  const CAND_ABIERTO = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/></svg>';
  $('#lista-cierres').innerHTML = meses.map((m) => {
    const c = mesCerrado(m);
    const accion = c ? `Reabrir ${nombreMes(m)} (con PIN)` : `Cerrar ${nombreMes(m)} (con PIN)`;
    return `<div class="fila-lista"><span>${nombreMes(m)} <span class="nota">${c ? 'cerrado' : 'abierto'}</span></span>
    <button type="button" class="icono candado-mes ${c ? 'cerrado' : 'abierto'}" data-cierre="${m}" title="${accion}" aria-label="${accion}">${c ? CAND_CERRADO : CAND_ABIERTO}</button></div>`;
  }).join('');
}

const BASE = ['1', '2', '3', '4', '5', '3.1', '4.9', '5.9'];

const LS_VER_BAJAS = 'hog.verBajas';
// Cada vez que se entra a Ajustes el plan arranca todo contraído (no se recuerda entre visitas).
// `planCerradas`: cuentas de primer nivel plegadas; `gruposAbiertos`: grupos (1.1, 5.2…) desplegados.
let planCerradas = ['1', '2', '3', '4', '5'];
let gruposAbiertos = [];
function contraerPlan() {
  planCerradas = ['1', '2', '3', '4', '5'];
  gruposAbiertos = [];
}
function expandirPlan() {
  planCerradas = [];
  gruposAbiertos = cuentas().filter((c) => !esHoja(c.codigo)).map((c) => c.codigo);
}
let buscarCuenta = '';
/** 2.41.1: un solo botón para el plan. Si hay algo abierto, contrae todo; si está todo plegado, expande todo. */
function actualizarBotonPlan() {
  const b = $('#btn-plan-todo');
  if (!b) return;
  const algoAbierto = planCerradas.length < 5 || gruposAbiertos.length > 0 || !!buscarCuenta.trim();
  b.dataset.planTodo = algoAbierto ? 'contraer' : 'expandir';
  b.setAttribute('aria-expanded', String(algoAbierto));
  b.querySelector('.txt').textContent = algoAbierto ? 'Contraer todo' : 'Expandir todo';
}

/** Qué se agrega con el ＋ de un grupo de Activo o Pasivo (medio, tarjeta o préstamo). */
function tipoParaGrupo(c) {
  const usos = cuentas().filter((x) => x.padre === c.codigo && x.uso).map((x) => x.uso);
  if (usos.length) {
    const cuenta = {};
    usos.forEach((u) => { cuenta[u] = (cuenta[u] || 0) + 1; });
    return Object.keys(cuenta).sort((a, b) => cuenta[b] - cuenta[a])[0];
  }
  if (/pr[eé]stamo/i.test(c.nombre)) return 'prestamo';
  if (esGrupoBienes(c)) return 'bien';
  if (esGrupoCreditos(c)) return 'credito';
  const pasivo = c.codigo.charAt(0) === '2';
  if (pasivo && /tarjeta/i.test(c.nombre)) return 'tarjeta';
  if (!pasivo && /invers/i.test(c.nombre)) return 'inversion';
  if (!pasivo && /credito|a cobrar|percepci/i.test(sinAcentos(c.nombre))) return 'credito';
  if (pasivo && /deuda|a pagar|acreedor/i.test(sinAcentos(c.nombre))) return 'deuda';
  if (!pasivo && /dispon|banco|caja|efectivo|billetera/i.test(sinAcentos(c.nombre))) return 'medio';
  // Rubro nuevo sin cuentas (2.15.0): al agregar adentro se elige qué clase de cuenta es.
  return pasivo ? 'sub-pasivo' : 'sub-activo';
}

/**
 * Cantidad de movimientos por cuenta (de toda la historia), sumando las hijas en los grupos.
 * Devuelve null si el script publicado es viejo y no manda `usos`.
 */
function usosPorCuenta() {
  const u = app.estado && app.estado.usos;
  if (!u) return null;
  const total = {};
  cuentas().forEach((c) => {
    const n = Number(u[c.codigo]) || 0;
    if (!n) return;
    for (let x = c.codigo; x; x = x.includes('.') ? x.slice(0, x.lastIndexOf('.')) : '') total[x] = (total[x] || 0) + n;
  });
  // "Más usadas": el 20 % de las cuentas imputables con más movimientos (al menos una).
  const hojasUsadas = cuentas().filter((c) => esHoja(c.codigo) && Number(u[c.codigo]) > 0)
    .map((c) => Number(u[c.codigo])).sort((a, b) => b - a);
  const corte = hojasUsadas.length ? hojasUsadas[Math.max(0, Math.ceil(hojasUsadas.length * 0.2) - 1)] : Infinity;
  return { total, corte: Math.max(corte, 2) };
}

/** Chip con la cantidad de movimientos: "sin uso", "12 mov." o "★ 40 mov." para las más usadas. */
function chipUsos(c, usos) {
  if (!usos) return '';
  const n = usos.total[c.codigo] || 0;
  const grupo = !esHoja(c.codigo);
  if (!n) return `<span class="chip-uso cero" title="Nunca se usó en un movimiento">sin uso</span>`;
  const top = !grupo && n >= usos.corte;
  const texto = `${top ? '★ ' : ''}${n} mov.`;
  const titulo = `${n} ${n === 1 ? 'movimiento' : 'movimientos'}${grupo ? ' sumando sus cuentas' : ''}${top ? ' · de las más usadas' : ''}`;
  return `<span class="chip-uso${top ? ' top' : ''}${grupo ? ' grupo' : ''}" title="${titulo}">${texto}</span>`;
}

function filaClas(c, nivelFila, opciones) {
  const { grupo, nuevaTipo, sub, usos, pliegue } = opciones;
  const on = activaSola(c);
  const extra = (c.clase ? ` <span class="etiqueta">${esc(etiquetaClase(c))}</span>` : c.moneda ? ` <span class="etiqueta">${SIMBOLO[c.moneda] || c.moneda}</span>` : '') + (c.uso === 'tarjeta' ? ` ${diasTarjeta(c)}`
    : c.uso === 'prestamo' ? ' <span class="etiqueta">préstamo</span>'
      : c.uso === 'inversion' ? ' <span class="etiqueta">inversión</span>'
      : c.uso === 'bien' ? ` <span class="etiqueta">bien${c.vida ? ` · ${c.vida} años` : ''}</span>`
      : c.uso === 'credito' ? ' <span class="etiqueta">a cobrar</span>'
      : c.uso === 'deuda' ? ' <span class="etiqueta">a pagar</span>'
      : c.regulariza ? ' <span class="etiqueta">regularizadora</span>'
      : c.fijo === 'si' ? ' <span class="etiqueta">fijo</span>' : '')
    + (usoConInstrumentos(c) && instrumentosDe(c.codigo).length ? ` <span class="etiqueta" title="Instrumentos de pago: ${esc(instrumentosDe(c.codigo).map((i) => i.nombre).join(', '))}">💳 ${instrumentosDe(c.codigo).map((i) => esc(i.nombre)).join(' · ')}</span>` : '');
  const agregar = !on ? '' : sub ? `<button class="icono" data-sub-cuenta="${c.codigo}" title="Agregar categoría" aria-label="Agregar categoría en ${esc(c.nombre)}">＋</button>`
    : nuevaTipo ? `<button class="icono" data-nueva="${nuevaTipo}" data-padre="${c.codigo}" title="Agregar dentro" aria-label="Agregar dentro de ${esc(c.nombre)}">＋</button>` : '';
  const mover = modoOrden() === 'manual'
    ? `<button class="icono" data-mover="${c.codigo}" data-dir="-1" title="Subir" aria-label="Subir ${esc(c.nombre)}">↑</button><button class="icono" data-mover="${c.codigo}" data-dir="1" title="Bajar" aria-label="Bajar ${esc(c.nombre)}">↓</button>` : '';
  return `<div class="clas-fila${grupo ? ' grupo' : ''}${on ? '' : ' inactiva'}" style="--nivel:${nivelFila}">
    ${codigoPlegable(c, pliegue)}
    <button type="button" class="nom" data-editar-cuenta="${c.codigo}" title="Modificar">${esc(c.nombre)}${on ? '' : ' <span class="etiqueta">de baja</span>'}${extra}</button>
    ${pliegue ? `<span class="contador">· ${pliegue.hijas} ${pliegue.hijas === 1 ? 'cuenta' : 'cuentas'}</span>` : ''}${chipUsos(c, usos)}
    <span class="acciones">${agregar}${mover}<button class="icono" data-menu-cuenta="${c.codigo}" title="Más opciones" aria-label="Opciones de ${esc(c.nombre)}" aria-haspopup="menu">⋯</button></span></div>`;
}

/** El código de la fila; en un grupo con hijas es también el botón para plegarlo (chevrón › que gira al abrir). */
function codigoPlegable(c, pliegue) {
  if (!pliegue) return `<span class="cod">${c.codigo}</span>`;
  const accion = pliegue.cerrado ? 'Desplegar' : 'Plegar';
  return `<button type="button" class="cod plegar" data-plegar="${c.codigo}" aria-expanded="${!pliegue.cerrado}" title="${accion}" aria-label="${accion} ${esc(c.nombre)}"><span class="chev" aria-hidden="true"></span>${c.codigo}</button>`;
}

/** "cierre 25 · vto 5" de una tarjeta; si falta alguno de los dos días, lo dice. */
function diasTarjeta(c) {
  const ci = Number(c.cierre);
  const ve = Number(c.vencimiento);
  const t = datosTarjeta(c);
  if ((ci && ve) || Object.keys(t.fechas).length) {
    // Fechas del resumen que está abierto hoy (las reales si se cargaron; si no, con el día fijo).
    const f = C.fechasResumen(t, C.mesResumenDe(hoyIso(), t));
    const est = (e) => (e ? ' (est.)' : '');
    if (f.cierre && f.vence) return `<span class="dias-tarj">cierre ${fechaDMA(f.cierre)}${est(f.cierreEstimado)} · vto ${fechaDMA(f.vence)}${est(f.venceEstimado)}</span>`;
  }
  const falta = !ci && !ve ? 'día de cierre y vto' : !ci ? 'día de cierre' : 'día de vto';
  return `<span class="dias-tarj falta">${ci ? `cierre ${ci} · ` : ''}${ve ? `vto ${ve} · ` : ''}falta ${falta}</span>`;
}

/** Cuenta fija de la app (3.1 Saldos iniciales, etc.): se muestra con su código pero sin botones. */
// 2.46.1 (pedido de la usuaria): las cuentas que necesita la app (3.1, 4.9 y 5.9) se ven en el plan con la marca
// "reservada" y sin acciones, así se entiende por qué el código 5.9 no queda libre.
const MOTIVO_RESERVADA = {
  '3.1': 'La usa la app para los saldos iniciales (asiento de apertura)',
  '4.9': 'La usa la app para los ajustes de arqueo (sobrante)',
  '5.9': 'La usa la app para los ajustes de arqueo (faltante)',
};
function filaFija(c, nivelFila, usos) {
  const motivo = (MOTIVO_RESERVADA[c.codigo] || 'La arma la app') + ': no se modifica ni se elimina, y su código no se usa para otra cuenta.';
  return `<div class="clas-fila fija" style="--nivel:${nivelFila}" title="${esc(motivo)}"><span class="cod">${c.codigo}</span><span class="nom">${esc(c.nombre)} <span class="etiqueta" title="${esc(motivo)}">🔒 reservada</span></span>${chipUsos(c, usos)}</div>`;
}

/**
 * Plan de cuentas en Ajustes: una caja plegable por cuenta de primer nivel (1 Activo … 5 Gastos),
 * cada fila con su código, un chip con la cantidad de movimientos y el menú ⋯.
 */
function renderClasificadores() {
  $$('#orden-cuentas button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.orden === modoOrden())));
  const verBajas = leerLS(LS_VER_BAJAS, false);
  $('#ver-bajas').checked = verBajas;
  const cerradas = planCerradas;
  const usos = usosPorCuenta();
  const filtro = sinAcentos(buscarCuenta.trim());
  const coincide = (c) => !filtro || sinAcentos(c.codigo + ' ' + c.nombre).includes(filtro);
  // ¿Se muestra? Las de baja solo con el interruptor; con búsqueda, si coincide ella o alguna hija.
  // `todas`: la madre coincide con la búsqueda, así que se muestran todas sus hijas.
  const visible = (c, todas) => {
    if (!verBajas && !activaSola(c)) return false;
    if (todas || coincide(c)) return true;
    return cuentas().some((h) => h.padre === c.codigo && visible(h));
  };
  const caja = (raiz, ayuda, botones, soloLectura) => {
    const filas = [];
    let cantidad = 0;
    // `oculta`: está dentro de un grupo plegado (se cuenta, pero no se dibuja).
    const recorrer = (cod, todas, oculta) => hijos(cod).forEach((c) => {
      if (!visible(c, todas)) return;
      const n = nivel(c.codigo) - 2;
      const tieneHijas = !esHoja(c.codigo);
      cantidad++;
      // Si la cuenta coincide con la búsqueda, se muestran todas sus hijas.
      const todasHijas = todas || !!(filtro && coincide(c));
      const hijas = tieneHijas ? hijos(c.codigo).filter((h) => visible(h, todasHijas)).length : 0;
      // Con búsqueda todo se ve desplegado; si no, se respeta lo que se plegó.
      const pliegue = hijas ? { cerrado: !filtro && !gruposAbiertos.includes(c.codigo), hijas } : null;
      if (!oculta) {
        if (soloLectura || BASE.includes(c.codigo)) filas.push(filaFija(c, n, usos));
        else if (raiz === '4' || raiz === '5') filas.push(filaClas(c, n, { grupo: n === 0, sub: n === 0, usos, pliegue }));
        else filas.push(filaClas(c, n, { grupo: !c.uso && (tieneHijas || n === 0), nuevaTipo: !c.uso ? tipoParaGrupo(c) : '', usos, pliegue }));
      }
      recorrer(c.codigo, todasHijas, oculta || !!(pliegue && pliegue.cerrado));
    });
    recorrer(raiz, false, false);
    if (filtro && !filas.length) return '';
    const abierta = filtro ? true : !cerradas.includes(raiz);
    const titulo = `<span class="cod">${raiz}</span> ${esc(nombreCuenta(raiz))} <span class="contador">· ${cantidad} ${cantidad === 1 ? 'cuenta' : 'cuentas'}</span>`;
    return `<details class="clas" data-raiz="${raiz}"${abierta ? ' open' : ''}><summary><h3>${titulo}</h3></summary>
      <p class="nota">${ayuda}</p>${botones ? `<div class="agregar-fila">${botones}</div>` : ''}
      ${filas.join('') || '<p class="nota">Todavía no hay ninguna.</p>'}</details>`;
  };
  const boton = (tipo, texto) => `<button class="secundario agregar" data-nueva="${tipo}">${texto}</button>`;
  const html = caja('1', 'Lo que tienen: medios de pago (efectivo, bancos, billeteras), inversiones, bienes de uso (auto, casa) y préstamos que les deben.', boton('medio', '＋ Medio de pago') + boton('inversion', '＋ Inversión') + boton('bien', '＋ Bien de uso (auto, casa)') + boton('prestamo', '＋ Préstamo') + boton('credito', '＋ Crédito a cobrar') + boton('grupo-activo', '＋ Rubro del Activo'))
    + caja('2', 'Lo que deben: tarjetas de crédito y préstamos recibidos.', boton('tarjeta', '＋ Tarjeta') + boton('prestamo', '＋ Préstamo') + boton('deuda', '＋ Deuda a pagar') + boton('grupo-pasivo', '＋ Rubro del Pasivo'))
    + caja('3', 'Lo arma la app: no se modifica.', '', true)
    + caja('4', 'Rubros y categorías de ingreso.', boton('rubro-ingreso', '＋ Rubro de ingreso'))
    + caja('5', 'Rubros y categorías de gasto.', boton('rubro-gasto', '＋ Rubro de gasto'));
  $('#clasificadores').classList.toggle('manual', modoOrden() === 'manual');
  $('#clasificadores').innerHTML = html || `<p class="nota">No hay cuentas que coincidan con "${esc(buscarCuenta)}".</p>`;
  $('#aviso-usos').hidden = !!usos;
  actualizarBotonPlan();
  if (typeof actualizarBotonVaciar === 'function') actualizarBotonVaciar();
}

/** Menú ⋯ de una cuenta: Modificar, Dar de baja o Volver a activar, Eliminar. */
function abrirMenuCuenta(boton) {
  const c = cuenta(boton.dataset.menuCuenta);
  const menu = $('#menu-cuenta');
  if (!c) return;
  if (!menu.hidden && menu.dataset.cuenta === c.codigo) { cerrarMenuCuenta(); return; }
  const on = activaSola(c);
  menu.dataset.cuenta = c.codigo;
  menu.innerHTML = `<div class="menu-titulo">${esc(c.codigo)} ${esc(c.nombre)}</div>
    <button type="button" role="menuitem" data-editar-cuenta="${c.codigo}"><span class="mt"><span class="mi mi-editar" aria-hidden="true">✎</span>Modificar</span><small>Cambiar el nombre${c.uso === 'tarjeta' ? ', el cierre o el vencimiento' : ''}</small></button>
    <button type="button" role="menuitem" data-baja="${c.codigo}">${on ? '<span class="mt"><span class="mi mi-anular" aria-hidden="true">⊘</span>Dar de baja</span><small>Se oculta al cargar; no se pierde nada</small>' : '<span class="mt"><span class="mi mi-agregar" aria-hidden="true">↺</span>Volver a activar</span><small>Vuelve a aparecer al cargar</small>'}</button>
    ${puedeSaldoInicial(c) ? `<button type="button" role="menuitem" data-saldo-inicial="${c.codigo}"><span class="mt"><span class="mi mi-agregar" aria-hidden="true">⊕</span>Saldo inicial</span><small>Lo que tenía${C.tipoDe(c.codigo) === 'pasivo' ? ' de deuda' : ''} cuando empezaste a registrarla</small></button>` : ''}
    ${c.uso === 'bien' && esHoja(c.codigo) && valorBien(c.codigo).origen > 0 ? `<button type="button" role="menuitem" data-vender-bien="${c.codigo}"><span class="mt"><span class="mi mi-anular" aria-hidden="true">⇄</span>Vender o dar de baja</span><small>Venta, entrega en parte de pago, pérdida o regalo</small></button>` : ''}
    ${c.uso === 'bien' && Number(c.vida) > 0 && !cuentas().some((x) => x.regulariza === c.codigo) ? `<button type="button" role="menuitem" data-crear-amort="${c.codigo}"><span class="mt"><span class="mi mi-agregar" aria-hidden="true">＋</span>Crear su amortización acumulada</span><small>La regularizadora del bien, para cargar lo amortizado antes de empezar</small></button>` : ''}
    ${usoConInstrumentos(c) && esHoja(c.codigo) && hayInstrumentos() ? `<button type="button" role="menuitem" data-instrumentos="${c.codigo}"><span class="mt"><span class="mi mi-agregar" aria-hidden="true">💳</span>Instrumentos de pago</span><small>${c.uso === 'tarjeta' ? 'Débitos automáticos que se cargan a esta tarjeta' : 'Tarjeta de débito, débito automático… de esta cuenta'}</small></button>` : ''}
    ${c.uso === 'prestamo' ? `<button type="button" role="menuitem" data-cronograma="${c.codigo}"><span class="mt"><span class="mi mi-datos" aria-hidden="true">📅</span>Cronograma de cuotas</span><small>Vencimiento y monto de cada cuota, como te lo dio el banco</small></button>` : ''}
    ${c.uso === 'tarjeta' ? `<button type="button" role="menuitem" data-fechas-tarj="${c.codigo}"><span class="mt"><span class="mi mi-datos" aria-hidden="true">📅</span>Fechas de los resúmenes</span><small>Cierre y vencimiento de cada mes, como figuran en el resumen</small></button>` : ''}
    ${puedeCambiarRubro(c) ? `<button type="button" role="menuitem" data-pasar-rubro="${c.codigo}"><span class="mt"><span class="mi mi-agregar" aria-hidden="true">▤</span>Pasar a otro rubro</span><small>Con todo lo cargado, sola o con otras (con PIN)</small></button>` : ''}
    ${puedeTraerCategorias(c) ? `<button type="button" role="menuitem" data-traer-rubro="${c.codigo}"><span class="mt"><span class="mi mi-agregar" aria-hidden="true">▤</span>Traer categorías de otros rubros</span><small>Marcás varias y se pasan juntas (con PIN)</small></button>` : ''}
    ${puedeAgrupar(c) ? `<button type="button" role="menuitem" data-agrupar="${c.codigo}"><span class="mt"><span class="mi mi-agregar" aria-hidden="true">▤</span>Meter en un rubro</span><small>Pasa a ser una subcuenta (${esc(c.codigo)} → ${esc(c.codigo)}.1 si el rubro es nuevo, con PIN)</small></button>` : ''}
    ${codigoLibreAntes(c) && (app.estado.version || 0) >= 25 ? `<button type="button" role="menuitem" data-recodificar="${c.codigo}"><span class="mt"><span class="mi mi-editar" aria-hidden="true">№</span>Pasar al código ${esc(codigoLibreAntes(c))}</span><small>Cierra el hueco de la numeración (con PIN)</small></button>` : ''}
    <button type="button" role="menuitem" class="peligro" data-eliminar="${c.codigo}"><span class="mt"><span class="mi mi-borrar" aria-hidden="true">🗑</span>Eliminar</span><small>Si tiene movimientos, elegís a qué cuenta pasarlos</small></button>`;
  const caja = $('#aj-cuentas').getBoundingClientRect();
  const b = boton.getBoundingClientRect();
  menu.hidden = false;
  const ancho = menu.offsetWidth;
  menu.style.top = (b.bottom - caja.top + 4) + 'px';
  menu.style.left = Math.max(8, Math.min(b.right - caja.left - ancho, caja.width - ancho - 8)) + 'px';
  boton.setAttribute('aria-expanded', 'true');
  menu.querySelector('button').focus();
}

function cerrarMenuCuenta() {
  const menu = $('#menu-cuenta');
  if (menu.hidden) return;
  menu.hidden = true;
  const b = $(`[data-menu-cuenta="${menu.dataset.cuenta}"]`);
  if (b) b.setAttribute('aria-expanded', 'false');
  menu.dataset.cuenta = '';
}

/** Sube o baja una cuenta entre sus hermanas y guarda el orden nuevo de las que cambiaron. */
async function moverCuenta(codigo, dir) {
  const c = cuenta(codigo);
  if (!c) return;
  const hermanas = ordenManual(cuentas().filter((x) => x.padre === c.padre && !BASE.includes(x.codigo)
    && (!c.uso || x.uso === c.uso)));
  const i = hermanas.findIndex((x) => x.codigo === codigo);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= hermanas.length) return;
  [hermanas[i], hermanas[j]] = [hermanas[j], hermanas[i]];
  const cambios = hermanas.map((x, k) => ({ x, k })).filter(({ x, k }) => Number(x.orden) !== k);
  if (!cambios.length) return;
  cambios.forEach(({ x, k }) => { x.orden = k; });
  renderClasificadores();
  try {
    await api('cuentasOrdenar', { codigos: hermanas.map((x) => x.codigo) });
    await cargar(true);
  } catch (e) { toast(e.message, true); cargar(true); }
}

/** Cuántas veces se usó una cuenta (o sus subcuentas) en toda la historia, según el resumen del script. */
function usosDe(codigo) {
  const r = (app.estado && app.estado.resumen) || {};
  return Object.keys(r).filter((c) => c === codigo || c.startsWith(codigo + '.'))
    .reduce((n, c) => n + Object.keys(r[c]).filter((m) => C.centavos(r[c][m][0]) || C.centavos(r[c][m][1])).length, 0);
}

/** Eliminar: sin movimientos se borra; con movimientos se elige por cuál cuenta reemplazarla. */
async function eliminarCuenta(codigo) {
  const c = cuenta(codigo);
  if (!c) return;
  const subcuentas = cuentas().filter((x) => x.codigo.startsWith(codigo + '.'));
  if (!usosDe(codigo)) {
    const texto = `¿Eliminar "${c.nombre}"${subcuentas.length ? ` y sus ${subcuentas.length} categorías` : ''}? No tiene movimientos, así que se borra del todo.`;
    if (!(await pedir({ titulo: 'Eliminar', texto, boton: 'Eliminar', destructivo: true }))) return;
    return borrarCuentaEnScript({ codigo }, 'Eliminada ✓');
  }
  if (subcuentas.length) {
    const usadas = subcuentas.filter((x) => esHoja(x.codigo) && usosDe(x.codigo)).map((x) => x.nombre);
    await pedir({ titulo: 'No se puede eliminar todavía', texto: `"${c.nombre}" tiene categorías con movimientos (${usadas.join(', ')}). Eliminá primero cada una eligiendo por cuál reemplazarla, o dala de baja con ⊘.`, boton: 'Entendido' });
    return;
  }
  // Candidatas: cuentas del mismo tipo, activas y sin subcuentas; primero las del mismo uso.
  const tipo = C.tipoDe(codigo);
  const candidatas = hojas(codigo.charAt(0)).filter((x) => x.codigo !== codigo && C.tipoDe(x.codigo) === tipo
    && !['3.1', C.ARQUEO_FALTANTE, C.ARQUEO_SOBRANTE].includes(x.codigo));
  const mismas = candidatas.filter((x) => (x.uso || '') === (c.uso || ''));
  const otras = candidatas.filter((x) => (x.uso || '') !== (c.uso || ''));
  if (!candidatas.length) {
    toast('No hay otra cuenta del mismo tipo para pasarle los movimientos. Creala primero o dala de baja con ⊘.', true);
    return;
  }
  const opciones = opcionesAgrupadas(mismas, '', '') + (otras.length ? `<optgroup label="Otras cuentas">${otras.map((x) => `<option value="${esc(x.codigo)}">${esc(x.nombre)} (${esc(nombreCuenta(x.padre))})</option>`).join('')}</optgroup>` : '');
  const reemplazo = await pedir({
    titulo: `Eliminar "${c.nombre}"`,
    texto: `Tiene movimientos cargados. Elegí a qué cuenta pasarlos: se cambia la cuenta en esos movimientos (los montos no cambian y el balance sigue cuadrando) y después se elimina "${c.nombre}". Si alguno es de un mes cerrado no se puede: en ese caso dala de baja con ⊘.`,
    campo: 'select', etiqueta: 'Reemplazar por', opciones, boton: 'Reemplazar y eliminar',
  });
  if (!reemplazo) return;
  // 2.40.0: una "cuenta" que era una tarjeta de débito o un débito automático pasa a ser instrumento de la cuenta bancaria.
  const r = cuenta(reemplazo) || {};
  let comoInstrumento = false;
  if (hayInstrumentos() && c.uso === r.uso && usoConInstrumentos(c)) {
    const resp = await pedir({
      titulo: `¿"${c.nombre}" era un instrumento de pago?`,
      texto: `Si "${c.nombre}" es una tarjeta de débito, un débito automático o una forma de pagar desde "${r.nombre}", conviene guardarla como instrumento de esa cuenta: los movimientos pasan a "${r.nombre}" y quedan marcados con "${c.nombre}".`,
      campo: 'select', etiqueta: 'Qué hacer', boton: 'Seguir',
      opciones: `<option value="si">Sí, guardarla como instrumento de ${esc(r.nombre)}</option><option value="no">No, solo pasar los movimientos</option>`,
    });
    if (!resp) return;
    comoInstrumento = resp === 'si';
  }
  return borrarCuentaEnScript(comoInstrumento ? { codigo, reemplazo, comoInstrumento: true, nombreInstrumento: c.nombre } : { codigo, reemplazo },
    `Eliminada. Los movimientos pasaron a ${nombreCuenta(reemplazo)}${comoInstrumento ? ` con el instrumento "${c.nombre}"` : ''} ✓`);
}

async function borrarCuentaEnScript(datos, mensaje) {
  try {
    await api('cuentaBorrar', datos);
    toast(mensaje);
    await cargar();
  } catch (e) { toast(e.message, true); }
}

/** Baja = desactivar: la cuenta no se borra (puede tener movimientos), deja de aparecer al cargar. */
/** 2.38.0: el primer código libre más bajo entre las hermanas (el mismo cálculo que el script, `codigoLibreAntes`). */
function codigoLibreAntes(c) {
  const padre = String(c.padre || '');
  const n = Number(String(c.codigo).slice(padre.length + 1));
  for (let k = 1; k < n; k++) {
    const cand = padre + '.' + k;
    if (!padre.includes('.') && k === 9) continue;
    if (BASE.includes(cand) || cuentas().some((x) => x.codigo === cand || x.codigo.startsWith(cand + '.'))) continue;
    return cand;
  }
  return '';
}

/** Cierra un hueco de la numeración (2.38.0, pedido de la usuaria contadora): pasa la cuenta al código libre más bajo. */
async function recodificarCuenta(codigo) {
  cerrarMenuCuenta();
  const c = cuenta(codigo);
  const nuevo = c && codigoLibreAntes(c);
  if (!nuevo) return;
  const subs = cuentas().filter((x) => x.codigo.startsWith(codigo + '.')).length;
  const pin = await pedirPin('Pasar ' + codigo + ' a ' + nuevo,
    `"${c.nombre}" pasa del código ${codigo} al ${nuevo}${subs ? ` junto con sus ${subs} subcuentas (${codigo}.1 pasa a ${nuevo}.1…)` : ''}. Sus movimientos, facturas, atajos y presupuesto pasan al código nuevo sin cambiar montos ni fechas, y queda anotado en el Historial. No se puede si tiene movimientos en meses cerrados.`);
  if (!pin) return;
  try {
    const r = await api('cuentaRecodificar', { codigo, pin });
    toast(`Listo: ${codigo} ahora es ${r.codigo}${r.movidas ? ` (${r.movidas} líneas de asientos)` : ''} ✓`);
    await cargar();
  } catch (e) { toast(e.message, true); }
}

/** ¿Es una cuenta suelta de primer nivel del Activo o del Pasivo que se puede meter en un rubro? (script v25) */
const puedeAgrupar = (c) => (app.estado.version || 0) >= 25 && !!c.uso && ['1', '2'].includes(c.padre) && esHoja(c.codigo) && !BASE.includes(c.codigo);

/** Mete una cuenta suelta en un rubro, nuevo o existente (2.38.0, pedido de la usuaria contadora). */
async function agruparCuenta(codigo) {
  cerrarMenuCuenta();
  const c = cuenta(codigo);
  if (!c) return;
  const pasivo = c.padre === '2';
  const rubros = porNombreAZ(hijos(c.padre).filter((x) => !x.uso && activa(x) && x.codigo !== codigo));
  const propuesto = c.uso === 'prestamo' ? (pasivo ? 'Préstamos recibidos' : 'Préstamos dados') : RUBRO_PARA_USO[c.uso] || '';
  let padre = '+';
  if (rubros.length) {
    padre = await pedir({
      titulo: 'Meter "' + c.nombre + '" en un rubro', campo: 'select', etiqueta: 'Rubro', boton: 'Seguir',
      texto: 'Elegí un rubro que ya existe o creá uno nuevo. Con un rubro nuevo, el rubro toma el código ' + codigo + ' y la cuenta pasa a ' + codigo + '.1.',
      opciones: '<option value="+">＋ Rubro nuevo…</option>' + rubros.map((r) => `<option value="${r.codigo}">${esc(r.nombre)} (${r.codigo})</option>`).join(''),
    });
    if (!padre) return;
  }
  let nombre = '';
  if (padre === '+') {
    nombre = await pedir({ titulo: 'Rubro nuevo', texto: `El rubro toma el código ${codigo} y "${c.nombre}" pasa a ${codigo}.1.`, campo: 'texto', etiqueta: 'Nombre del rubro', valor: propuesto, boton: 'Seguir' });
    if (!nombre) return;
  }
  const destino = padre === '+' ? `${codigo}.1, dentro del rubro nuevo "${nombre}" (${codigo})` : `el siguiente código libre dentro de "${nombreCuenta(padre)}"`;
  const pin = await pedirPin('Meter en un rubro', `"${c.nombre}" pasa del código ${codigo} a ${destino}. Sus movimientos, facturas, atajos y presupuesto pasan al código nuevo sin cambiar montos ni fechas, y queda anotado en el Historial.`);
  if (!pin) return;
  try {
    const r = await api('cuentaAgrupar', padre === '+' ? { codigo, nombre, pin } : { codigo, padre, pin });
    toast(`Listo: "${c.nombre}" ahora es ${r.codigo}${r.movidas ? ` (${r.movidas} líneas de asientos)` : ''} ✓`);
    if (!gruposAbiertos.includes(r.rubro)) gruposAbiertos.push(r.rubro);
    await cargar();
  } catch (e) { toast(e.message, true); }
}

async function bajaCuenta(codigo) {
  const c = cuenta(codigo);
  if (!c) return;
  const on = activaSola(c);
  if (on) {
    const saldo = C.saldoHasta(app.estado.resumen, codigo, '9999-12');
    const conSaldo = saldo && ['activo', 'pasivo'].includes(C.tipoDe(codigo));
    const texto = `"${c.nombre}" deja de aparecer al cargar${esHoja(codigo) ? '' : ', junto con sus categorías'}. Lo ya cargado se conserva y sigue en el balance. Se puede volver a activar cuando quieras.`
      + (conSaldo ? ` Ojo: todavía tiene saldo (${plata(saldo)}); conviene pasarlo a otra cuenta con una transferencia.` : '');
    if (!(await pedir({ titulo: 'Dar de baja', texto, boton: 'Dar de baja', destructivo: true }))) return;
  }
  try {
    await api('cuentaGuardar', { codigo, nombre: c.nombre, activa: on ? 'no' : 'si' });
    toast(on ? 'Dada de baja' : 'Activa otra vez ✓');
    await cargar();
  } catch (e) { toast(e.message, true); }
}

/** Diálogo de alta o edición de cuenta. tipo: rubro-gasto, rubro-ingreso, medio, tarjeta, prestamo, sub o editar. */
/** ¿El nombre parece de una tarjeta de crédito? (para no crearla como medio de pago por error) */
const pareceTarjeta = (nombre) => /\b(t\.?\s*cred\w*|tarj\w*|visa|master\w*|amex|american express|cabal|diners)\b/.test(sinAcentos(nombre)) && !/debito/.test(sinAcentos(nombre));

async function dialogoCuenta(tipo, codigo, opciones = {}) {
  if ((tipo === 'credito' || tipo === 'deuda') && ((app.estado && app.estado.version) || 0) < 16) {
    toast('Para crear créditos y deudas hay que pegar el script nuevo de la planilla (versión 16).', true);
    return '';
  }
  if (tipo === 'bien' && ((app.estado && app.estado.version) || 0) < 13) {
    toast('Para crear bienes hay que pegar el script nuevo de la planilla (versión 13).', true);
    return '';
  }
  if (tipo === 'bien' && !grupoBienes()) {
    // Una cuenta "Bienes" creada como bien (antes de la 2.12.0) se convierte en el grupo, si no tiene movimientos.
    const usosN = (app.estado && app.estado.usos) || {};
    const suelta = hijos('1').find((c) => c.uso === 'bien' && activa(c) && esHoja(c.codigo) && /^bienes\b/i.test(c.nombre) && !Number(usosN[c.codigo]));
    if (suelta) {
      const si = await pedir({
        titulo: 'Convertir "' + suelta.nombre + '" en grupo',
        texto: `"${suelta.codigo} ${suelta.nombre}" está creada como un bien, pero no tiene movimientos. ¿La convertimos en el grupo "${NOMBRE_BIENES}" (${suelta.codigo}) para poner adentro cada bien (${suelta.codigo}.1 el auto, ${suelta.codigo}.2 la casa…)?`,
        boton: 'Convertir en grupo',
      });
      if (si) {
        try {
          await api('cuentaGuardar', { codigo: suelta.codigo, nombre: NOMBRE_BIENES, uso: '' });
          await cargar();
        } catch (e) { toast(e.message, true); return ''; }
        codigo = suelta.codigo;
      }
    }
  }
  const editando = tipo === 'editar' ? cuenta(codigo) : null;
  const uso = editando ? editando.uso : { medio: 'medio', tarjeta: 'tarjeta', prestamo: 'prestamo', inversion: 'inversion', bien: 'bien', credito: 'credito', deuda: 'deuda' }[tipo] || '';
  const titulos = { 'rubro-gasto': 'Nuevo rubro de gasto', 'rubro-ingreso': 'Nuevo rubro de ingreso', medio: 'Nuevo medio de pago', tarjeta: 'Nueva tarjeta', prestamo: 'Nuevo préstamo', inversion: 'Nueva inversión', bien: 'Nuevo bien de uso (auto, casa…)', sub: 'Nueva categoría', editar: 'Modificar',
    credito: 'Nuevo crédito a cobrar', deuda: 'Nueva deuda a pagar',
    'grupo-activo': 'Nuevo rubro del Activo', 'grupo-pasivo': 'Nuevo rubro del Pasivo', 'sub-activo': 'Nueva cuenta en ' + nombreCuenta(codigo), 'sub-pasivo': 'Nueva cuenta en ' + nombreCuenta(codigo) };
  $('#cuenta-titulo').textContent = titulos[tipo];
  $('#cuenta-nombre').value = editando ? editando.nombre : '';
  $('#cuenta-cierre').value = editando ? editando.cierre || '' : '';
  $('#cuenta-venc').value = editando ? editando.vencimiento || '' : '';
  $('#cuenta-activa').checked = editando ? activa(editando) : true;
  $('#cuenta-campos-tarjeta').hidden = uso !== 'tarjeta';
  $('#cuenta-campo-vida').hidden = uso !== 'bien';
  $('#cuenta-vida').value = editando && editando.vida ? editando.vida : '';
  // Cuenta dentro de un rubro nuevo del Activo o del Pasivo: se elige qué clase de cuenta es (define dónde aparece).
  const eligeUso = tipo === 'sub-activo' || tipo === 'sub-pasivo';
  $('#cuenta-campo-uso').hidden = !eligeUso;
  if (eligeUso) {
    $('#cuenta-uso').innerHTML = (tipo === 'sub-activo'
      ? [['medio', 'Plata disponible (banco, efectivo, billetera)'], ['inversion', 'Inversión (plazo fijo, fondo, acciones)'], ['bien', 'Bien de uso (auto, casa)'], ['credito', 'Crédito a cobrar (devengado, percepciones)'], ['prestamo', 'Préstamo dado']]
      : [['deuda', 'Deuda a pagar (devengado: servicios, impuestos)'], ['prestamo', 'Préstamo'], ['tarjeta', 'Tarjeta de crédito']])
      .sort((a, b) => compararNombres(a[1], b[1])).map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
    $('#cuenta-uso').onchange = () => { $('#cuenta-campos-tarjeta').hidden = $('#cuenta-uso').value !== 'tarjeta'; };
    $('#cuenta-uso').onchange();
  }
  $('#cuenta-activa').parentElement.hidden = true;
  const esGasto = editando ? C.tipoDe(editando.codigo) === 'gasto' : tipo === 'rubro-gasto' || (tipo === 'sub' && C.tipoDe(codigo) === 'gasto');
  $('#cuenta-campo-fijo').hidden = !esGasto;
  const admiteMoneda = editando ? ['activo', 'pasivo'].includes(C.tipoDe(editando.codigo)) && !!editando.uso : ['medio', 'prestamo', 'inversion', 'sub-activo', 'sub-pasivo'].includes(tipo);
  $('#cuenta-campo-moneda').hidden = !admiteMoneda;
  $('#cuenta-moneda').value = editando ? editando.moneda || '' : '';
  // 2.46.0: tipo de cuenta (caja de ahorro, cuenta corriente…), solo en la plata disponible y con el script 31.
  const conClase = ((app.estado && app.estado.version) || 0) >= 31;
  const claseActual = editando ? editando.clase || '' : '';
  const propias = [...new Set(cuentas().map((x) => x.clase).filter((k) => k && !CLASES_CUENTA[k]))];
  $('#cuenta-clase').innerHTML = '<option value="">Elegí…</option>' + Object.keys(CLASES_CUENTA).map((k) => [k, CLASES_CUENTA[k]]).concat(propias.map((k) => [k, k]))
    .sort((a, b) => compararNombres(a[1], b[1])).map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('') + '<option value="+nueva">＋ Agregar un tipo…</option>';
  $('#cuenta-clase').value = claseActual;
  $('#cuenta-clase').dataset.antes = claseActual;
  const verClase = () => { $('#cuenta-campo-clase').hidden = !conClase || (eligeUso ? $('#cuenta-uso').value : uso) !== 'medio'; };
  verClase();
  if (eligeUso) { const previo = $('#cuenta-uso').onchange; $('#cuenta-uso').onchange = () => { previo(); verClase(); }; }
  $('#cuenta-clase').onchange = async () => {
    const sel = $('#cuenta-clase');
    if (sel.value !== '+nueva') { sel.dataset.antes = sel.value; return; }
    const t = await pedir({ titulo: 'Nuevo tipo de cuenta', texto: 'Por ejemplo "Cuenta sueldo" o "Caja de ahorro en pesos y dólares".', campo: 'text', etiqueta: 'Tipo', valor: '', boton: 'Agregar' });
    $('#dlg-cuenta').open || $('#dlg-cuenta').showModal();
    const nombre = (t || '').trim().slice(0, 30);
    if (!nombre) { sel.value = sel.dataset.antes || ''; return; }
    if (![...sel.options].some((o) => o.value === nombre)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(nombre)}">${esc(nombre)}</option>`);
    sel.value = nombre; sel.dataset.antes = nombre;
  };
  $('#cuenta-fijo').checked = !!(editando && editando.fijo === 'si');
  let padres = [];
  if (tipo === 'medio' || tipo === 'inversion' || tipo === 'credito') padres = ['1'].concat(hijos('1').filter((c) => !c.uso && !esGrupoBienes(c)).map((c) => c.codigo));
  if (tipo === 'credito' && !grupoCreditos()) padres = ['+creditos'].concat(padres);
  // Bienes: van dentro de "Bienes de uso"; si todavía no existe, se ofrece crearlo junto con el bien.
  if (tipo === 'bien') padres = (grupoBienes() ? [] : ['+bienes']).concat(hijos('1').filter((c) => !c.uso && activa(c)).map((c) => c.codigo), ['1']);
  if (eligeUso) padres = [codigo];
  if (tipo === 'tarjeta' || tipo === 'deuda') padres = ['2'].concat(hijos('2').filter((c) => !c.uso).map((c) => c.codigo));
  if (tipo === 'prestamo') padres = ['1', '2'].concat(hijos('1').concat(hijos('2')).filter((c) => !c.uso).map((c) => c.codigo));
  if (opciones.padre && padres.includes(opciones.padre)) padres = [opciones.padre].concat(hijos(opciones.padre).filter((c) => !c.uso).map((c) => c.codigo));
  // 2.38.0: deudas y préstamos van dentro de su rubro; si todavía no existe, se ofrece crearlo junto con la cuenta.
  const autos = (GRUPOS_AUTO[tipo] || []).filter((g) => padres.includes(g.raiz));
  autos.forEach((g) => { if (!grupoAuto(g)) padres.unshift('+auto:' + g.raiz); });
  const autoSugerido = (() => {
    const g = autos.length === 1 ? autos[0] : autos.find((x) => x.raiz === opciones.padre);
    return g ? (grupoAuto(g) || { codigo: '+auto:' + g.raiz }).codigo : '';
  })();
  const sugerido = codigo && padres.includes(codigo) ? codigo : tipo === 'medio' ? (hijos('1').find((c) => /dispon/i.test(c.nombre)) || {}).codigo
    : tipo === 'tarjeta' ? (hijos('2').find((c) => /tarjeta/i.test(c.nombre)) || {}).codigo
      : tipo === 'inversion' ? (hijos('1').find((c) => /invers/i.test(c.nombre)) || {}).codigo
        : tipo === 'bien' ? (grupoBienes() || { codigo: '+bienes' }).codigo
          : tipo === 'credito' ? (grupoCreditos() || { codigo: '+creditos' }).codigo : autoSugerido;
  const etiquetaPadre = (p) => p === '+bienes' ? NOMBRE_BIENES + ' (se crea ahora)' : p === '+creditos' ? NOMBRE_CREDITOS + ' (se crea ahora)' : p.startsWith('+auto:') ? (GRUPOS_AUTO[tipo] || []).find((g) => g.raiz === p.slice(6)).nombre + ' (se crea ahora)' : p === '1' ? 'Activo (nos deben / tenemos)' : p === '2' ? 'Pasivo (debemos)' : nombreCuenta(p);
  $('#cuenta-campo-padre').hidden = !padres.length;
  $('#cuenta-padre').innerHTML = padres.slice().sort((a, b) => compararNombres(etiquetaPadre(a), etiquetaPadre(b))).map((p) => `<option value="${p}"${p === sugerido ? ' selected' : ''}>${esc(etiquetaPadre(p))}</option>`).join('');
  const dlg = $('#dlg-cuenta');
  dlg.returnValue = '';
  dlg.showModal();
  if (opciones.nombre) $('#cuenta-nombre').value = opciones.nombre;
  setTimeout(() => $('#cuenta-nombre').focus(), 50);
  const ok = await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true }));
  if (!ok) return;
  const nombre = $('#cuenta-nombre').value.trim();
  if (!nombre) return;
  if (tipo === 'medio' && pareceTarjeta(nombre)) {
    const comoTarjeta = await pedir({
      titulo: '¿Es una tarjeta de crédito?',
      texto: `"${nombre}" parece una tarjeta de crédito. Las tarjetas van en Tarjetas (son deuda): así lo que compres con ella suma a lo que se debe y no baja la plata disponible. Si es una billetera o una tarjeta de débito, cancelá y queda como medio de pago.`,
      boton: 'Crearla como tarjeta',
    });
    if (comoTarjeta) return dialogoCuentaConNombre('tarjeta', nombre);
  }
  const datos = { nombre, cierre: $('#cuenta-cierre').value, vencimiento: $('#cuenta-venc').value };
  if (esGasto) datos.fijo = $('#cuenta-fijo').checked ? 'si' : '';
  if (admiteMoneda) datos.moneda = $('#cuenta-moneda').value;
  if (uso === 'bien') datos.vida = leerMonto($('#cuenta-vida').value) || '';
  if (!$('#cuenta-campo-clase').hidden) datos.clase = $('#cuenta-clase').value === '+nueva' ? '' : $('#cuenta-clase').value;
  if (editando) datos.codigo = editando.codigo;
  else {
    datos.padre = tipo === 'rubro-gasto' ? '5' : tipo === 'rubro-ingreso' ? '4' : tipo === 'grupo-activo' ? '1' : tipo === 'grupo-pasivo' ? '2' : tipo === 'sub' ? codigo : $('#cuenta-padre').value;
    if (String(datos.padre).startsWith('+auto:')) {
      const g = GRUPOS_AUTO[tipo].find((x) => x.raiz === datos.padre.slice(6));
      try {
        const r = await api('cuentaGuardar', { nombre: g.nombre, padre: g.raiz, uso: '' });
        datos.padre = r.codigo;
      } catch (e) { toast(e.message, true); return; }
    }
    if (datos.padre === '+bienes' || datos.padre === '+creditos') {
      try {
        const g = await api('cuentaGuardar', { nombre: datos.padre === '+bienes' ? NOMBRE_BIENES : NOMBRE_CREDITOS, padre: '1', uso: '' });
        datos.padre = g.codigo;
      } catch (e) { toast(e.message, true); return; }
    }
    const madre = cuenta(datos.padre);
    datos.uso = eligeUso ? $('#cuenta-uso').value : tipo === 'grupo-activo' || tipo === 'grupo-pasivo' ? '' : uso || (madre && madre.uso) || '';
    if (datos.uso === 'bien' && ((app.estado && app.estado.version) || 0) < 13) { toast('Para crear bienes hay que pegar el script nuevo de la planilla.', true); return; }
  }
  try {
    const r = await api('cuentaGuardar', datos);
    toast('Cuenta guardada ✓');
    await cargar();
    return (r && r.codigo) || '';
  } catch (e) { toast(e.message, true); }
}

/** "＋ Nuevo préstamo…" en el formulario: crea la cuenta del lado que corresponde (debemos o nos deben) y la deja elegida. */
async function nuevoPrestamoDesdeForm() {
  const sentido = $('#m-sentido').value;
  const raiz = sentido === 'dado' || sentido === 'cobro' ? '1' : '2';
  $('#m-prestamo').value = '';
  const concepto = $('#m-concepto').value.trim();
  const codigo = await dialogoCuenta('prestamo', null, { padre: raiz, nombre: concepto.slice(0, 60) });
  renderForm();
  if (codigo) { $('#m-prestamo').value = codigo; renderForm(); $('#btn-guardar').focus(); }
}

/**
 * La dirección y la clave familiar solo se ven con PIN, salvo que todavía no estén cargadas
 * o que la conexión no funcione (para poder corregirlas sin quedar trabados).
 */
function conexionBloqueada() {
  return !!(config.url && config.clave && app.estado) && !app.pin;
}

async function guardarConexion(e) {
  e.preventDefault();
  const bloqueada = conexionBloqueada();
  const url = bloqueada ? config.url : $('#cfg-url').value.trim();
  const clave = bloqueada ? config.clave : $('#cfg-clave').value.trim();
  const nombre = $('#cfg-nombre').value.trim();
  if (!nombre) { toast('Poné tu nombre: queda guardado en cada movimiento que cargues', true); $('#cfg-nombre').focus(); return; }
  if (url && !/^https?:\/\//.test(url)) { toast('La dirección tiene que empezar con https://', true); return; }
  config = Object.assign({}, config, { url, clave, nombre });
  guardarLS(LS_CONFIG, config);
  aplicarSesion();
  toast('Guardado. Conectando…');
  await cargar();
  if (app.estado) { toast('Conectado ✓'); irA('movimientos'); }
}

// ───────────────────────── Sesión: nombre y administración ─────────────────────────
// Como en Provista: no hay contraseñas por persona (la seguridad es la clave familiar del script);
// cada dispositivo guarda el nombre de quien lo usa y, con el PIN, entra como administración.

/** Muestra arriba a la derecha el nombre (con la inicial) y si está como administración. */
function aplicarSesion() {
  const nombre = (config.nombre || '').trim();
  $('#btn-sesion').hidden = !nombre;
  $('#sesion-nombre').textContent = nombre;
  $('#sesion-inicial').textContent = nombre ? nombre[0].toUpperCase() : '';
  $('#sesion-admin').hidden = !app.pin;
  $('#btn-sesion').setAttribute('aria-label', `Sesión de ${nombre}${app.pin ? ', administración' : ''}`);
}

function abrirSesion() {
  const sinNombre = !(config.nombre || '').trim();
  $('#sesion-titulo').textContent = sinNombre ? '¡Hola! ¿Quién usa este dispositivo?' : 'Tu sesión';
  $('#sesion-input').value = config.nombre || '';
  $('#sesion-x').hidden = sinNombre;
  $('#form-sesion button[type=submit]').textContent = sinNombre ? 'Entrar' : 'Guardar nombre';
  const conectado = !!(config.url && config.clave);
  $('#form-sesion-admin').hidden = sinNombre || !conectado;
  $('#sesion-salir-bloque').hidden = sinNombre;
  $('#sesion-admin-entrar').hidden = !!app.pin;
  $('#sesion-admin-activo').hidden = !app.pin;
  $('#sesion-pin').value = '';
  const dlg = $('#dlg-sesion');
  if (!dlg.open) dlg.showModal();
  setTimeout(() => $('#sesion-input').focus(), 50);
}

function guardarSesion(e) {
  e.preventDefault();
  const nombre = $('#sesion-input').value.trim();
  if (!nombre) { $('#sesion-input').focus(); return; }
  const eraNuevo = !(config.nombre || '').trim();
  config = Object.assign({}, config, { nombre });
  guardarLS(LS_CONFIG, config);
  $('#dlg-sesion').close();
  aplicarSesion();
  if (app.vista === 'ajustes') renderAjustes();
  toast(eraNuevo ? `¡Hola, ${nombre}!` : 'Nombre guardado ✓');
}

async function entrarAdminSesion(e) {
  e.preventDefault();
  const pin = $('#sesion-pin').value.trim();
  if (pin.length < 4) { toast('El PIN tiene al menos 4 caracteres', true); $('#sesion-pin').focus(); return; }
  try {
    const j = await api('adminEntrar', { pin });
    app.pin = pin;
    sessionStorage.setItem(SS_PIN, pin);
    if (app.estado) app.estado.hayPin = true;
    $('#dlg-sesion').close();
    aplicarSesion();
    render();
    toast(j.primeraVez ? 'PIN definido ✓ Guardalo bien.' : 'Entraste como administración ✓');
  } catch (err) { toast(err.message, true); }
}

function salirAdmin() {
  app.pin = '';
  sessionStorage.removeItem(SS_PIN);
  aplicarSesion();
  render();
  toast('Saliste de administración');
}

/** Salir: este dispositivo deja de estar a nombre de esta persona (la conexión queda; se pide el nombre de nuevo). */
async function salirSesion() {
  const ok = await pedir({ titulo: 'Salir', texto: `Este dispositivo deja de estar a nombre de ${config.nombre}. Lo cargado no se toca; la próxima persona pone su nombre. La conexión con la planilla queda igual.`, boton: 'Salir' });
  if (!ok) return;
  app.pin = '';
  sessionStorage.removeItem(SS_PIN);
  config = Object.assign({}, config, { nombre: '' });
  guardarLS(LS_CONFIG, config);
  aplicarSesion();
  render();
  abrirSesion();
}

async function entrarAdmin(e) {
  e.preventDefault();
  const pin = $('#pin').value.trim();
  const nuevo = $('#pin-nuevo').value.trim();
  try {
    const j = await api('adminEntrar', { pin, nuevo });
    app.pin = nuevo || pin;
    sessionStorage.setItem(SS_PIN, app.pin);
    $('#pin').value = '';
    $('#pin-nuevo').value = '';
    if (j.clave && !config.clave) { config.clave = j.clave; guardarLS(LS_CONFIG, config); }
    toast(j.primeraVez ? 'PIN definido ✓ Guardalo bien.' : j.cambiado ? 'PIN cambiado ✓' : 'Entraste como administración ✓');
    if (app.estado) app.estado.hayPin = true;
    renderAjustes();
    aplicarSesion();
  } catch (err) { toast(err.message, true); }
}

function linkInvitacion() {
  const datos = btoa(JSON.stringify({ u: config.url, c: config.clave }));
  return location.origin + location.pathname + '#conexion=' + encodeURIComponent(datos);
}

function leerInvitacion() {
  const m = location.hash.match(/conexion=([^&]+)/);
  if (!m) return false;
  history.replaceState(null, '', location.pathname);
  try {
    const d = JSON.parse(atob(decodeURIComponent(m[1])));
    config = Object.assign({}, config, { url: d.u, clave: d.c });
    guardarLS(LS_CONFIG, config);
    return true;
  } catch (e) {
    toast('El link de invitación no es válido', true);
    return false;
  }
}

async function copiarInvitacion() {
  const link = linkInvitacion();
  const texto = 'Abrí este link para usar Hogareña con nuestra planilla:';
  if (navigator.share) {
    try { await navigator.share({ title: 'Hogareña', text: texto, url: link }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(link); toast('Link copiado ✓'); } catch (e) { toast('No se pudo copiar el link', true); }
}

// ───────────────────────── Bienvenida ─────────────────────────

const IMP_SERV = ['Electricidad', 'Gas', 'Agua', 'Internet y TV', 'Inmobiliario provincial', 'Inmobiliario municipal', 'Seguro del hogar', 'Streaming'];

function rubrosSugeridos(p1, p2) {
  return {
    gasto: [
      ['Gtos Hogar', ['Supermercado', 'Verdulería', 'Carnicería', 'Panadería', 'Limpieza', 'Mantenimiento']],
      ['Imp-Serv', IMP_SERV],
      ['Transporte', ['Combustible', 'Peajes y estacionamiento', 'Transporte público', 'Mantenimiento auto']],
      ['Salud', ['Prepaga', 'Farmacia', 'Médicos']],
      ['Educación', ['Cuotas', 'Útiles', 'Cursos']],
      ['Varios', ['Ropa', 'Regalos', 'Salidas', 'Otros']],
      ['Intereses y comisiones', ['Intereses tarjeta', 'Impuestos y sellos', 'Comisiones bancarias']],
    ],
    ingreso: [
      ['Ingresos ' + p1, ['Sueldo', 'Aguinaldo', 'Otros']],
      ['Ingresos ' + p2, ['Sueldo', 'Aguinaldo', 'Otros']],
      ['Otros ingresos', ['Intereses', 'Reintegros', 'Varios']],
    ],
  };
}

const bien = { paso: 0, p1: '', p2: '', yo: '', rubros: null, medios: '', tarjetas: '', fecha: '', saldos: {} };
const PASOS = ['Ustedes', 'Rubros', 'Medios de pago', 'Saldos iniciales'];

/** La bienvenida se abre sola si el plan de cuentas solo tiene las cuentas base. */
function revisarBienvenida() {
  if (!app.estado || $('#dlg-bienvenida').open) return;
  const propias = cuentas().filter((c) => nivel(c.codigo) >= 2 && !['3.1', '4.9', '5.9'].includes(c.codigo));
  if (!propias.length) abrirBienvenida();
}

function abrirBienvenida() {
  bien.paso = 0;
  bien.p1 = bien.p1 || config.nombre || 'Persona 1';
  bien.p2 = bien.p2 || 'Persona 2';
  bien.yo = config.nombre || bien.p1;
  bien.fecha = bien.fecha || hoyIso().slice(0, 7) + '-01';
  renderBienvenida();
  $('#dlg-bienvenida').showModal();
}

function leerPasoBienvenida() {
  const v = (id) => { const el = $(id); return el ? el.value.trim() : ''; };
  if (bien.paso === 0) {
    bien.p1 = v('#b-p1') || 'Persona 1';
    bien.p2 = v('#b-p2') || 'Persona 2';
    bien.yo = v('#b-yo') || bien.p1;
  }
  if (bien.paso === 1) {
    bien.rubros.forEach((r, i) => {
      r.usar = $(`#b-r${i}`).checked;
      r.cats = $(`#b-c${i}`).value.split(/\n|,/).map((s) => s.trim()).filter(Boolean);
    });
  }
  if (bien.paso === 2) {
    bien.medios = $('#b-medios').value;
    bien.tarjetas = $('#b-tarjetas').value;
  }
  if (bien.paso === 3) {
    bien.fecha = v('#b-fecha') || bien.fecha;
    $$('#paso-cuerpo [data-saldo]').forEach((inp) => { bien.saldos[inp.dataset.saldo] = inp.value; });
  }
}

const lineasTexto = (t) => String(t || '').split(/\n|,/).map((s) => s.trim()).filter(Boolean);

function renderBienvenida() {
  $('#pasos').innerHTML = PASOS.map((p, i) => `<li class="${i === bien.paso ? 'actual' : i < bien.paso ? 'hecho' : ''}">${p}</li>`).join('');
  const cuerpo = $('#paso-cuerpo');
  if (bien.paso === 0) {
    cuerpo.innerHTML = `<p>Hogareña es para las dos personas de la casa. Los nombres se usan para los rubros de ingresos y las cuentas de cada una.</p>
      <div class="dos"><label>Primera persona<input id="b-p1" value="${esc(bien.p1)}" maxlength="20"></label><label>Segunda persona<input id="b-p2" value="${esc(bien.p2)}" maxlength="20"></label></div>
      <label>¿Quién usa este dispositivo?<input id="b-yo" value="${esc(bien.yo)}" maxlength="40"></label>`;
  }
  if (bien.paso === 1) {
    if (!bien.rubros) {
      const s = rubrosSugeridos(bien.p1, bien.p2);
      bien.rubros = s.gasto.map(([n, c]) => ({ nombre: n, cats: c, raiz: '5', usar: true }))
        .concat(s.ingreso.map(([n, c]) => ({ nombre: n, cats: c, raiz: '4', usar: true })));
    }
    cuerpo.innerHTML = '<p>Rubros sugeridos con sus categorías (una por renglón). Destildá los que no usen y editá las categorías a gusto.</p>'
      + bien.rubros.map((r, i) => `${i === 0 ? '<b>Gastos</b>' : r.raiz === '4' && bien.rubros[i - 1].raiz === '5' ? '<b>Ingresos</b>' : ''}
        <div class="rubro-sug"><label><input type="checkbox" id="b-r${i}" ${r.usar ? 'checked' : ''}> ${esc(r.nombre)}</label>
        <textarea id="b-c${i}" aria-label="Categorías de ${esc(r.nombre)}">${esc(r.cats.join('\n'))}</textarea></div>`).join('');
  }
  if (bien.paso === 2) {
    if (!bien.medios) bien.medios = ['Efectivo', 'Cta. Banco ' + bien.p1, 'Cta. Banco ' + bien.p2, 'Mercado Pago'].join('\n');
    if (!bien.tarjetas) bien.tarjetas = ['Visa ' + bien.p1, 'Mastercard ' + bien.p2].join('\n');
    cuerpo.innerHTML = `<p>¿Con qué pagan y dónde tienen la plata? Uno por renglón. Los días de cierre y vencimiento de las tarjetas se cargan después en Ajustes.</p>
      <label>Medios de pago (efectivo, bancos, billeteras)<textarea id="b-medios" rows="5">${esc(bien.medios)}</textarea></label>
      <label>Tarjetas de crédito<textarea id="b-tarjetas" rows="3">${esc(bien.tarjetas)}</textarea></label>`;
    $$('#paso-cuerpo textarea').forEach((t) => { t.style.cssText = 'border:1px solid var(--borde-fuerte);border-radius:8px;padding:8px;font:inherit;color:var(--texto);background:var(--tarjeta)'; });
  }
  if (bien.paso === 3) {
    if (app.estado.apertura) {
      cuerpo.innerHTML = '<p>Ya hay un asiento de apertura cargado. Para corregirlo, borralo desde Movimientos (con el PIN) y volvé a abrir la bienvenida.</p>';
    } else {
      const fila = (n, tipo) => `<div class="fila-saldo-ini"><span>${esc(n)}${tipo === 't' ? ' <span class="etiqueta">deuda</span>' : ''}</span><input inputmode="decimal" data-saldo="${tipo}:${esc(n)}" value="${esc(bien.saldos[tipo + ':' + n] || '')}" placeholder="$ 0,00"></div>`;
      cuerpo.innerHTML = `<p>¿Cuánto hay hoy en cada cuenta y cuánto se debe de cada tarjeta? Con esto se arma el asiento de apertura. Si no saben, déjenlo en blanco y lo ajustan después con un arqueo.</p>
        <label>Fecha de apertura<input id="b-fecha" type="date" value="${esc(bien.fecha)}"></label>
        ${lineasTexto(bien.medios).map((n) => fila(n, 'm')).join('')}${lineasTexto(bien.tarjetas).map((n) => fila(n, 't')).join('')}`;
    }
  }
  $('#paso-atras').hidden = bien.paso === 0;
  $('#paso-sig').textContent = bien.paso === PASOS.length - 1 ? 'Terminar' : 'Siguiente';
}

/** Abre el alta de una cuenta con el nombre ya escrito. */
function dialogoCuentaConNombre(tipo, nombre) {
  setTimeout(() => { $('#cuenta-nombre').value = nombre; }, 0);
  return dialogoCuenta(tipo);
}

async function pasoSiguiente() {
  leerPasoBienvenida();
  if (bien.paso === 2) {
    // Tarjetas de crédito escritas entre los medios de pago: se ofrece pasarlas a Tarjetas.
    const medios = lineasTexto(bien.medios);
    const dudosas = medios.filter(pareceTarjeta);
    if (dudosas.length) {
      const mover = await pedir({
        titulo: '¿Son tarjetas de crédito?',
        texto: `Entre los medios de pago hay nombres que parecen tarjetas de crédito: ${dudosas.join(', ')}. Las tarjetas van en su propia lista (son deuda). Si son de débito o billeteras, dejalas donde están.`,
        boton: 'Pasarlas a Tarjetas',
      });
      if (mover) {
        bien.medios = medios.filter((n) => !dudosas.includes(n)).join('\n');
        bien.tarjetas = lineasTexto(bien.tarjetas).concat(dudosas).join('\n');
        renderBienvenida();
        return;
      }
    }
  }
  if (bien.paso < PASOS.length - 1) {
    if (bien.paso === 0 && bien.rubros) {
      // Si cambiaron los nombres, se actualizan los rubros de ingresos sugeridos.
      bien.rubros.filter((r) => r.raiz === '4').forEach((r, i) => { if (i < 2) r.nombre = 'Ingresos ' + (i === 0 ? bien.p1 : bien.p2); });
    }
    bien.paso++;
    renderBienvenida();
    return;
  }
  await terminarBienvenida();
}

async function terminarBienvenida() {
  const boton = $('#paso-sig');
  boton.disabled = true;
  boton.textContent = 'Creando cuentas…';
  config.nombre = bien.yo;
  guardarLS(LS_CONFIG, config);
  const lista = [];
  bien.rubros.filter((r) => r.usar).forEach((r, i) => {
    const ref = 'r' + i;
    lista.push({ ref, padre: r.raiz, nombre: r.nombre });
    r.cats.forEach((c) => lista.push({ padre: ref, nombre: c }));
  });
  const medNombres = lineasTexto(bien.medios);
  const tarNombres = lineasTexto(bien.tarjetas);
  if (medNombres.length) {
    lista.push({ ref: 'disp', padre: '1', nombre: 'Disponibilidades' });
    medNombres.forEach((n, i) => lista.push({ ref: 'm:' + n, padre: 'disp', nombre: n, uso: 'medio' }));
  }
  if (tarNombres.length) {
    lista.push({ ref: 'tarj', padre: '2', nombre: 'Tarjetas de crédito' });
    tarNombres.forEach((n) => lista.push({ ref: 't:' + n, padre: 'tarj', nombre: n, uso: 'tarjeta' }));
  }
  try {
    const j = await api('cuentasCrear', { cuentas: lista });
    if (!app.estado.apertura) {
      const saldos = Object.keys(bien.saldos).filter((k) => leerMonto(bien.saldos[k]) && j.refs[k])
        .map((k) => ({ cuenta: j.refs[k], monto: leerMonto(bien.saldos[k]) }));
      const lineas = C.lineasApertura(saldos);
      if (lineas.length >= 2) {
        boton.textContent = 'Cargando la apertura…';
        await api('asientoGuardar', { id: nuevoId(), fecha: bien.fecha, concepto: 'Asiento de apertura', tipo: 'apertura', lineas, origen: 'sistema', pin: app.pin });
      }
    }
    $('#dlg-bienvenida').close();
    toast('¡Listo! Ya pueden cargar movimientos.');
    await cargar();
    irA('movimientos');
  } catch (e) {
    toast(e.message, true);
  } finally {
    boton.disabled = false;
    renderBienvenida();
  }
}

// ───────────────────────── Eventos ─────────────────────────

function conectarEventos() {
  $$('[data-vista]').forEach((b) => b.addEventListener('click', () => irA(b.dataset.vista)));
  // Es un enlace de verdad: con Ctrl, Shift o el botón del medio se abre en otra pestaña, como cualquiera.
  $('#ir-inicio').addEventListener('click', (e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); irAlInicio(); });
  $('#mes-ant').addEventListener('click', () => (enAnio() ? verAnio(Number(app.anio.anio) - 1) : cambiarMes(C.mesAnterior(app.mes))));
  $('#mes-boton').addEventListener('click', () => ($('#selector-meses').hidden ? abrirSelectorMes() : cerrarSelectorMes()));
  $('#sm-anio-ant').addEventListener('click', () => { app.smAnio--; renderSelectorMes(); });
  $('#sm-anio-sig').addEventListener('click', () => { app.smAnio++; renderSelectorMes(); });
  $('#sm-hoy').addEventListener('click', () => { cerrarSelectorMes(); cambiarMes(hoyIso().slice(0, 7)); });
  $('#sm-todo-anio').addEventListener('click', () => { const a = app.smAnio; cerrarSelectorMes(); verAnio(a); });
  $('#btn-salir-anio').addEventListener('click', salirDeAnio);
  $('#sm-grilla').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sm-mes]');
    if (b) { cerrarSelectorMes(); if (b.dataset.smMes !== app.mes) cambiarMes(b.dataset.smMes); }
  });
  $('#sm-grilla').addEventListener('keydown', (e) => {
    const paso = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 }[e.key];
    if (!paso) return;
    e.preventDefault();
    const bs = $$('#sm-grilla [data-sm-mes]');
    const i = bs.indexOf(document.activeElement);
    const j = i + paso;
    if (j < 0) { app.smAnio--; renderSelectorMes(); $$('#sm-grilla [data-sm-mes]')[j + 12].focus(); return; }
    if (j > 11) { app.smAnio++; renderSelectorMes(); $$('#sm-grilla [data-sm-mes]')[j - 12].focus(); return; }
    bs[j].focus();
  });
  document.addEventListener('click', (e) => {
    if (!$('#selector-meses').hidden && !e.target.closest('#selector-meses, #mes-boton')) cerrarSelectorMes();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#selector-meses').hidden) { cerrarSelectorMes(); $('#mes-boton').focus(); return; }
    // Alt + ← / → cambian de mes (en la PC), salvo mientras se escribe en un campo.
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.target.closest('input, textarea, select, [contenteditable]')) {
      e.preventDefault();
      cambiarMes(e.key === 'ArrowLeft' ? C.mesAnterior(app.mes) : C.mesSiguiente(app.mes));
    }
  });
  $('#mes-sig').addEventListener('click', () => (enAnio() ? verAnio(Number(app.anio.anio) + 1) : cambiarMes(C.mesSiguiente(app.mes))));
  document.addEventListener('click', (e) => {
    // Cerrar y Cancelar de los diálogos: son type="button" para que Enter active el botón de aceptar.
    const cerrar = e.target.closest('[data-cerrar]');
    if (cerrar) { const d = cerrar.closest('dialog'); d.returnValue = ''; d.close(); return; }
    const ir = e.target.closest('[data-ir]');
    if (ir) irA(ir.dataset.ir);
    const q = e.target.closest('[data-quitar]');
    if (q) quitarFiltro(q.dataset.quitar);
  });

  // Movimientos
  $$('#v-movimientos [data-sub]').forEach((b) => b.addEventListener('click', () => { if (b.dataset.sub === 'apagar' && app.sub !== 'apagar' && typeof entrarAPagar === 'function') entrarAPagar(); app.sub = b.dataset.sub; renderMovimientos(); }));
  $('#filtros').addEventListener('submit', aplicarFiltros);
  // Filtros al instante, como en A pagar (2.29.6, unificado por pedido de la usuaria): sin botón Buscar.
  $('#filtros').addEventListener('change', (e) => { if (e.target.matches('select')) aplicarFiltros(); });
  $('#btn-filtros').addEventListener('click', () => {
    const abiertos = $('#filtros').classList.toggle('abiertos');
    $('#btn-filtros').setAttribute('aria-expanded', String(abiertos));
  });
  $('#f-buscar').addEventListener('input', () => { clearTimeout(app.filtroT); app.filtroT = setTimeout(aplicarFiltros, 300); });
  $('#f-rubro').addEventListener('change', () => {
    const r = $('#f-rubro').value;
    const cats = r ? hojas(r, true).filter((c) => c.codigo !== r) : categoriasGasto().concat(categoriasIngreso());
    $('#f-categoria').innerHTML = opcionesAgrupadas(cats, '', 'Todas las categorías');
  });
  $('#btn-csv').addEventListener('click', abrirDescargar);
  $('#btn-descartar-precarga').addEventListener('click', () => { limpiarForm(false); toast('Descartado: no se guardó nada.'); });
  $('#form-descargar').addEventListener('submit', descargarAsientos);
  document.querySelectorAll('input[name="dsc-que"]').forEach((r) => r.addEventListener('change', formaDescargar));
  $('#atajos').addEventListener('click', (e) => { const b = e.target.closest('[data-atajo]'); if (b) usarAtajo(b.dataset.atajo); });

  $$('#tipos button').forEach((b) => b.addEventListener('click', () => {
    if (app.editando && app.editando.tipo !== b.dataset.tipo) { toast('Para cambiar el tipo, borrá el movimiento y cargalo de nuevo', true); return; }
    app.tipo = b.dataset.tipo;
    const ult = leerLS(LS_ULTIMOS, {})[app.tipo];
    renderForm();
    if (ult && ult.medio && [...$('#m-medio').options].some((o) => o.value === ult.medio) && !$('#m-medio').value) $('#m-medio').value = ult.medio;
    actualizarPrevia();
  }));
  $('#form-mov').addEventListener('submit', (e) => { e.preventDefault(); guardarMovimiento(false); });
  $('#btn-guardar-otro').addEventListener('click', () => guardarMovimiento(true));
  $('#btn-cancelar-edicion').addEventListener('click', cancelarEdicion);
  $('#cerrar-form').addEventListener('click', () => { if (app.editando) cancelarEdicion(); else cerrarFormCelular(); });
  $('#btn-atajo').addEventListener('click', guardarAtajo);
  $('#m-concepto').addEventListener('change', completarConcepto);
  $('#m-sentido').addEventListener('change', renderForm);
  $('#m-prestamo').addEventListener('change', () => { if ($('#m-prestamo').value === '__nuevo') nuevoPrestamoDesdeForm(); });
  $('#m-categoria').addEventListener('change', renderForm);
  $('#m-medio').addEventListener('change', () => { if (app.tipo === 'prestamo') renderForm(); });
  $('#form-mov').addEventListener('input', actualizarPrevia);
  $('#form-mov').addEventListener('change', (e) => { if (e.target.tagName === 'SELECT') actualizarMonedaForm(); actualizarPrevia(); });
  // Al salir de cualquier campo de importe, se muestra con dos decimales (1500 → 1.500,00).
  document.addEventListener('focusout', (e) => {
    const el = e.target;
    if (el.tagName !== 'INPUT' || el.inputMode !== 'decimal' || !el.value.trim()) return;
    if (/^\s*=/.test(el.value) && !isFinite(calcularMonto(el.value))) { toast(`No entendí la cuenta "${el.value.trim()}": usá números con + − * / y paréntesis, por ejemplo =1.500+2.300,50`, true); return; }
    const v = leerMonto(el.value);
    if (v) { el.value = formato.format(v); el.dispatchEvent(new Event('input', { bubbles: true })); }
  });

  $('#lista-mov').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    if (e.target.closest('[data-borrar]')) return borrar(tr.dataset.id);
    if (e.target.closest('[data-anular]')) return anular(tr.dataset.id);
    if (e.target.closest('[data-editar]') || esCelular()) return editar(tr.dataset.id);
  });
  $('#btn-mayor-todo').addEventListener('click', alternarMayorTodo);
  $('#btn-fijos-todo').addEventListener('click', alternarFijosTodo);
  $('#btn-rubros-todo').addEventListener('click', alternarRubrosTodo);
  $('#ind-categorias').addEventListener('toggle', actualizarBotonRubros, true);
  $('#btn-prest-todo').addEventListener('click', alternarPrestamosTodo);
  $('#ind-prestamos').addEventListener('toggle', (e) => { if (e.target.matches('.prest-tarjeta')) actualizarBotonPrestamos(); }, true);
  $('#ind-fijos').addEventListener('toggle', actualizarBotonFijos, true); // toggle no sube: se escucha en la captura
  $('#lista-diario').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    if (e.target.closest('[data-borrar]')) return borrar(tr.dataset.id);
    if (e.target.closest('[data-anular]')) return anular(tr.dataset.id);
  });
  $('#lista-mov').addEventListener('dblclick', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr && !tr.classList.contains('fila-edit')) editar(tr.dataset.id); });
  conectarGrilla();

  $('#mayor-buscar').addEventListener('input', renderMayor);
  $('#mayor-lista').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mayor]');
    if (!b) return;
    app.mayorCuenta = b.dataset.mayor;
    renderMayor();
    // En el celular la lista queda arriba: se baja sola hasta los movimientos de la cuenta elegida.
    if (matchMedia('(max-width: 760px)').matches) $('.mayor-detalle').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#lista-mayor').addEventListener('change', async (e) => {
    const c = e.target.closest('[data-conciliar]');
    if (!c) return;
    try { await api('conciliar', { id: c.dataset.conciliar, linea: Number(c.dataset.linea), valor: c.checked }); renderMayor(); } catch (err) { toast(err.message, true); }
  });

  $('#fab-nuevo').addEventListener('click', nuevoMovimiento);
  $('#btn-abrir-form').addEventListener('click', alternarForm);
  $('#btn-ticket-barra').addEventListener('click', cargarTicket);
  $('#btn-dictar-barra').addEventListener('click', abrirVoz);
  $('#fab-voz').addEventListener('click', abrirVoz);
  $('#btn-dictar').addEventListener('click', abrirVoz);
  $('#btn-ticket').addEventListener('click', cargarTicket);
  $('#m-montoorig').addEventListener('input', recalcularPesos);
  $('#m-cotiz').addEventListener('input', (e) => { delete e.target.dataset.auto; recalcularPesos(); });
  $('#m-montoorig').addEventListener('focusout', recalcularPesos);
  $('#m-cotiz').addEventListener('focusout', recalcularPesos);
  $('#cfg-cotizacion').addEventListener('change', () => { $('#cfg-manual').hidden = $('#cfg-cotizacion').value !== 'manual'; });
  $('#btn-cotiz-guardar').addEventListener('click', guardarCotizacion);
  $('#btn-cotiz-actualizar').addEventListener('click', () => actualizarCotizaciones(true));
  $('#fab-ticket').addEventListener('click', cargarTicket);
  $('#voz-mic').addEventListener('click', escuchar);
  $('#voz-usar').addEventListener('click', usarVoz);
  $('#dlg-voz').addEventListener('close', () => { if (escucha) escucha.parar(); });

  // Balance
  $('#btn-bal-opciones').addEventListener('click', (e) => {
    const abiertos = $('#bal-controles').classList.toggle('abiertos');
    e.currentTarget.setAttribute('aria-expanded', String(abiertos));
  });
  $$('#balance-rango button').forEach((b) => b.addEventListener('click', () => { app.balanceMeses = Number(b.dataset.meses); renderBalance(); }));
  $('#btn-balance-ceros').addEventListener('click', () => {
    app.balanceCeros = !app.balanceCeros;
    localStorage.setItem('hog.balanceCeros', app.balanceCeros ? '1' : '0');
    renderBalance();
  });
  $('#btn-saldos-ceros').addEventListener('click', () => {
    app.saldosCeros = !app.saldosCeros;
    localStorage.setItem('hog.saldosCeros', app.saldosCeros ? '1' : '0');
    renderSaldos();
  });
  $$('#balance-cuotas button').forEach((b) => b.addEventListener('click', () => {
    app.balanceCuotas = b.dataset.cuotas === '1';
    localStorage.setItem('hog.balanceCuotas', app.balanceCuotas ? '1' : '0');
    renderBalance();
  }));
  $$('#balance-real button').forEach((b) => b.addEventListener('click', () => { app.balanceReal = b.dataset.real === '1'; renderBalance(); }));
  $('#btn-ipc-actualizar').addEventListener('click', () => actualizarInflacion(true));
  $('#btn-ipc-guardar').addEventListener('click', guardarIpcManual);
  $('#tabla-balance').addEventListener('click', (e) => {
    const td = e.target.closest('[data-rubro]');
    if (td) irAMovimientosFiltrados(td.dataset.rubro, td.dataset.mes || app.mes);
  });
  $('#btn-cerrar-mes').addEventListener('click', () => cerrarOReabrirMes());
  $('#btn-ejercicio').addEventListener('click', () => cerrarOReabrirEjercicio());
  $('#btn-arqueo').addEventListener('click', abrirArqueo);
  $('#btn-revaluar').addEventListener('click', abrirRevaluar);
  $('#tarjetas-lista').addEventListener('click', (e) => { const b = e.target.closest('[data-pagar-resumen]'); if (b) pagarResumen(b.dataset.pagarResumen, b.dataset.mes); });
  $('#ind-inversiones').addEventListener('click', (e) => { const b = e.target.closest('[data-valuar]'); if (b) valuarInversion(b.dataset.valuar); });
  $('#form-revaluar').addEventListener('submit', confirmarRevaluar);
  $('#form-revaluar').addEventListener('input', previaRevaluar);
  $('#btn-presupuesto').addEventListener('click', abrirPresupuesto);
  $('#form-resumenes').addEventListener('submit', guardarFechasResumenes);
  $('#form-cronograma').addEventListener('submit', guardarCronograma);
  $('#form-cronograma').addEventListener('input', previaCronograma);
  $('#cro-armar').addEventListener('click', armarCronograma);
  $('#cro-mas').addEventListener('click', () => {
    const filas = leerCronograma();
    const ult = filas[filas.length - 1];
    filaCronograma(ult && ult.vencimiento ? sumarMeses(ult.vencimiento, 1) : '', ult ? ult.monto : 0);
    previaCronograma();
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cronograma]');
    if (b) { cerrarMenuCuenta(); abrirCronograma(b.dataset.cronograma); }
    const p = e.target.closest('[data-pagar-cuota]');
    if (p) pagarCuota(p.dataset.pagarCuota);
    const pm = e.target.closest('[data-prest-movs]');
    if (pm) abrirMovsPrestamo(pm.dataset.prestMovs);
  });
  $('#pm-lista').addEventListener('click', (e) => {
    const t = e.target.closest('tr[data-id]');
    if (!t) return;
    if (e.target.closest('[data-pm-editar]')) editarDePrestamo(t.dataset.id, t.dataset.mes);
    else if (e.target.closest('[data-pm-borrar]')) borrarDePrestamo(t.dataset.id);
  });
  $('#pm-borrar-todo').addEventListener('click', borrarTodoPrestamo);
  $('#pm-cronograma').addEventListener('click', () => { const c = app.pmCuenta; $('#dlg-prest-movs').close(); abrirCronograma(c); });
  $('#pm-cargar').addEventListener('click', cargarPrestamoDeNuevo);
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fechas-tarj]');
    if (b) { cerrarMenuCuenta(); abrirFechasResumenes(b.dataset.fechasTarj); }
  });
  $('#pres-copiar').addEventListener('click', copiarPresupuestoAnterior);
  $('#form-presupuesto').addEventListener('submit', guardarPresupuesto);
  $('#lista-arqueo').addEventListener('input', (e) => { const tr = e.target.closest('tr'); if (tr) actualizarArqueo(tr); });
  $('#lista-arqueo').addEventListener('click', (e) => { const tr = e.target.closest('tr'); if (e.target.closest('.arq-ajustar')) ajustarArqueo(tr); else if (e.target.closest('.arq-inicial')) arqueoASaldoInicial(tr); });

  // Ajustes
  $('#form-conexion').addEventListener('submit', guardarConexion);
  $('#form-pin').addEventListener('submit', entrarAdmin);
  $('#btn-salir-admin').addEventListener('click', salirAdmin);
  $('#btn-sesion').addEventListener('click', abrirSesion);
  $('#form-sesion').addEventListener('submit', guardarSesion);
  $('#form-sesion-admin').addEventListener('submit', entrarAdminSesion);
  $('#btn-sesion-salir-admin').addEventListener('click', () => { salirAdmin(); $('#dlg-sesion').close(); });
  $('#btn-sesion-salir').addEventListener('click', salirSesion);
  // Sin nombre no se puede seguir: el diálogo no se cierra con Esc.
  $('#dlg-sesion').addEventListener('cancel', (e) => { if (!(config.nombre || '').trim()) e.preventDefault(); });
  $('#btn-invitar').addEventListener('click', copiarInvitacion);
  $('#aj-cuentas').addEventListener('click', (e) => {
    const or = e.target.closest('[data-orden]');
    if (or) { guardarLS(LS_ORDEN, or.dataset.orden); render(); }
    const mv = e.target.closest('[data-mover]');
    if (mv) moverCuenta(mv.dataset.mover, Number(mv.dataset.dir));
    const el = e.target.closest('[data-eliminar]');
    if (el) eliminarCuenta(el.dataset.eliminar);
    const nb = e.target.closest('[data-baja]');
    if (nb) bajaCuenta(nb.dataset.baja);
    const ag = e.target.closest('[data-agrupar]');
    if (ag) agruparCuenta(ag.dataset.agrupar);
    const rc = e.target.closest('[data-recodificar]');
    if (rc) recodificarCuenta(rc.dataset.recodificar);
    const pl = e.target.closest('[data-plegar]');
    if (pl) {
      const cod = pl.dataset.plegar;
      gruposAbiertos = gruposAbiertos.includes(cod) ? gruposAbiertos.filter((x) => x !== cod) : gruposAbiertos.concat(cod);
      renderClasificadores();
      const b = $(`[data-plegar="${cod}"]`);
      if (b) b.focus();
      return;
    }
    const todo = e.target.closest('[data-plan-todo]');
    if (todo) {
      const abrir = todo.dataset.planTodo === 'expandir';
      if (abrir) expandirPlan(); else contraerPlan();
      renderClasificadores();
      return;
    }
    const nv = e.target.closest('[data-nueva]');
    if (nv) dialogoCuenta(nv.dataset.nueva, nv.dataset.padre);
    const mc = e.target.closest('[data-menu-cuenta]');
    if (mc) { abrirMenuCuenta(mc); return; }
    if (e.target.closest('#menu-cuenta button')) cerrarMenuCuenta();
    const s = e.target.closest('[data-sub-cuenta]');
    if (s) dialogoCuenta('sub', s.dataset.subCuenta);
    const ed = e.target.closest('[data-editar-cuenta]');
    if (ed) dialogoCuenta('editar', ed.dataset.editarCuenta);
  });
  $('#aj-conexion').open = !(config.url && config.clave);
  $('#buscar-cuenta').addEventListener('input', (e) => { buscarCuenta = e.target.value; renderClasificadores(); });
  $('#ver-bajas').addEventListener('change', (e) => {
    guardarLS(LS_VER_BAJAS, e.target.checked);
    // 2.37.1: el plan arranca contraído, así que las dadas de baja quedaban adentro de cajas y grupos plegados
    // y parecía que el interruptor no hacía nada. Al prenderlo se abre el camino hasta cada una.
    if (e.target.checked) {
      const bajas = cuentas().filter((c) => !activaSola(c) && c.codigo !== '4.9' && c.codigo !== '5.9');
      if (!bajas.length) toast('No hay cuentas dadas de baja.');
      bajas.forEach((c) => {
        const partes = c.codigo.split('.');
        planCerradas = planCerradas.filter((r) => r !== partes[0]);
        for (let i = 1; i < partes.length; i++) {
          const madre = partes.slice(0, i).join('.');
          if (i > 1 && !gruposAbiertos.includes(madre)) gruposAbiertos.push(madre);
        }
      });
      if (bajas.length) toast(`${bajas.length} ${bajas.length === 1 ? 'cuenta dada de baja' : 'cuentas dadas de baja'}, con la etiqueta "de baja".`);
    }
    renderClasificadores();
  });
  // Plegar o desplegar una caja del plan de cuentas se recuerda en el dispositivo (sin búsqueda activa).
  $('#clasificadores').addEventListener('toggle', (e) => {
    const d = e.target.closest('details[data-raiz]');
    if (!d || buscarCuenta.trim()) return;
    planCerradas = planCerradas.filter((r) => r !== d.dataset.raiz);
    if (!d.open) planCerradas.push(d.dataset.raiz);
    actualizarBotonPlan();
  }, true);
  document.addEventListener('click', (e) => { if (!e.target.closest('#menu-cuenta, [data-menu-cuenta]')) cerrarMenuCuenta(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || $('#menu-cuenta').hidden) return;
    const b = $(`[data-menu-cuenta="${$('#menu-cuenta').dataset.cuenta}"]`);
    cerrarMenuCuenta();
    if (b) b.focus();
  });
  $('#lista-atajos').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-borrar-atajo]');
    if (!b) return;
    try { await api('atajoBorrar', { id: b.dataset.borrarAtajo }); renderAjustes(); renderAtajos(); toast('Atajo borrado'); } catch (err) { toast(err.message, true); }
  });
  $('#lista-cierres').addEventListener('click', (e) => { const b = e.target.closest('[data-cierre]'); if (b) cerrarOReabrirMes(b.dataset.cierre); });
  $('#btn-respaldar').addEventListener('click', async () => {
    try { const j = await api('respaldar'); toast('Respaldo creado en Drive: ' + j.respaldo); } catch (err) { toast(err.message, true); }
  });
  $('#btn-csv-todo').addEventListener('click', abrirDescargar);
  $('#btn-bienvenida').addEventListener('click', () => { if (app.estado) abrirBienvenida(); else toast('Primero completá la conexión', true); });

  // Bienvenida
  $('#paso-sig').addEventListener('click', pasoSiguiente);
  // En la bienvenida, Enter en un campo de una línea pasa al paso siguiente.
  $('#paso-cuerpo').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); if (!$('#paso-sig').disabled) pasoSiguiente(); }
  });
  $('#form-bienvenida').addEventListener('submit', (e) => e.preventDefault());
  $('#paso-atras').addEventListener('click', () => { leerPasoBienvenida(); bien.paso = Math.max(0, bien.paso - 1); renderBienvenida(); });

  // Teclado: N nuevo, / buscar, Ctrl+Z deshacer.
  document.addEventListener('keydown', (e) => {
    const enCampo = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || document.querySelector('dialog[open]');
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !enCampo && app.deshacer) { e.preventDefault(); deshacer(); return; }
    if (enCampo || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'n' || e.key === 'N') { e.preventDefault(); nuevoMovimiento(); }
    if (e.key === '/') { e.preventDefault(); if (app.vista !== 'movimientos') irA('movimientos'); $('#f-buscar').focus(); }
  });
  $('#form-mov').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    if (app.editando) cancelarEdicion(); else cerrarFormCelular();
  });

  window.addEventListener('online', () => { marcarRed(true); if (cola.length) enviarCola(); else cargar(true); });
  window.addEventListener('offline', () => marcarRed(false));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') cargar(true); });
}

function iniciar() {
  $('#version').textContent = 'Hogareña ' + VERSION;
  conectarEventos();
  leerInvitacion();
  desdeCache(app.mes);
  render();
  actualizarRed();
  aplicarSesion();
  if (!config.url || !config.clave) irA('ajustes');
  else if (!config.nombre) { abrirSesion(); cargar(true); }
  else cargar(true);
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

document.addEventListener('DOMContentLoaded', iniciar);
