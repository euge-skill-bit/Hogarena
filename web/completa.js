/*
 * Hogareña · Contabilidad completa (desde 2.17.0, pedido de la usuaria con criterio de estudio).
 * Se carga después de app.js y usa sus funciones (cuentas, api, pedir, plata…).
 *   - Saldo inicial de una cuenta que se empieza a registrar después de la apertura.
 *   - Amortización de bienes de uso (lineal, mes de alta completo) contra la amortización acumulada.
 *   - Balance de sumas y saldos.
 */
'use strict';

// ───────────────────────── Saldo inicial de una cuenta ─────────────────────────

/** Cuentas patrimoniales imputables a las que se les puede cargar saldo inicial. */
function puedeSaldoInicial(c) {
  const t = C.tipoDe(c.codigo);
  // 2.46.2: también la amortización acumulada (regularizadora), para cargar lo amortizado antes de empezar a registrar.
  return (t === 'activo' || t === 'pasivo') && esHoja(c.codigo) && activaSola(c);
}

/**
 * Asiento de apertura parcial para una cuenta: activo → cuenta (D) / 3.1 Saldos iniciales (H); pasivo, al revés.
 * Con un saldo al revés del normal (un descubierto, un crédito a favor) se carga con signo menos.
 */
async function abrirSaldoInicial(codigo) {
  const c = cuenta(codigo);
  if (!c) return;
  // Una regularizadora del activo tiene saldo acreedor, como un pasivo: lo amortizado va al Haber.
  const reg = !!c.regulariza;
  const pasivo = C.tipoDe(codigo) === 'pasivo' || reg;
  const dlg = $('#dlg-saldo-ini');
  $('#si-titulo').textContent = 'Saldo inicial de ' + c.nombre;
  $('#si-nota').textContent = reg ? `Lo amortizado del bien desde que se compró hasta el día que empezaste a registrar (valor de origen ÷ vida útil × meses de uso). Se carga un asiento de apertura: 3.1 Saldos iniciales (D) / ${c.nombre} (H).` : `Para una cuenta que ya tenía ${pasivo ? 'deuda' : 'saldo'} el día que empezaste a registrarla. Se carga un asiento de apertura: ${pasivo ? '3.1 Saldos iniciales (D) / ' + c.nombre + ' (H)' : c.nombre + ' (D) / 3.1 Saldos iniciales (H)'}. Si el saldo era al revés (un descubierto, un saldo a favor), ponelo con signo menos.`;
  $('#si-lbl-monto').textContent = reg ? 'Amortización acumulada, en pesos' : pasivo ? 'Lo que se debía, en pesos' : 'Saldo en pesos';
  $('#si-fecha').value = app.mes + '-01';
  $('#si-monto').value = '';
  $('#si-orig').value = '';
  const mon = c.moneda || '';
  $('#si-campo-orig').hidden = !mon;
  $('#si-campo-cotiz').hidden = !mon;
  $('#si-monto').readOnly = !!mon;
  if (mon) {
    $('#si-lbl-orig').textContent = `Saldo en ${SIMBOLO[mon] || mon}`;
    const q = cotizacionHoy(mon, 'venta');
    $('#si-cotiz').value = q ? formato.format(q.valor) : '';
  }
  dlg.returnValue = '';
  dlg.showModal();
  const ok = await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true }));
  if (!ok) return;
  const fecha = $('#si-fecha').value;
  if (!fecha) { toast('Falta la fecha', true); return; }
  if (mesCerrado(fecha.slice(0, 7))) { toast(`${nombreMes(fecha.slice(0, 7))} está cerrado: elegí una fecha de un mes abierto.`, true); return; }
  const orig = mon ? leerMonto($('#si-orig').value) : 0;
  const cotiz = mon ? leerMonto($('#si-cotiz').value) : 0;
  const monto = mon ? (orig && cotiz ? C.aPesos(orig, cotiz) : 0) : leerMonto($('#si-monto').value);
  if (!monto) { toast(mon ? 'Falta el saldo en la moneda o la cotización' : 'Falta el saldo', true); return; }
  const v = Math.abs(monto);
  // Saldo "normal": activo deudor, pasivo acreedor. Negativo = al revés.
  const cuentaAlDebe = pasivo ? monto < 0 : monto > 0;
  let lineas = cuentaAlDebe
    ? [{ cuenta: codigo, debe: v, haber: 0 }, { cuenta: '3.1', debe: 0, haber: v }]
    : [{ cuenta: '3.1', debe: v, haber: 0 }, { cuenta: codigo, debe: 0, haber: v }];
  if (mon) lineas = C.anotarMoneda(lineas, monedaDe, Math.abs(orig), cotiz);
  let pin;
  if (app.estado.apertura || app.estado.hayPin) {
    pin = await pedirPin('Saldo inicial', 'Los asientos de apertura se cargan con el PIN de administración.');
    if (!pin) return;
  }
  try {
    await api('asientoGuardar', { id: nuevoId(), fecha, concepto: ('Saldo inicial de ' + c.nombre).slice(0, 100), tipo: 'apertura', cuotas: '', notas: '', origen: 'manual', vencimiento: '', lineas, pin });
    toast('Saldo inicial cargado ✓');
    await cargar();
  } catch (e) { toast(e.message, true); }
}

// ───────────────────────── Amortización de bienes de uso ─────────────────────────

const PREFIJO_AMORT = 'Amortización de bienes de uso';
const bienesAmortizables = () => bienes().filter((b) => Number(b.vida) > 0);
/** Amortizar es opcional (2.59.0): un bien sin vida útil solo llama la atención si los demás sí se amortizan. */
const bienesSinVida = () => (bienesAmortizables().length ? bienes().filter((b) => !(Number(b.vida) > 0)) : []);
const regularizadoraDe = (b) => cuentas().find((c) => c.regulariza === b.codigo);
const regularizadoras = () => cuentas().filter((c) => c.regulariza && activaSola(c));

/** Primer mes con una compra (Debe) del bien: es el mes de alta. */
function mesAltaBien(b) {
  const m = (app.estado.resumen || {})[b.codigo] || {};
  return Object.keys(m).filter((k) => !k.includes('~') && C.centavos(m[k][0]) > 0).sort()[0] || '';
}

/** ¿El mes que se mira ya tiene la amortización cargada? */
function amortizadoEn(mes) {
  return mes === app.mes && (app.estado.asientos || []).some((l) => String(l.concepto || '').startsWith(PREFIJO_AMORT));
}

/** Cuota de cada bien para el mes: valor de origen / (vida útil × 12), sin pasarse del valor de origen. */
function calculoAmortizacion(mes) {
  const r = app.estado.resumen || {};
  return bienesAmortizables().map((b) => {
    const origen = C.centavos(C.saldoHasta(r, b.codigo, mes));
    const reg = regularizadoraDe(b);
    const acum = reg ? -C.centavos(C.saldoHasta(r, reg.codigo, mes)) : 0;
    const alta = mesAltaBien(b);
    if (!alta || alta > mes || origen <= 0) return null;
    const monto = Math.min(Math.round(origen / (Number(b.vida) * 12)), origen - acum);
    return monto > 0 ? { b, reg, monto, origen, acum } : null;
  }).filter(Boolean);
}

/** Cuenta de gasto de las amortizaciones (rubro "Amortizaciones"); se crea si falta. */
async function cuentaGastoAmortizacion() {
  const c = cuentas().find((x) => C.tipoDe(x.codigo) === 'gasto' && esHoja(x.codigo) && /amortizaci/i.test(x.nombre) && activaSola(x));
  if (c) return c.codigo;
  const rubro = hijos('5').find((x) => /amortizaci/i.test(x.nombre));
  const rc = rubro ? rubro.codigo : (await api('cuentaGuardar', { nombre: 'Amortizaciones', padre: '5' })).codigo;
  return (await api('cuentaGuardar', { nombre: PREFIJO_AMORT, padre: rc })).codigo;
}

async function amortizarBienes() {
  const mes = app.mes;
  if ((app.estado.version || 0) < 16) { toast('Para amortizar hay que pegar el script nuevo de la planilla (versión 16).', true); return; }
  if (mesCerrado(mes)) { toast(`${nombreMes(mes)} está cerrado.`, true); return; }
  if (!bienesAmortizables().length) { toast('Primero cargá la vida útil de cada bien: Ajustes › tocá el nombre del bien.', true); return; }
  if (amortizadoEn(mes)) { toast(`${nombreMes(mes)} ya tiene la amortización cargada. Si está mal, borrala y volvé a amortizar.`, true); return; }
  const calc = calculoAmortizacion(mes);
  if (!calc.length) { toast('No hay nada para amortizar este mes: falta la compra del bien o ya está amortizado del todo.', true); return; }
  const total = calc.reduce((s, x) => s + x.monto, 0);
  const ok = await pedir({
    titulo: 'Amortizar bienes de uso',
    texto: `Se carga al ${fechaCorta(ultimoDia(mes))} la amortización de ${nombreMes(mes)} por ${plata(C.pesos(total))} (método lineal, mes de alta completo): `
      + calc.map((x) => `${x.b.nombre} ${plata(C.pesos(x.monto))} (valor de origen ${plata(C.pesos(x.origen))}, vida útil ${x.b.vida} años, amortizado antes ${plata(C.pesos(x.acum))})`).join('; ')
      + '. Asiento: Amortizaciones (gasto, D) / Amortización acumulada de cada bien (regularizadora del activo, H).',
    boton: 'Amortizar',
  });
  if (!ok) return;
  try {
    const gasto = await cuentaGastoAmortizacion();
    for (const x of calc) {
      x.regCod = x.reg ? x.reg.codigo
        : (await api('cuentaGuardar', { nombre: ('Amort. acum. ' + x.b.nombre).slice(0, 60), padre: x.b.padre, uso: '', regulariza: x.b.codigo })).codigo;
    }
    const lineas = [{ cuenta: gasto, debe: C.pesos(total), haber: 0 }].concat(calc.map((x) => ({ cuenta: x.regCod, debe: 0, haber: C.pesos(x.monto) })));
    await api('asientoGuardar', { id: nuevoId(), fecha: ultimoDia(mes), concepto: `${PREFIJO_AMORT} ${nombreMes(mes)}`.slice(0, 100), tipo: 'ajuste', cuotas: '', notas: 'Método lineal, mes de alta completo', origen: 'sistema', vencimiento: '', lineas });
    toast('Amortización cargada ✓');
    await cargar();
  } catch (e) { toast(e.message, true); }
}

/** Bienes de uso con su amortización acumulada debajo, para Saldos de cuentas. */
function bienesConRegularizadoras() {
  const regs = regularizadoras();
  const r = [];
  bienes().forEach((b) => { r.push(b); regs.filter((x) => x.regulariza === b.codigo).forEach((x) => r.push(x)); });
  return r;
}

// ───────────────────────── Balance de sumas y saldos ─────────────────────────

const porCodigo = (a, b) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true });

/** Cada cuenta imputable con Debe, Haber y saldo deudor o acreedor hasta fin de `mes` (antes del cierre del ejercicio). */
function filasSumasSaldos(mes) {
  const r = app.estado.resumen || {};
  return cuentas().filter((c) => c.codigo.includes('.') && esHoja(c.codigo)).sort(porCodigo).map((c) => {
    const s = C.sumasHasta(r, c.codigo, mes);
    const dif = C.centavos(s.debe) - C.centavos(s.haber);
    return { c, debe: s.debe, haber: s.haber, deudor: dif > 0 ? C.pesos(dif) : 0, acreedor: dif < 0 ? C.pesos(-dif) : 0 };
  }).filter((f) => C.centavos(f.debe) || C.centavos(f.haber));
}

function totalesSumas(filas) {
  const t = { debe: 0, haber: 0, deudor: 0, acreedor: 0 };
  filas.forEach((f) => Object.keys(t).forEach((k) => { t[k] += C.centavos(f[k]); }));
  Object.keys(t).forEach((k) => { t[k] = C.pesos(t[k]); });
  t.cuadra = C.centavos(t.debe) === C.centavos(t.haber) && C.centavos(t.deudor) === C.centavos(t.acreedor);
  return t;
}

function renderSumasSaldos() {
  if (!$('#sumas-cuerpo')) return;
  const filas = filasSumasSaldos(app.mes);
  const t = totalesSumas(filas);
  const m = (v) => (C.centavos(v) ? plata(v).slice(2) : '');
  $('#sumas-fecha').textContent = 'al ' + fechaLarga(ultimoDia(app.mes));
  $('#sumas-cuerpo').innerHTML = filas.map((f) => `<tr><td>${esc(f.c.codigo)}</td><td>${esc(f.c.nombre)}</td><td class="num">${m(f.debe)}</td><td class="num">${m(f.haber)}</td><td class="num">${m(f.deudor)}</td><td class="num">${m(f.acreedor)}</td></tr>`).join('')
    || '<tr><td colspan="6" class="vacio">Todavía no hay movimientos.</td></tr>';
  $('#sumas-pie').innerHTML = `<tr><td colspan="2"><b>Totales</b></td><td class="num"><b>${plata(t.debe).slice(2)}</b></td><td class="num"><b>${plata(t.haber).slice(2)}</b></td><td class="num"><b>${plata(t.deudor).slice(2)}</b></td><td class="num"><b>${plata(t.acreedor).slice(2)}</b></td></tr>`;
  $('#sumas-nota').textContent = (t.cuadra ? '✓ Cuadra: total Debe = total Haber y saldos deudores = saldos acreedores.' : '⚠ No cuadra: hay un asiento desbalanceado.')
    + (app.mes.endsWith('-12') ? ' Diciembre se muestra antes de los asientos de cierre del ejercicio.' : '');
}

const OPC_SUMAS = { anchos: [10, 36, 16, 16, 16, 16], moneda: [2, 3, 4, 5] };
function datosSumasSaldos(mes) {
  const filas = filasSumasSaldos(mes);
  const t = totalesSumas(filas);
  return [['Código', 'Cuenta', 'Debe', 'Haber', 'Saldo deudor', 'Saldo acreedor']]
    .concat(filas.map((f) => [f.c.codigo, f.c.nombre, Number(f.debe) || '', Number(f.haber) || '', Number(f.deudor) || '', Number(f.acreedor) || '']))
    .concat([['', 'Totales', t.debe, t.haber, t.deudor, t.acreedor]]);
}

function descargarSumasSaldos() {
  descargar(`sumas-y-saldos-${app.mes}.xlsx`, Xlsx.crear('Sumas y saldos', datosSumasSaldos(app.mes), OPC_SUMAS));
}


// ───────────────────────── Estados contables del ejercicio ─────────────────────────
// El ejercicio es el año calendario. Se calculan con el resumen SIN los asientos formales del cierre
// (refundición, cierre y reapertura): así los resultados de cada cuenta se leen como pasaron y los de ejercicios
// anteriores quedan juntos en "Resultados no asignados", estén o no refundidos.

/** resumen − resumenCierres: solo los movimientos (incluye aperturas, ajustes, amortizaciones). */
function resumenMovimientos() {
  const r = app.estado.resumen || {};
  const f = app.estado.resumenCierres || {};
  const out = {};
  Object.keys(r).forEach((c) => {
    out[c] = {};
    Object.keys(r[c]).forEach((m) => {
      const x = (f[c] && f[c][m]) || [0, 0];
      const d = C.centavos(r[c][m][0]) - C.centavos(x[0]);
      const h = C.centavos(r[c][m][1]) - C.centavos(x[1]);
      if (d || h) out[c][m] = [C.pesos(d), C.pesos(h)];
    });
  });
  return out;
}

/** Saldo natural de `codigo` (y sus subcuentas) sumando los meses desde ≤ m ≤ hasta. */
function saldoEntre(res, codigo, desde, hasta) {
  let d = 0;
  let h = 0;
  Object.keys(res).forEach((c) => {
    if (c !== codigo && !c.startsWith(codigo + '.')) return;
    Object.keys(res[c]).forEach((m) => { if (m >= desde && m <= hasta) { d += C.centavos(res[c][m][0]); h += C.centavos(res[c][m][1]); } });
  });
  return C.saldoNatural(codigo, C.pesos(d), C.pesos(h));
}

const restarAnio = (mes) => (Number(mes.slice(0, 4)) - 1) + mes.slice(4);

/** Filas del estado de resultados: rubros de 4 y 5 con sus cuentas, período del ejercicio y mismo período anterior. */
function estadoResultados(mes) {
  const res = resumenMovimientos();
  const anio = mes.slice(0, 4);
  const desde = anio + '-01';
  const desdeAnt = restarAnio(desde);
  const hastaAnt = restarAnio(mes);
  const val = (cod) => [saldoEntre(res, cod, desde, mes), saldoEntre(res, cod, desdeAnt, hastaAnt)];
  const seccion = (raiz) => {
    const filas = [];
    hijos(raiz).slice().sort(porCodigo).forEach((r) => {
      const [a, b] = val(r.codigo);
      if (!C.centavos(a) && !C.centavos(b)) return;
      filas.push({ c: r, nivel: 1, actual: a, anterior: b });
      hijos(r.codigo).slice().sort(porCodigo).forEach((c) => {
        const [x, y] = val(c.codigo);
        if (C.centavos(x) || C.centavos(y)) filas.push({ c, nivel: 2, actual: x, anterior: y });
      });
    });
    const [ta, tb] = val(raiz);
    return { filas, total: ta, totalAnt: tb };
  };
  const ing = seccion('4');
  const gas = seccion('5');
  return {
    anio, desde, mes, ing, gas,
    resultado: C.pesos(C.centavos(ing.total) - C.centavos(gas.total)),
    resultadoAnt: C.pesos(C.centavos(ing.totalAnt) - C.centavos(gas.totalAnt)),
    hayAnterior: !!(C.centavos(ing.totalAnt) || C.centavos(gas.totalAnt)),
  };
}

const periodoTexto = (mes) => (mes.endsWith('-01') ? 'enero' : 'enero a ' + MESES[Number(mes.slice(5)) - 1].toLowerCase());

function renderEstadoResultados() {
  if (!$('#er-cuerpo')) return;
  const e = estadoResultados(app.mes);
  const anioAnt = String(Number(e.anio) - 1);
  $('#er-fecha').textContent = `ejercicio ${e.anio}, ${periodoTexto(app.mes)}`;
  $('#er-cabeza').innerHTML = `<tr><th>Cuenta</th><th class="num">${e.anio}</th>${e.hayAnterior ? `<th class="num">${anioAnt}</th>` : ''}</tr>`;
  const col = (v) => `<td class="num">${plata(v)}</td>`;
  const fila = (f) => `<tr class="${f.nivel === 1 ? 'er-rubro' : 'er-cuenta'}"><td>${f.nivel === 2 ? '<span class="sangria"></span>' : ''}${esc(f.c.nombre)}</td>${col(f.actual)}${e.hayAnterior ? col(f.anterior) : ''}</tr>`;
  const total = (t, a, b) => `<tr class="er-total"><td><b>${t}</b></td><td class="num"><b>${plata(a)}</b></td>${e.hayAnterior ? `<td class="num"><b>${plata(b)}</b></td>` : ''}</tr>`;
  const signo = (v) => `<span class="${C.centavos(v) >= 0 ? 'positivo' : 'negativo'}">${C.centavos(v) >= 0 ? '+' : '−'} ${plata(Math.abs(v))}</span>`;
  $('#er-cuerpo').innerHTML = '<tr class="er-seccion"><td colspan="3">Ingresos</td></tr>' + e.ing.filas.map(fila).join('') + total('Total de ingresos', e.ing.total, e.ing.totalAnt)
    + '<tr class="er-seccion"><td colspan="3">Gastos</td></tr>' + e.gas.filas.map(fila).join('') + total('Total de gastos', e.gas.total, e.gas.totalAnt);
  $('#er-pie').innerHTML = `<tr><td><b>${C.centavos(e.resultado) >= 0 ? 'Ganancia' : 'Pérdida'} del ejercicio</b></td><td class="num"><b>${signo(e.resultado)}</b></td>${e.hayAnterior ? `<td class="num"><b>${signo(e.resultadoAnt)}</b></td>` : ''}</tr>`;
  $('#er-nota').textContent = 'Lo devengado de ' + periodoTexto(app.mes) + ' de ' + e.anio + (e.hayAnterior ? ', comparado con el mismo período de ' + anioAnt : '')
    + '. Incluye amortizaciones, diferencias de cambio y de arqueo. Las compras en cuotas van completas en el mes de la compra.';
}

const OPC_ER = { anchos: [44, 18, 18], moneda: [1, 2] };
function datosEstadoResultados(mes) {
  const e = estadoResultados(mes);
  const ant = String(Number(e.anio) - 1);
  const filas = (sec) => sec.filas.map((f) => [(f.nivel === 2 ? '    ' : '') + f.c.nombre, Number(f.actual), e.hayAnterior ? Number(f.anterior) : '']);
  return [[`Estado de resultados, ejercicio ${e.anio} (${periodoTexto(mes)})`, '', ''], ['Cuenta', e.anio, e.hayAnterior ? ant : ''], ['Ingresos', '', '']]
    .concat(filas(e.ing), [['Total de ingresos', e.ing.total, e.hayAnterior ? e.ing.totalAnt : ''], ['Gastos', '', '']], filas(e.gas),
      [['Total de gastos', e.gas.total, e.hayAnterior ? e.gas.totalAnt : ''], [(C.centavos(e.resultado) >= 0 ? 'Ganancia' : 'Pérdida') + ' del ejercicio', e.resultado, e.hayAnterior ? e.resultadoAnt : '']]);
}

function descargarEstadoResultados() {
  descargar(`estado-de-resultados-${app.mes}.xlsx`, Xlsx.crear('Estado de resultados', datosEstadoResultados(app.mes), OPC_ER));
}

/**
 * Evolución del patrimonio neto del ejercicio hasta el fin de `mes`. Columnas: saldos iniciales (3.1, lo que se
 * aportó al empezar y los saldos iniciales cargados después), resultados no asignados (otras cuentas del 3 y los
 * resultados de ejercicios anteriores) y resultado del ejercicio. El total tiene que dar el patrimonio neto.
 */
function evolucionPN(mes) {
  const res = resumenMovimientos();
  const anio = mes.slice(0, 4);
  const desde = anio + '-01';
  const antes = restarAnio(anio + '-12');
  const fin = (cod, a, b) => saldoEntre(res, cod, a, b);
  const cero = '0000-00';
  const ini31 = fin('3.1', cero, antes);
  const ini3 = fin('3', cero, antes);
  const iniRes = C.pesos(C.centavos(fin('4', cero, antes)) - C.centavos(fin('5', cero, antes)));
  const iniRNA = C.pesos(C.centavos(ini3) - C.centavos(ini31) + C.centavos(iniRes));
  const mov31 = fin('3.1', desde, mes);
  const movOtros = C.pesos(C.centavos(fin('3', desde, mes)) - C.centavos(mov31));
  const resEj = C.pesos(C.centavos(fin('4', desde, mes)) - C.centavos(fin('5', desde, mes)));
  const suma = (...v) => C.pesos(v.reduce((s, x) => s + C.centavos(x), 0));
  const filas = [
    { t: `Saldos al 31/12/${Number(anio) - 1}`, v: [ini31, iniRNA, 0], fuerte: true },
    { t: 'Saldos iniciales de cuentas incorporadas en el ejercicio', v: [mov31, 0, 0] },
    { t: 'Ajustes de resultados de ejercicios anteriores', v: [0, movOtros, 0] },
    { t: `Resultado del ejercicio (${periodoTexto(mes)} de ${anio})`, v: [0, 0, resEj] },
  ];
  filas.forEach((f) => { f.total = suma(...f.v); });
  const cierre = [suma(ini31, mov31), suma(iniRNA, movOtros), resEj];
  filas.push({ t: `Saldos al ${ultimoDia(mes).split('-').reverse().join('/')}`, v: cierre, total: suma(...cierre), fuerte: true });
  const p = C.patrimonio(app.estado.resumen, mes);
  return { anio, filas, neto: p.neto, cuadra: C.centavos(p.neto) === C.centavos(filas[filas.length - 1].total) };
}

function renderEvolucionPN() {
  if (!$('#eepn-cuerpo')) return;
  const e = evolucionPN(app.mes);
  $('#eepn-fecha').textContent = `ejercicio ${e.anio}`;
  const m = (v) => (C.centavos(v) ? plata(v) : '—');
  $('#eepn-cuerpo').innerHTML = e.filas.filter((f, i) => f.fuerte || C.centavos(f.total) || f.v.some((x) => C.centavos(x)) || i === 3)
    .map((f) => `<tr${f.fuerte ? ' class="er-total"' : ''}><td>${f.fuerte ? `<b>${esc(f.t)}</b>` : esc(f.t)}</td>${f.v.map((x) => `<td class="num">${m(x)}</td>`).join('')}<td class="num">${f.fuerte ? `<b>${plata(f.total)}</b>` : m(f.total)}</td></tr>`).join('');
  $('#eepn-nota').textContent = (e.cuadra ? '✓ Cuadra con el patrimonio neto del Estado patrimonial (' + plata(e.neto) + ').' : '⚠ No cuadra con el Estado patrimonial (' + plata(e.neto) + '): avisanos, es un error.')
    + ' En una casa no hay aportes ni retiros de socios: lo que se consume ya está en los gastos, así que el patrimonio solo cambia por los resultados y por los saldos iniciales que se cargan.';
}

const OPC_EEPN = { anchos: [52, 18, 22, 22, 18], moneda: [1, 2, 3, 4] };
function datosEvolucionPN(mes) {
  const e = evolucionPN(mes);
  return [[`Evolución del patrimonio neto, ejercicio ${e.anio}`, '', '', '', ''], ['Concepto', 'Saldos iniciales', 'Resultados no asignados', 'Resultado del ejercicio', 'Total']]
    .concat(e.filas.map((f) => [f.t].concat(f.v.map(Number), [Number(f.total)])));
}

function descargarEvolucionPN() {
  descargar(`evolucion-patrimonio-neto-${app.mes}.xlsx`, Xlsx.crear('Evolución del PN', datosEvolucionPN(app.mes), OPC_EEPN));
}

// ───────────────────────── Conciliación bancaria (informe) ─────────────────────────

/** Líneas sin conciliar de la cuenta hasta `fecha`: las del mes en pantalla con su marca actual, el resto del script. */
function pendientesDe(codigo, fecha) {
  const delMes = (app.estado.asientos || []).filter((l) => l.cuenta === codigo);
  const ids = new Set(delMes.map((l) => l.id + '|' + l.linea));
  const otras = (app.estado.pendientesConciliar || []).filter((l) => l.cuenta === codigo && !ids.has(l.id + '|' + l.linea));
  return delMes.filter((l) => l.conciliado !== 'si').concat(otras)
    .filter((l) => String(l.fecha) <= fecha).sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
}

function conciliacion(codigo, mes) {
  const fecha = ultimoDia(mes);
  const pasivo = C.tipoDe(codigo) === 'pasivo';
  const libros = C.saldoHasta(app.estado.resumen, codigo, mes);
  const pend = pendientesDe(codigo, fecha);
  // "Suben" el saldo de la cuenta: en un activo el Debe, en un pasivo (tarjeta) el Haber.
  const suben = pend.filter((l) => C.centavos(pasivo ? l.haber : l.debe));
  const bajan = pend.filter((l) => C.centavos(pasivo ? l.debe : l.haber));
  const monto = (l) => (C.centavos(l.debe) ? l.debe : l.haber);
  const tSuben = C.pesos(suben.reduce((s, l) => s + C.centavos(monto(l)), 0));
  const tBajan = C.pesos(bajan.reduce((s, l) => s + C.centavos(monto(l)), 0));
  const extracto = C.pesos(C.centavos(libros) - C.centavos(tSuben) + C.centavos(tBajan));
  return { fecha, pasivo, libros, suben, bajan, tSuben, tBajan, extracto, monto };
}

function renderConciliacion() {
  const cod = app.mayorCuenta;
  const x = conciliacion(cod, app.mes);
  const lista = (ls) => ls.length ? `<ul class="conc-lista">${ls.map((l) => `<li><span>${fechaCorta(l.fecha)} · ${esc(l.concepto)}</span><span class="num">${plata(x.monto(l))}</span></li>`).join('')}</ul>` : '<p class="nota">Ninguna.</p>';
  const nombreSaldo = x.pasivo ? 'a pagar' : '';
  const real = leerMonto($('#conc-extracto').value);
  const hayReal = $('#conc-extracto').value.trim() !== '';
  const dif = C.pesos(C.centavos(real) - C.centavos(x.extracto));
  $('#conc-cuerpo').innerHTML = `
    <div class="conc-fila fuerte"><span>Saldo según libros${nombreSaldo ? ' (' + nombreSaldo + ')' : ''} al ${fechaCorta(x.fecha)}</span><span class="num">${plata(x.libros)}</span></div>
    <h3>Menos: ${x.pasivo ? 'compras y cargos' : 'entradas'} que el ${x.pasivo ? 'resumen' : 'banco'} todavía no muestra</h3>${lista(x.suben)}
    <div class="conc-fila"><span>Subtotal</span><span class="num">− ${plata(x.tSuben)}</span></div>
    <h3>Más: ${x.pasivo ? 'pagos' : 'salidas'} que el ${x.pasivo ? 'resumen' : 'banco'} todavía no muestra</h3>${lista(x.bajan)}
    <div class="conc-fila"><span>Subtotal</span><span class="num">+ ${plata(x.tBajan)}</span></div>
    <div class="conc-fila fuerte"><span>Saldo que tendría que mostrar el ${x.pasivo ? 'resumen' : 'extracto'}</span><span class="num">${plata(x.extracto)}</span></div>
    ${hayReal ? `<div class="conc-fila fuerte ${C.centavos(dif) ? 'negativo' : 'positivo'}"><span>${C.centavos(dif) ? 'Diferencia sin explicar' : '✓ Concilia'}</span><span class="num">${C.centavos(dif) ? plata(dif) : ''}</span></div>` : ''}`;
  $('#conc-nota').textContent = hayReal && C.centavos(dif)
    ? 'Buscá en el extracto lo que no está cargado (comisiones, intereses, débitos automáticos) y cargalo; o tildá en el Mayor lo que el banco ya muestra. Si es una diferencia que no se encuentra, Balance › Hacer arqueo la ajusta.'
    : 'Tildá en el Mayor (columna Conc.) cada movimiento que ya figura en el extracto. Lo que queda sin tildar explica la diferencia entre los libros y el banco.'
    + (((app.estado && app.estado.version) || 0) < 16 ? ' Por ahora solo se ven las partidas de este mes: con el script nuevo de la planilla (versión 16) entran también las de meses anteriores.' : '');
}

function abrirConciliacion() {
  const cod = app.mayorCuenta;
  if (!cod || !cuenta(cod)) return;
  $('#conc-titulo').textContent = 'Conciliación de ' + nombreCuenta(cod);
  $('#conc-lbl-extracto').textContent = C.tipoDe(cod) === 'pasivo' ? 'Saldo del resumen de la tarjeta a esa fecha (opcional)' : 'Saldo del extracto del banco a esa fecha (opcional)';
  $('#conc-extracto').value = '';
  renderConciliacion();
  $('#dlg-conciliacion').showModal();
}

function descargarConciliacion() {
  const cod = app.mayorCuenta;
  const x = conciliacion(cod, app.mes);
  const real = $('#conc-extracto').value.trim() ? leerMonto($('#conc-extracto').value) : '';
  const fila = (l) => [fechaCorta(l.fecha), l.concepto, Number(x.monto(l))];
  const datos = [[`Conciliación de ${cod} ${nombreCuenta(cod)} al ${fechaCorta(x.fecha)}`, '', ''], ['', 'Saldo según libros', x.libros], ['', x.pasivo ? 'Menos: compras y cargos no incluidos en el resumen' : 'Menos: entradas no acreditadas por el banco', '']]
    .concat(x.suben.map(fila), [['', 'Subtotal', x.tSuben], ['', x.pasivo ? 'Más: pagos no incluidos en el resumen' : 'Más: salidas no debitadas por el banco', '']], x.bajan.map(fila),
      [['', 'Subtotal', x.tBajan], ['', 'Saldo según extracto (calculado)', x.extracto]],
      real === '' ? [] : [['', 'Saldo según extracto (real)', real], ['', 'Diferencia', C.pesos(C.centavos(real) - C.centavos(x.extracto))]]);
  descargar(`conciliacion-${cod}-${app.mes}.xlsx`, Xlsx.crear('Conciliación', datos, { anchos: [12, 52, 18], moneda: [2] }));
}

/** El botón "Conciliar con el extracto" en el Mayor, solo para medios de pago y tarjetas. */
function actualizarBotonConciliacion() {
  const b = $('#btn-conciliacion');
  if (!b) return;
  const c = cuenta(app.mayorCuenta);
  b.hidden = !c || !(c.uso === 'medio' || c.uso === 'tarjeta');
  $('#btn-importar').hidden = b.hidden;
}


// ───────────────────────── Movimientos que se repiten (atajos con día) ─────────────────────────
// Un atajo con "día" es un movimiento que se repite todos los meses (alquiler, sueldo, expensas): la app lo muestra
// en "Para confirmar este mes" hasta que se carga. Nunca se carga solo: siempre se completa el formulario y se revisa.

const recurrentes = () => ((app.estado && app.estado.atajos) || []).filter((a) => Number(a.dia) > 0)
  .sort((a, b) => Number(a.dia) - Number(b.dia));

function fechaRecurrente(a, mes) {
  const ult = Number(ultimoDia(mes).slice(8));
  return mes + '-' + String(Math.min(Number(a.dia), ult)).padStart(2, '0');
}

/** ¿Ya hay en el mes en pantalla un movimiento del mismo tipo, con las mismas cuentas y un concepto con la misma primera palabra? */
function cargadoEnMes(a) {
  // Una factura a pagar de esa categoría que vence en el mes ya lo cubre (2.25.0): no se cuenta dos veces.
  if (a.tipo === 'gasto' && a.categoria && hayVencimientos()
    && app.estado.vencimientos.some((v) => v.cuenta === a.categoria && v.vencimiento.slice(0, 7) === app.mes)) return true;
  const porId = {};
  (app.estado.asientos || []).forEach((l) => { (porId[l.id] = porId[l.id] || []).push(l); });
  const clave = sinAcentos(String(a.concepto || a.nombre || '')).split(/\s+/).find((w) => w.length >= 3) || '';
  return Object.values(porId).some((ls) => ls[0].tipo === a.tipo
    && (!clave || sinAcentos(String(ls[0].concepto || '')).includes(clave))
    && (!a.categoria || ls.some((l) => l.cuenta === a.categoria))
    && (!a.medio || ls.some((l) => l.cuenta === a.medio)));
}

/**
 * A pagar › Cuotas de préstamos (2.70.0, pedido de la usuaria: vencen y hay que pagarlas, y solo se veían en Indicadores).
 * Sale del mismo cronograma: las sin pagar que vencen hasta el mes que se mira y, para controlar, las de ese mes ya pagadas.
 * Los datos del préstamo (capital que falta, mes por mes) siguen en Indicadores › Préstamos.
 */
function cuotasAPagar() {
  const out = [];
  prestamos().filter((c) => C.tipoDe(c.codigo) === 'pasivo' && cronogramaDe(c.codigo).length && C.centavos(movPrestamo(c.codigo).prestado)).forEach((c) => {
    const p = datosPrestamo(c.codigo);
    p.tabla.forEach((q) => {
      const mes = String(q.vencimiento || '').slice(0, 7);
      const pagada = !p.proxima || q.cuota < p.proxima.cuota;
      if (!mes || mes > app.mes || (pagada && mes !== app.mes)) return;
      out.push({ c, q, total: p.total, pagada, sigue: !pagada && q.cuota === p.proxima.cuota });
    });
  });
  return out.sort((x, y) => (x.q.vencimiento < y.q.vencimiento ? -1 : 1));
}

function renderCuotasPrestamos() {
  const lista = cuotasAPagar();
  const pend = lista.filter((x) => !x.pagada);
  app.cuotasAPagar = { n: pend.length, total: pend.reduce((s, x) => s + C.centavos(x.q.monto), 0) };
  $('#cuotas-prest-sec').hidden = !lista.length;
  if (!lista.length) return;
  $('#cuotas-prest-total').textContent = pend.length ? `${pend.length} sin pagar · ${plata(C.pesos(app.cuotasAPagar.total))}` : 'todo pagado ✓';
  $('#cuotas-prest-lista').innerHTML = lista.map(({ c, q, total, pagada, sigue }) => {
    const n = diasHasta(q.vencimiento);
    const estado = pagada ? '' : n < 0 ? ' <span class="etiqueta prest-ojo">⚠ vencida</span>' : n <= 7 ? ` <span class="etiqueta">${n === 0 ? 'vence hoy' : `en ${n} ${n === 1 ? 'día' : 'días'}`}</span>` : '';
    return `<div class="rec-fila cuota-fila${pagada ? ' hecho' : ''}"${abre('prestamos:' + c.codigo)}><span class="rec-dia">${fechaDMA(q.vencimiento)}</span>
      <span class="rec-nom">${esc(c.nombre)}, cuota ${q.cuota}/${total}${estado}<small class="nota">capital ${plata(q.capital)} + intereses ${plata(q.interes)}</small></span>
      <span class="num">${plata(q.monto)}</span>
      ${pagada ? '<span class="etiqueta">pagada</span>' : sigue ? `<button type="button" class="secundario" data-pagar-cuota="${c.codigo}">Pagar</button>` : '<span class="nota">primero la anterior</span>'}</div>`;
  }).join('');
}

function renderRecurrentes() {
  const sec = $('#recurrentes-mes');
  if (!sec) return;
  const lista = recurrentes();
  sec.hidden = !lista.length || mesCerrado(app.mes);
  if (sec.hidden) return;
  const pend = lista.filter((a) => !cargadoEnMes(a));
  $('#recurrentes-total').textContent = pend.length ? `${pend.length} sin cargar` : 'todo cargado ✓';
  $('#recurrentes-lista').innerHTML = lista.map((a) => {
    const ok = !pend.includes(a);
    const signo = a.tipo === 'ingreso' ? '+' : a.tipo === 'gasto' ? '−' : '⇄';
    return `<div class="rec-fila${ok ? ' hecho' : ''}"><span class="rec-dia">día ${Number(a.dia)}</span><span class="rec-nom">${esc(a.nombre)}</span>
      <span class="num">${Number(a.monto) ? signo + ' ' + plata(a.monto) : ''}</span>
      ${ok ? '<span class="etiqueta">cargado</span>' : `<button type="button" class="secundario" data-recurrente="${esc(a.id)}">Cargar</button>`}</div>`;
  }).join('');
}

/** Completa el formulario con el atajo, el monto previsto y la fecha del mes; no guarda. */
function cargarRecurrente(id) {
  const a = recurrentes().find((x) => x.id === id);
  if (!a) return;
  usarAtajo(id);
  $('#m-fecha').value = fechaRecurrente(a, app.mes);
  if (Number(a.monto)) $('#m-monto').value = formato.format(Number(a.monto));
  actualizarPrevia();
  avisoPrecarga(`${a.nombre} de ${nombreMes(app.mes)}: todavía no se guardó. Revisá el monto (el de este mes puede ser distinto) y la fecha, y tocá Agregar.`);
  $('#m-monto').focus();
  $('#m-monto').select();
}

/** Avisos: lo que se repite y vence en 3 días o ya pasó, si es el mes de hoy. */
function avisosRecurrentes(avisos) {
  const hoy = hoyIso();
  if (app.mes !== hoy.slice(0, 7) || mesCerrado(app.mes)) return;
  recurrentes().filter((a) => !cargadoEnMes(a)).forEach((a) => {
    const f = fechaRecurrente(a, app.mes);
    const n = Math.round((new Date(f + 'T00:00') - new Date(hoy + 'T00:00')) / 86400000);
    if (n < 0) avisos.push(['🔁', `${a.nombre}: era el día ${Number(a.dia)} y todavía no está cargado.`, 'repetidos']);
    else if (n <= 3) avisos.push(['🔁', `${a.nombre} ${n === 0 ? 'es hoy' : `es en ${n} ${n === 1 ? 'día' : 'días'}`}${Number(a.monto) ? ` (${plata(a.monto)})` : ''}.`, 'repetidos']);
  });
}

/** Diálogo de atajo: nombre y, si se repite, monto previsto y día del mes. */
async function dialogoAtajo(base) {
  const dlg = $('#dlg-atajo');
  const v16 = ((app.estado && app.estado.version) || 0) >= 16;
  $('#at-titulo').textContent = base.id ? 'Modificar atajo' : 'Guardar como atajo';
  $('#at-nombre').value = base.nombre || '';
  $('#at-repite').checked = Number(base.dia) > 0;
  $('#at-repite').disabled = !v16;
  $('#at-nota-v16').hidden = v16;
  $('#at-monto').value = Number(base.monto) ? formato.format(Number(base.monto)) : '';
  $('#at-dia').value = Number(base.dia) || '';
  const sync = () => { $('#at-campos-rep').hidden = !$('#at-repite').checked; };
  sync();
  $('#at-repite').onchange = sync;
  dlg.returnValue = '';
  dlg.showModal();
  setTimeout(() => $('#at-nombre').focus(), 50);
  const ok = await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true }));
  if (!ok) return null;
  const nombre = $('#at-nombre').value.trim();
  if (!nombre) { toast('Falta el nombre del atajo', true); return null; }
  const rep = $('#at-repite').checked;
  const dia = rep ? Math.round(leerMonto($('#at-dia').value)) : 0;
  if (rep && !(dia >= 1 && dia <= 31)) { toast('El día tiene que ser de 1 a 31', true); return null; }
  return Object.assign({}, base, { nombre: nombre.slice(0, 40), dia: rep ? dia : '', monto: rep ? leerMonto($('#at-monto').value) || '' : '' });
}

async function editarAtajo(id) {
  const a = ((app.estado && app.estado.atajos) || []).find((x) => x.id === id);
  if (!a) return;
  const datos = await dialogoAtajo(a);
  if (!datos) return;
  try {
    await api('atajoGuardar', datos);
    renderAjustes(); renderAtajos(); renderRecurrentes();
    toast('Atajo guardado ✓');
  } catch (e) { toast(e.message, true); }
}

// ───────────────────────── Flujo de fondos: ¿llegamos a fin de mes? ─────────────────────────

/**
 * Proyección del disponible al fin del mes de hoy: lo que hay en medios de pago (con lo cargado del mes) más lo que
 * falta cobrar y menos lo que falta pagar: movimientos que se repiten sin cargar, resúmenes de tarjeta que vencen
 * este mes y cuotas de préstamos con vencimiento este mes. Es un presupuesto financiero (lo percibido), no el resultado.
 */
function flujoFondos() {
  const mes = hoyIso().slice(0, 7);
  if (app.mes !== mes) return null;
  const r = app.estado.resumen;
  const fin = ultimoDia(mes);
  const disponible = C.pesos(medios().reduce((s, c) => s + C.centavos(C.saldoHasta(r, c.codigo, mes)), 0));
  const entradas = [];
  const salidas = [];
  recurrentes().filter((a) => !cargadoEnMes(a) && Number(a.monto) && (a.tipo === 'ingreso' || a.tipo === 'gasto')).forEach((a) => {
    const medio = cuenta(a.medio);
    if (a.tipo === 'gasto' && medio && medio.uso === 'tarjeta') return; // va al resumen, no sale plata este mes
    (a.tipo === 'ingreso' ? entradas : salidas).push({ t: `${a.nombre} (día ${Number(a.dia)})`, v: Number(a.monto), ir: 'repetidos' });
  });
  if (app.estado.tarjetas) {
    tarjetas().forEach((c) => resumenesDe(c).resumenes.forEach((x) => {
      if (x.pendiente > 0 && x.vence && x.vence <= fin && ['a pagar', 'vencido', 'abierto'].includes(x.estado)) {
        salidas.push({ t: `${c.nombre}, resumen que vence el ${fechaDMA(x.vence)}`, v: x.pendiente, ir: 'tarjetas' });
      }
    }));
  }
  // Facturas a pagar que vencen hasta fin de mes (las vencidas también: siguen sin pagar).
  facturasPendientes().filter((v) => v.vencimiento <= fin).forEach((v) => {
    if (tarjetas().some((c) => c.codigo === v.medio)) return; // se piensa pagar con tarjeta: sale con el resumen
    salidas.push({ t: `${v.concepto} (vence ${fechaDMA(v.vencimiento)})${v.comparte ? ` · total; tu parte ${plata(miParte(v))}` : ''}`, v: Number(v.monto) || 0, ir: 'facturas:' + mesFactura(v) });
  });
  // Facturas compartidas (2.36.3, pedido de la usuaria): la factura sale entera (la pagan ustedes) y la parte de la otra
  // persona vuelve con el reintegro de fin de mes. Ese reintegro es el saldo de la cuenta corriente (lo mismo que arma la
  // pestaña Compensaciones): a cobrar si es positivo, a devolver si es negativo (facturas que pagó la otra persona).
  const ctas = new Set((app.estado.vencimientos || []).map((v) => v.comparte).filter(Boolean));
  ctas.forEach((cod) => {
    if (!cuenta(cod)) return;
    // Siempre en "Falta cobrar" (2.36.6): positivo a cobrar, negativo = neto a devolver (resta), cero = saldada.
    const saldo = C.centavos(C.saldoHasta(r, cod, mes));
    entradas.push({
      t: saldo > 0 ? `Reintegro de gastos compartidos (saldo de ${nombreCuenta(cod)})`
        : saldo < 0 ? `Gastos compartidos: neto a devolver vos (saldo de ${nombreCuenta(cod)})`
          : `Gastos compartidos: ${nombreCuenta(cod)} está saldada`,
      v: C.pesos(saldo),
      ir: 'compensaciones',
    });
  });
  prestamos().filter((c) => C.tipoDe(c.codigo) === 'pasivo' && cronogramaDe(c.codigo).length).forEach((c) => {
    const q = datosPrestamo(c.codigo).proxima;
    if (q && q.vencimiento && q.vencimiento <= fin) salidas.push({ t: `${c.nombre}, cuota ${q.cuota} (${fechaDMA(q.vencimiento)})`, v: q.monto, ir: 'cuotas' });
  });
  const suma = (xs) => C.pesos(xs.reduce((s, x) => s + C.centavos(x.v), 0));
  const tEnt = suma(entradas);
  const tSal = suma(salidas);
  return { mes, disponible, entradas, salidas, tEnt, tSal, final: C.pesos(C.centavos(disponible) + C.centavos(tEnt) - C.centavos(tSal)) };
}

function tileFlujo(tile) {
  const f = flujoFondos();
  if (!f) return '';
  return tile('¿Llegamos a fin de mes?', `<span class="${C.centavos(f.final) < 0 ? 'negativo' : ''}">${plata(f.final)}</span>`,
    C.centavos(f.final) < 0 ? 'no alcanza con lo disponible' : 'quedaría, después de cobrar y pagar', 'flujo');
}

function renderFlujo() {
  const sec = $('#ind-flujo-sec');
  if (!sec) return;
  const f = flujoFondos();
  sec.hidden = !f;
  if (!f) return;
  // Las tres secciones se despliegan (2.65.0, pedido de la usuaria) y arrancan contraídas, con su total en el título.
  if (!app.flujoAbiertos) app.flujoAbiertos = new Set();
  const cuentasDisp = medios().map((x) => ({ t: nombreCuenta(x.codigo), v: C.saldoHasta(app.estado.resumen, x.codigo, f.mes), ir: 'cuenta:' + x.codigo })).filter((x) => C.centavos(x.v));
  const enRojo = cuentasDisp.filter((x) => C.centavos(x.v) < 0).length;
  const lista = (xs) => xs.length ? xs.map((x) => `<div class="conc-fila"${abre(x.ir)}><span>${esc(x.t)}</span><span class="num${C.centavos(x.v) < 0 ? ' negativo' : ''}">${plata(x.v)}</span></div>`).join('') : '<p class="nota">Nada.</p>';
  const grupo = (clave, titulo, xs, total, ojo = '') => `<details class="flujo-grupo" data-flujo="${clave}"${app.flujoAbiertos.has(clave) ? ' open' : ''}><summary><span>${titulo}${ojo}</span><span class="num">${plata(total)}</span></summary><div class="flujo-lista">${lista(xs)}</div></details>`;
  $('#ind-flujo').innerHTML = `<div class="conc">
    ${grupo('disponible', 'Disponible hoy (efectivo, bancos y billeteras)', cuentasDisp, f.disponible, enRojo ? ` <span class="etiqueta prest-ojo">⚠ ${enRojo} ${enRojo === 1 ? 'cuenta en negativo' : 'cuentas en negativo'}</span>` : '')}
    ${grupo('cobrar', 'Falta cobrar', f.entradas, f.tEnt)}
    ${grupo('pagar', 'Falta pagar', f.salidas, f.tSal)}
    <div class="conc-fila fuerte ${C.centavos(f.final) < 0 ? 'negativo' : ''}"><span>Quedaría a fin de ${MESES[Number(f.mes.slice(5)) - 1]}</span><span class="num">${plata(f.final)}</span></div></div>
    <p class="nota">${C.centavos(f.final) < 0 ? '⚠ No alcanza: van a necesitar plata de una inversión, un ahorro o un préstamo, o postergar algún pago. ' : ''}Los gastos que no se repiten no están: sumá un margen.</p>`;
  actualizarBotonFlujo();
}

/** Un solo botón que alterna las tres secciones, como en el Mayor. */
function actualizarBotonFlujo() {
  const b = $('#btn-flujo-todo');
  const grupos = $$('#ind-flujo .flujo-grupo');
  const algo = grupos.some((d) => d.open);
  app.flujoAbiertos = new Set(grupos.filter((d) => d.open).map((d) => d.dataset.flujo));
  b.setAttribute('aria-expanded', String(algo));
  b.querySelector('.txt').textContent = algo ? 'Contraer todo' : 'Expandir todo';
}
function alternarFlujoTodo() {
  const grupos = $$('#ind-flujo .flujo-grupo');
  const abrir = !grupos.some((d) => d.open);
  grupos.forEach((d) => { d.open = abrir; });
  actualizarBotonFlujo();
}

// ───────────────────────── Empezar a registrar desde un mes ─────────────────────────
// Para arrancar en un mes sin cargar la historia: se pone el saldo real de cada cuenta al último día del mes
// anterior y la app carga un asiento de apertura (día 1) por la diferencia con lo que ya tiene, contra
// 3.1 Saldos iniciales. Lo cargado antes queda como está (y sus cuotas siguen a la vista); desde ese mes los
// saldos son los reales y el resultado del mes es solo lo del mes.

const cuentasArranque = () => cuentas().filter((c) => esHoja(c.codigo) && activaSola(c) && !c.moneda
  && (C.tipoDe(c.codigo) === 'activo' || C.tipoDe(c.codigo) === 'pasivo') && (c.uso || c.regulariza)).sort(porCodigo);

const PREFIJO_ARRANQUE = 'Saldos al empezar a registrar';

/** Líneas de los asientos de "empezar a registrar" ya cargados el día 1 de ese mes. Se puede usar varias veces:
 *  cada vez suma un asiento aparte y la base de la próxima ya los incluye, así nada se duplica ni se pisa. */
async function lineasArranquePrevias(mes) {
  let lineas = app.estado.asientos || [];
  if (mes !== app.mes) {
    try { lineas = (await llamar('estado', { mes })).asientos || []; } catch (e) { lineas = []; }
  }
  return lineas.filter((l) => l.tipo === 'apertura' && l.fecha === mes + '-01' && String(l.concepto || '').startsWith(PREFIJO_ARRANQUE));
}

async function renderArranque() {
  const mes = $('#arr-mes').value;
  if (!mes) return;
  const ant = C.mesAnterior(mes);
  $('#arr-fecha-txt').textContent = ultimoDia(ant).split('-').reverse().join('/');
  const previo = new Map($$('#arr-filas input[data-arr]').map((i) => [i.dataset.arr, i.value]));
  const previas = await lineasArranquePrevias(mes);
  if ($('#arr-mes').value !== mes) return; // cambió el mes mientras se pedía
  const ajuste = {}; // centavos (debe − haber) ya cargados por cuenta
  previas.forEach((l) => { ajuste[l.cuenta] = (ajuste[l.cuenta] || 0) + C.centavos(l.debe) - C.centavos(l.haber); });
  $('#arr-filas').innerHTML = cuentasArranque().map((c) => {
    const pas = C.tipoDe(c.codigo) === 'pasivo';
    const ya = ajuste[c.codigo] || 0;
    const libros = C.pesos(C.centavos(C.saldoHasta(app.estado.resumen, c.codigo, ant)) + (pas ? -ya : ya));
    const marca = c.codigo in ajuste ? ' <span class="etiqueta">ya cargado</span>' : '';
    // Tarjeta en $ 0,00: se puede poner lo que vence en cada resumen (así Tarjetas a pagar coincide con los resúmenes).
    const reparto = c.uso === 'tarjeta' && !C.centavos(libros);
    return `<tr><td>${esc(c.nombre)}${pas ? ' <span class="etiqueta">a pagar</span>' : ''}${marca}${reparto ? `<br><button type="button" class="enlace" data-repartir="${c.codigo}" aria-expanded="false">Cargar por resumen</button>` : ''}</td><td class="num" data-libros="${libros}">${plata(libros)}</td>
      <td><input inputmode="decimal" data-arr="${c.codigo}" value="${esc(previo.get(c.codigo) || '')}" placeholder="igual" aria-label="Saldo real de ${esc(c.nombre)}"></td><td class="num arr-dif"></td></tr>`
      + (reparto ? filaRepartoArranque(c, ant) : '');
  }).join('') || '<tr><td colspan="4" class="vacio">No hay cuentas de activo o pasivo.</td></tr>';
  $('#arr-previos').textContent = previas.length
    ? `Ya cargaste saldos para ${nombreMes(mes)}: "Según la app" los incluye. Poné solo las cuentas que faltan o las que quieras corregir; se agrega otro asiento y lo anterior no se toca.`
    : '';
  difArranque();
}

/** Renglones para repartir la deuda inicial de una tarjeta por resumen: desde el que cerró en el mes anterior
 *  (el que vence en el mes en que se empieza) y los 7 siguientes. Cada uno se nombra por el mes en que se paga. */
function filaRepartoArranque(c, ant) {
  const t = datosTarjeta(c);
  let mes = ant;
  const celdas = [];
  for (let i = 0; i < 8; i++) {
    const f = C.fechasResumen(t, mes);
    celdas.push(`<label>${esc(nombreResumen({ mes, vence: f.vence }))}<small>${f.cierre ? 'cierra ' + fechaDMA(f.cierre) : ''}</small><input inputmode="decimal" data-rep="${mes}" placeholder="$ 0,00"></label>`);
    mes = C.mesSiguiente(mes);
  }
  return `<tr class="arr-reparto" data-de="${c.codigo}" hidden><td colspan="4">
    <p class="nota">Poné lo que vas a pagar en cada resumen de lo que ya debías al ${ultimoDia(ant).split('-').reverse().join('/')}: el total del último resumen que cerró y, en los siguientes, las cuotas que faltan de compras anteriores (las que el resumen muestra como cuotas a vencer). No pongas compras nuevas: esas se cargan como gasto. El saldo real es la suma.</p>
    <div class="arr-rep-grilla">${celdas.join('')}</div></td></tr>`;
}

/** Tarjetas repartidas por resumen: [{ cuenta, mes, monto }] (montos > 0). */
function repartosArranque() {
  const out = [];
  $$('#arr-filas tr.arr-reparto:not([hidden])').forEach((tr) => {
    tr.querySelectorAll('input[data-rep]').forEach((i) => {
      const v = leerMonto(i.value);
      if (v > 0) out.push({ cuenta: tr.dataset.de, mes: i.dataset.rep, monto: C.pesos(C.centavos(v)) });
    });
  });
  return out;
}

function lineasArranque() {
  const lineas = [];
  let neto = 0; // centavos que suben el patrimonio
  const repartidas = new Set(repartosArranque().map((r) => r.cuenta));
  $$('#arr-filas input[data-arr]').forEach((i) => {
    if (!i.value.trim() || repartidas.has(i.dataset.arr)) return;
    const tr = i.closest('tr');
    const libros = Number(tr.querySelector('[data-libros]').dataset.libros);
    const dif = C.centavos(leerMonto(i.value)) - C.centavos(libros);
    if (!dif) return;
    const v = C.pesos(Math.abs(dif));
    const pas = C.tipoDe(i.dataset.arr) === 'pasivo';
    const alDebe = pas ? dif < 0 : dif > 0;
    lineas.push(alDebe ? { cuenta: i.dataset.arr, debe: v, haber: 0 } : { cuenta: i.dataset.arr, debe: 0, haber: v });
    neto += pas ? -dif : dif;
  });
  if (neto > 0) lineas.push({ cuenta: '3.1', debe: 0, haber: C.pesos(neto) });
  else if (neto < 0) lineas.push({ cuenta: '3.1', debe: C.pesos(-neto), haber: 0 });
  return { lineas, neto: C.pesos(neto) };
}

function difArranque() {
  // Con reparto por resumen, el saldo real de la tarjeta es la suma (no se escribe a mano).
  $$('#arr-filas tr.arr-reparto').forEach((tr) => {
    const i = $(`#arr-filas input[data-arr="${tr.dataset.de}"]`);
    if (tr.hidden) { i.readOnly = false; return; }
    const total = [...tr.querySelectorAll('input[data-rep]')].reduce((s, x) => s + C.centavos(leerMonto(x.value) > 0 ? leerMonto(x.value) : 0), 0);
    i.readOnly = true;
    i.value = total ? formato.format(C.pesos(total)) : '';
  });
  $$('#arr-filas tr').forEach((tr) => {
    const i = tr.querySelector('input');
    const td = tr.querySelector('.arr-dif');
    if (!i || !td) return;
    const libros = Number(tr.querySelector('[data-libros]').dataset.libros);
    const dif = i.value.trim() ? C.pesos(C.centavos(leerMonto(i.value)) - C.centavos(libros)) : 0;
    td.textContent = C.centavos(dif) ? (dif > 0 ? '+ ' : '− ') + plata(Math.abs(dif)) : '';
  });
  const { lineas, neto } = lineasArranque();
  const reps = repartosArranque();
  const partes = [];
  if (lineas.length) partes.push(`Se carga un asiento de apertura con ${lineas.length - 1} ${lineas.length === 2 ? 'cuenta' : 'cuentas'}: el patrimonio inicial ${C.centavos(neto) >= 0 ? 'sube' : 'baja'} ${plata(Math.abs(neto))} (3.1 Saldos iniciales).`);
  if (reps.length) {
    const total = reps.reduce((s, r) => s + C.centavos(r.monto), 0);
    partes.push(`Deuda de tarjetas por resumen: ${reps.length} ${reps.length === 1 ? 'asiento' : 'asientos'} de apertura (uno por resumen) por ${plata(C.pesos(total))} contra 3.1 Saldos iniciales.`);
  }
  $('#arr-resumen').textContent = partes.join(' ') || 'Poné el saldo real de las cuentas que no coinciden. Las que dejes vacías quedan como están.';
}

/** Abre o cierra el reparto por resumen de una tarjeta. */
function alternarRepartoArranque(cod) {
  const tr = $(`#arr-filas tr.arr-reparto[data-de="${cod}"]`);
  const b = $(`#arr-filas [data-repartir="${cod}"]`);
  tr.hidden = !tr.hidden;
  b.setAttribute('aria-expanded', String(!tr.hidden));
  b.textContent = tr.hidden ? 'Cargar por resumen' : 'Cargar el total (sin repartir)';
  if (!tr.hidden) tr.querySelector('input').focus();
  difArranque();
}

async function abrirArranque() {
  const dlg = $('#dlg-arranque');
  $('#arr-mes').value = app.mes;
  $('#arr-filas').innerHTML = '';
  await renderArranque();
  dlg.returnValue = '';
  dlg.showModal();
  const ok = await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true }));
  if (!ok) return;
  const mes = $('#arr-mes').value;
  const { lineas } = lineasArranque();
  const reps = repartosArranque();
  if (!lineas.length && !reps.length) { toast('No hay diferencias: no hace falta cargar nada'); return; }
  if (mesCerrado(mes)) { toast(`${nombreMes(mes)} está cerrado: reabrilo para cargar los saldos.`, true); return; }
  const pin = await pedirPin('Saldos al empezar', `Se carga${reps.length ? 'n los asientos' : ' un asiento'} de apertura al 1/${mes.slice(5)}/${mes.slice(0, 4)} con los saldos reales contra 3.1 Saldos iniciales. Lo ya cargado no se toca.`);
  if (!pin) return;
  const fin = ultimoDia(C.mesAnterior(mes)).split('-').reverse().join('/');
  const base = { fecha: mes + '-01', concepto: `${PREFIJO_ARRANQUE} (${MESES[Number(mes.slice(5)) - 1]} ${mes.slice(0, 4)})`, tipo: 'apertura', origen: 'manual', vencimiento: '', pin };
  const asientos = [];
  if (lineas.length) asientos.push(Object.assign({ id: nuevoId(), cuotas: '', notas: 'Diferencia entre el saldo real y el que tenía la app al ' + fin, lineas }, base));
  // Uno por resumen: la tarjeta lleva en cuotas "resumen AAAA-MM" para que Tarjetas a pagar lo ponga en ese resumen.
  reps.forEach((r) => {
    const f = C.fechasResumen(datosTarjeta(cuenta(r.cuenta)), r.mes);
    asientos.push(Object.assign({ id: nuevoId(), cuotas: 'resumen ' + r.mes, notas: `Deuda al ${fin} que se paga en el resumen ${nombreResumen({ mes: r.mes, vence: f.vence }).replace('A pagar en ', 'de ')}`,
      lineas: [{ cuenta: '3.1', debe: r.monto, haber: 0 }, { cuenta: r.cuenta, debe: 0, haber: r.monto }] }, base));
  });
  const hechos = [];
  const deshacer = async () => { try { for (const id of hechos.slice().reverse()) await api('asientoBorrar', { id, pin }); await cargar(); toast('Deshecho'); } catch (e) { toast(e.message, true); } };
  try {
    for (const a of asientos) { await api('asientoGuardar', a); hechos.push(a.id); }
    await cargar();
    toast('Saldos cargados ✓', false, { texto: 'Deshacer', hacer: deshacer });
  } catch (e) { toast(e.message, true); }
}

// ───────────────────────── Facturas a pagar (2.24.0; devengado desde 2.25.0, script v18) ─────────────────────────
// Pedido de la usuaria: anotar cada factura al llegar (monto y vencimiento), verla en una lista y en Avisos, y
// elegir el medio recién al pagarla. Criterio de lo devengado (decisión de la usuaria, 2.25.0): al anotarla el
// script carga el gasto con la fecha de la factura contra "Servicios e impuestos a pagar" (pasivo, uso deuda) y al
// pagarla se cancela la deuda: deuda (D) [+ recargo por mora a intereses (D)] / medio (H). Si se paga con tarjeta,
// la deuda pasa a la tarjeta y entra en su resumen. Las facturas de la v17 (sin asiento) se pagan como gasto directo.

const hayVencimientos = () => !!(app.estado && Array.isArray(app.estado.vencimientos) && (app.estado.version || 0) >= 18);
const facturasPendientes = () => (hayVencimientos() ? app.estado.vencimientos.filter((v) => !v.pagado && v.paga !== 'otro') : [])
  .sort((a, b) => (a.vencimiento < b.vencimiento ? -1 : a.vencimiento > b.vencimiento ? 1 : 0));
const diasHasta = (f) => Math.round((new Date(f + 'T00:00') - new Date(hoyIso() + 'T00:00')) / 86400000);
/** La factura de la que es el gasto (asiento) o el pago (pagado) un asiento. */
const facturaDeAsiento = (id) => ((app.estado && app.estado.vencimientos) || []).find((v) => v.asiento === id || v.pagado === id) || null;
/** Cuentas del pasivo que dicen "a pagar" (pedido de la usuaria: todas siguen las reglas de las facturas). */
const cuentasAPagar = () => cuentas().filter((c) => C.tipoDe(c.codigo) === 'pasivo' && esHoja(c.codigo) && activa(c) && !c.moneda
  && /a pagar/.test(sinAcentos(c.nombre)));
/** Mes del gasto de una factura (para saber si quedó en un mes cerrado). */
const mesGastoFactura = (v) => (v.asiento ? String(v.fecha || '').slice(0, 7) : '');

/** Mes de una factura: el de su vencimiento (así se agrupan los pagos). */
const mesFactura = (v) => v.vencimiento.slice(0, 7);
// Con mayúscula inicial (pedido de la usuaria): "Dic 26".
const mesCorto = (m) => { const n = MESES[Number(m.slice(5, 7)) - 1]; return `${n.charAt(0).toUpperCase()}${n.slice(1, 3)} ${m.slice(2, 4)}`; };
/**
 * Débito automático (2.30.0, script v20, decisión de la usuaria): la factura se paga sola el día del vencimiento con
 * `medio`. Desde ese día queda "Débito a confirmar" hasta que se confirma (un toque, o todos juntos): no se registra solo
 * porque el débito puede rebotar o venir por otro monto, y se controla contra el extracto.
 */
const hayDebitos = () => ((app.estado && app.estado.version) || 0) >= 20;
/**
 * Facturas compartidas (2.31.0, script v21, decisión de la usuaria): la parte de la otra persona no es gasto propio sino
 * un crédito en su cuenta corriente (uso crédito). El gasto devengado queda: categoría (D, lo propio) + cuenta corriente
 * (D, lo suyo) / cuenta a pagar (H, el total). Su reintegro la cancela con una Transferencia; lo que una paga por la
 * otra va como Gasto con medio = la cuenta corriente.
 */
const hayCompartidas = () => ((app.estado && app.estado.version) || 0) >= 21;
const hayPagaOtro = () => ((app.estado && app.estado.version) || 0) >= 22;
/** v23: una factura pagada se puede marcar como compartida (y cambiar sus notas). */
const hayCompartirPagada = () => ((app.estado && app.estado.version) || 0) >= 23;
/** Lo que le toca a la casa de una factura (2.33.3, pedido de la usuaria): el total menos la parte de la otra persona. */
const miParte = (v) => (v.comparte ? C.pesos(C.centavos(v.monto) - C.centavos(parteAjena(v.monto, v.parte))) : Number(v.monto) || 0);
const parteAjena = (monto, parte) => C.pesos(Math.round(C.centavos(monto) * (Number(parte) || 0) / 100));
const debitoAConfirmar = (v) => !v.pagado && v.debito === 'si' && !!v.medio && diasHasta(v.vencimiento) <= 0;
const estadoFactura = (v) => (v.pagado ? 'pagada' : v.paga === 'otro' ? 'otro' : debitoAConfirmar(v) ? 'confirmar' : diasHasta(v.vencimiento) < 0 ? 'vencida' : 'pendiente');

/** Columnas de la grilla: clave, título y valor para ordenar. */
const COLS_FACTURAS = [
  ['mes', 'Mes', (v) => mesFactura(v)],
  ['vence', 'Vence', (v) => v.vencimiento],
  ['concepto', 'Concepto', (v) => sinAcentos(v.concepto)],
  ['categoria', 'Categoría', (v) => sinAcentos(nombreCuenta(v.cuenta) || '')],
  ['deuda', 'Cuenta a pagar', (v) => sinAcentos(nombreCuenta(v.deuda) || '')],
  ['medio', 'Medio de pago', (v) => sinAcentos(nombreCuenta(medioFactura(v)) || '')],
  ['monto', 'Monto total', (v) => Number(v.monto) || 0],
  ['miparte', 'Mi parte', (v) => miParte(v)],
  ['estado', 'Estado', (v) => ({ confirmar: 0, vencida: 0, pendiente: 1, otro: 2, pagada: 2 })[estadoFactura(v)]],
];

/** Filtros con que arranca A pagar (2.46.5, pedido de la usuaria): el mes del calendario de arriba y las sin pagar. */
function filtrosFacturasIniciales() {
  return { mes: app.mes || '', estado: 'sin', cuenta: '', deuda: '', medio: '', debito: '', texto: '', criterios: [{ k: 'vence', dir: 1 }] };
}

/** Al entrar a A pagar los filtros vuelven a los de arranque (conserva el orden elegido). */
function entrarAPagar() {
  const orden = app.vencF ? { criterios: app.vencF.criterios } : {};
  app.vencF = Object.assign(filtrosFacturasIniciales(), orden);
  app.vencVer = '';
  seccionesAPagar().forEach((d) => { d.open = true; }); // al entrar, todo expandido (2.67.1, pedido de la usuaria)
  app.abrirResumenes = true; // también los resúmenes de las tarjetas (2.67.2)
}

/** Las secciones de A pagar que se ven (Facturas, Tarjetas, Para confirmar) y su botón único de Expandir / Contraer todo. */
const seccionesAPagar = () => $$('#sub-apagar > details').filter((d) => !d.hidden);
function actualizarBotonAPagar() {
  const b = $('#btn-apagar-todo');
  const secs = seccionesAPagar();
  const algo = secs.some((d) => d.open);
  b.hidden = !secs.length;
  b.setAttribute('aria-expanded', String(algo));
  b.querySelector('.txt').textContent = algo ? 'Contraer todo' : 'Expandir todo';
}
function alternarAPagarTodo() {
  const abrir = !seccionesAPagar().some((d) => d.open);
  seccionesAPagar().forEach((d) => { d.open = abrir; });
  $$('#tarjetas-lista details').forEach((d) => { d.open = abrir; }); // y los resúmenes de cada tarjeta
  actualizarBotonAPagar();
}

/** Filtros de la grilla (en memoria, por pantalla): mes, estado, categoría, cuenta a pagar, medio, débito automático y texto. */
function filtrosFacturas(todas) {
  // Por defecto, solo las sin pagar (pedido de la usuaria, 2.29.4); se ve como chip y se quita con ×.
  const f = app.vencF || (app.vencF = filtrosFacturasIniciales());
  const opciones = (lista, valor, todos) => `<option value="">${todos}</option>` + lista.map(([k, t]) => `<option value="${esc(k)}"${k === valor ? ' selected' : ''}>${esc(t)}</option>`).join('');
  const unicos = (fn) => [...new Set(todas.map(fn).filter(Boolean))];
  const porNombre = (cods) => cods.map((c) => [c, nombreCuenta(c) || c]).sort((a, b) => a[1].localeCompare(b[1], 'es'));
  $('#venc-filtros').innerHTML = `
    <select data-vf="mes" aria-label="Mes">${opciones([...new Set(unicos(mesFactura).concat(f.mes ? [f.mes] : []))].sort().map((m) => [m, mesCorto(m)]), f.mes, 'Todos los meses')}</select>
    <select data-vf="estado" aria-label="Estado">${opciones([['confirmar', 'Débitos a confirmar'], ['otro', 'Las paga la otra persona'], ['pagada', 'Pagadas'], ['pendiente', 'Pendientes'], ['sin', 'Sin pagar (pendientes y vencidas)'], ['vencida', 'Vencidas']], f.estado, 'Todos los estados')}</select>
    <select data-vf="cuenta" aria-label="Categoría">${opciones(porNombre(unicos((v) => v.cuenta)), f.cuenta, 'Todas las categorías')}</select>
    <select data-vf="deuda" aria-label="Cuenta a pagar">${opciones(porNombre(unicos((v) => v.deuda)), f.deuda, 'Todas las cuentas a pagar')}</select>
    <select data-vf="medio" aria-label="Medio de pago">${opciones(porNombre(unicos((v) => medioFactura(v))), f.medio, 'Todos los medios')}</select>
    ${hayDebitos() ? `<select data-vf="debito" aria-label="Débito automático">${opciones([['si', 'Con débito automático'], ['no', 'Sin débito automático']], f.debito, 'Con y sin débito')}</select>` : ''}
    <input data-vf="texto" type="search" placeholder="Buscar concepto o nota" aria-label="Buscar concepto o nota" value="${esc(f.texto)}">
`;
  const ESTADOS = { sin: 'Sin pagar', otro: 'Las paga la otra persona', confirmar: 'Débitos a confirmar', pendiente: 'Pendientes', vencida: 'Vencidas', pagada: 'Pagadas' };
  const etiquetas = { mes: mesCorto, estado: (x) => ESTADOS[x], cuenta: nombreCuenta, deuda: nombreCuenta, medio: nombreCuenta, debito: (x) => (x === 'si' ? 'Con débito automático' : 'Sin débito automático'), texto: (x) => `"${x}"` };
  const chips = Object.keys(etiquetas).filter((k) => f[k] && String(f[k]).trim())
    .map((k) => `<span class="chip">${esc(etiquetas[k](f[k]) || f[k])}<button type="button" data-vf-quitar="${k}" aria-label="Quitar filtro">×</button></span>`);
  $('#venc-chips').innerHTML = chips.length ? chips.join('') + '<button type="button" class="enlace" data-vf-limpiar>Limpiar filtros</button>' : '';
  const t = sinAcentos(f.texto.trim());
  return todas.filter((v) => (!f.mes || mesFactura(v) === f.mes)
    && (!f.estado || (f.estado === 'sin' ? !v.pagado && v.paga !== 'otro' : estadoFactura(v) === f.estado))
    && (!f.cuenta || v.cuenta === f.cuenta) && (!f.deuda || v.deuda === f.deuda) && (!f.medio || medioFactura(v) === f.medio)
    && (!f.debito || (v.debito === 'si') === (f.debito === 'si'))
    && (!t || sinAcentos(v.concepto + ' ' + (v.notas || '')).includes(t)));
}

function renderFacturas() {
  const sec = $('#venc-sec');
  if (!sec) return;
  sec.hidden = !hayVencimientos();
  if (sec.hidden) return;
  // Todas las que trae la planilla: las sin pagar y las pagadas de los últimos meses (2.29.0: con filtros y orden).
  const todas = app.estado.vencimientos.slice();
  const lista = filtrosFacturas(todas);
  app.vencLista = lista;
  // Selección con casillas (2.53.0): solo cuenta lo que se ve; al cambiar los filtros se sueltan las que salieron de la grilla.
  const sel = selFacturas();
  const visibles = new Set(lista.map((v) => v.id));
  [...sel].forEach((id) => { if (!visibles.has(id)) sel.delete(id); });
  // El título sigue a los filtros (2.46.7, pedido de la usuaria): sin pagar de lo que se ve en la grilla.
  const pend = lista.filter((v) => !v.pagado && v.paga !== 'otro');
  const total = pend.reduce((s, v) => s + C.centavos(v.monto), 0);
  $('#venc-total').textContent = pend.length ? `${pend.length} sin pagar · ${plata(C.pesos(total))}` : (lista.length ? 'nada pendiente ✓' : 'ninguna con estos filtros');
  const aConfirmar = todas.filter(debitoAConfirmar).length;
  $('#btn-venc-confirmar').hidden = !aConfirmar;
  $('#btn-venc-confirmar').textContent = `✓ Confirmar débitos (${aConfirmar})`;
  const f = app.vencF;
  // Orden por una o varias columnas (Shift + clic en un título suma otra): se compara en el orden de los criterios.
  const criterios = (f.criterios || []).map((c) => ({ col: COLS_FACTURAS.find((x) => x[0] === c.k), dir: c.dir })).filter((c) => c.col);
  lista.sort((a, b) => {
    for (const c of criterios) {
      const x = c.col[2](a);
      const y = c.col[2](b);
      if (x !== y) return (x < y ? -1 : 1) * c.dir;
    }
    return a.vencimiento < b.vencimiento ? -1 : a.vencimiento > b.vencimiento ? 1 : 0;
  });
  const filas = lista.map((v) => {
    const n = diasHasta(v.vencimiento);
    // Los mismos tres estados que el filtro: Pendiente (con cuántos días faltan si son 3 o menos), Vencida, Pagada.
    // Débito automático (2.55.0, pedido de la usuaria): se ve en Medio de pago en todas, también en las pagadas.
    const deb = v.debito === 'si' ? ' <span class="etiqueta deb-aut" title="Se paga sola por débito automático">débito aut.</span>' : '';
    const cuando = v.pagado ? '<span class="etiqueta">Pagada</span>'
      : v.paga === 'otro' ? `<span class="etiqueta" title="Tu parte (${plata(C.pesos(C.centavos(v.monto) - C.centavos(parteAjena(v.monto, v.parte))))}) se la debés en ${esc(nombreCuenta(v.comparte))}">La paga la otra persona</span>` : debitoAConfirmar(v) ? '<span class="etiqueta negativo">Débito a confirmar</span>'
      : n < 0 ? '<span class="etiqueta negativo">Vencida</span>'
        : `<span class="nota">Pendiente</span>${n === 0 ? ' <span class="etiqueta">vence hoy</span>' : n <= 3 ? ` <span class="etiqueta">en ${n} ${n === 1 ? 'día' : 'días'}</span>` : ''}`;
    const cerrada = !sinMesCerrado(v); // gasto en un mes cerrado: el borrado es una anulación con contraasiento
    const acciones = (v.pagado ? (hayCompartirPagada() ? '<button type="button" class="icono" data-venc-editar aria-label="Modificar (notas y si es compartida)" title="Modificar (notas y si es compartida)">✎</button>' : '')
      : (v.paga === 'otro' ? '' : debitoAConfirmar(v) ? '<button type="button" class="secundario" data-venc-confirmar title="Registrar el pago por débito con la fecha del vencimiento">Confirmar débito</button>'
        : '<button type="button" class="secundario" data-venc-pagar>Pagar</button>')
      + '<button type="button" class="icono" data-venc-editar aria-label="Modificar" title="Modificar">✎</button><button type="button" class="icono" data-venc-borrar aria-label="Borrar"' + (cerrada ? ' title="Borrar: su gasto es de un mes cerrado, se anula con un contraasiento de hoy"' : ' title="Borrar"') + '>🗑</button>')
      + '<button type="button" class="icono" data-venc-repetir aria-label="Repetir: anotar otra igual" title="Repetir: anotar otra igual">↻</button><button type="button" class="icono" data-venc-clonar aria-label="Clonar para el resto del año" title="Clonar para el resto del año">⧉</button>';
    const clases = [v.id === app.vencVer ? 'fila-origen' : '', v.pagado || v.paga === 'otro' ? 'hecho' : '', sel.has(v.id) ? 'sel' : ''].filter(Boolean).join(' ');
    return `<tr data-venc="${esc(v.id)}"${clases ? ` class="${clases}"` : ''}><td class="v-sel"><input type="checkbox" data-venc-sel aria-label="Seleccionar ${esc(v.concepto)}"${sel.has(v.id) ? ' checked' : ''}></td><td data-l="Mes" class="v-mes">${mesCorto(mesFactura(v))}</td><td data-l="Vence">${fechaDMA(v.vencimiento)}</td>
      <td class="v-concepto">${esc(v.concepto)}${v.periodo ? ` <span class="etiqueta" title="Se repite: ${esc(v.periodo)}">${esc(v.periodo)}</span>` : ''}${v.comparte ? ` <span class="etiqueta" title="${esc(nombreCuenta(v.comparte))}: ${plata(parteAjena(v.monto, v.parte))}">compartida ${formato.format(Number(v.parte)).replace(/,00$/, '')} %</span>` : ''}${v.notas ? `<br><small class="nota">${esc(v.notas)}</small>` : ''}</td>
      <td data-l="Categoría" class="v-angosta">${esc(v.cuenta ? nombreCuenta(v.cuenta) : '')}</td><td data-l="Cuenta a pagar" class="v-angosta">${esc(v.deuda ? nombreCuenta(v.deuda) : '')}</td>
      <td data-l="Medio de pago" class="v-angosta"${v.pagado && v.medio && medioFactura(v) !== v.medio ? ` title="Previsto: ${esc(nombreCuenta(v.medio))}"` : ''}>${medioFactura(v) ? esc(nombreCuenta(medioFactura(v))) : '<span class="nota">—</span>'}${deb}</td><td class="num" data-l="Monto total">${Number(v.monto) ? plata(v.monto) : ''}</td><td class="num v-miparte${v.comparte ? '' : ' v-igual'}" data-l="Mi parte">${Number(v.monto) ? plata(miParte(v)) : ''}</td><td class="v-estado">${cuando}</td><td class="venc-acc">${acciones}</td></tr>`;
  }).join('');
  const suma = lista.reduce((s, v) => s + C.centavos(v.monto), 0);
  const th = COLS_FACTURAS.map(([k, t]) => {
    const pos = (f.criterios || []).findIndex((c) => c.k === k);
    const activo = pos >= 0;
    const dir = activo ? f.criterios[pos].dir : 0;
    return `<th class="${k === 'monto' || k === 'miparte' ? 'num ' : ''}${k === 'categoria' || k === 'deuda' || k === 'medio' ? 'v-angosta' : ''}" aria-sort="${activo ? (dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" class="th-orden" data-vorden="${k}"${activo && f.criterios.length > 1 ? ` data-prioridad="${pos + 1}"` : ''} title="Ordenar por ${t.toLowerCase()} (con Shift se suma como otro criterio)">${t}</button></th>`;
  }).join('');
  $('#venc-lista').innerHTML = !todas.length ? '<p class="nota">No hay facturas anotadas. Anotalas cuando llegan y pagalas desde acá.</p>'
    : !filas ? '<p class="nota">Ninguna factura coincide con los filtros.</p>'
      : `<div class="tabla-caja"><label class="check venc-sel-movil"><input type="checkbox" data-venc-sel-todas> Seleccionar todas las que se ven</label><table class="tabla venc-tabla"><thead><tr><th class="v-sel"><input type="checkbox" data-venc-sel-todas aria-label="Seleccionar todas las facturas que se ven" title="Seleccionar todas las que se ven"></th>${th}<th>Acciones</th></tr></thead><tbody>${filas}</tbody>
        <tfoot><tr><td colspan="7">${lista.length} ${lista.length === 1 ? 'factura' : 'facturas'}${lista.length !== todas.length ? ` de ${todas.length}` : ''}</td><td class="num">${plata(C.pesos(suma))}</td><td class="num">${plata(C.pesos(lista.reduce((t, v) => t + C.centavos(miParte(v)), 0)))}</td><td colspan="2"></td></tr></tfoot></table></div>`;
  actualizarSeleccionFacturas();
}

/** Facturas marcadas con la casilla (ids). */
const selFacturas = () => (app.vencSel = app.vencSel || new Set());

/**
 * ¿La factura tiene su gasto en un mes abierto? Con el gasto en un mes cerrado no se borra: se ANULA con un contraasiento
 * con fecha de hoy (criterio contable: un período cerrado no se modifica, se corrige en el abierto; 2.53.6). Clonarla
 * sí se puede en cualquier caso (2.53.5): no toca ese mes, las copias van a meses abiertos.
 */
const sinMesCerrado = (v) => !(v.asiento && mesCerrado(mesGastoFactura(v)));

/** Casillas de "todas", texto de los botones de clonar y eliminar según lo marcado. */
function actualizarSeleccionFacturas() {
  const sel = selFacturas();
  const lista = app.vencLista || [];
  const n = lista.filter((v) => sel.has(v.id)).length;
  $$('#venc-lista [data-venc-sel-todas]').forEach((c) => { c.checked = n > 0 && n === lista.length; c.indeterminate = n > 0 && n < lista.length; });
  // Como "Eliminar seleccionadas": los dos botones aparecen solo cuando hay filas marcadas.
  const clon = $('#btn-venc-clonar');
  clon.hidden = !n;
  clon.textContent = `⧉ Clonar seleccionadas (${n})`;
  const del = $('#btn-venc-eliminar');
  del.hidden = !n;
  del.textContent = `🗑 Eliminar seleccionadas (${n})`;
}

async function dialogoFactura(base = {}) {
  if (!hayVencimientos()) { toast('Para las facturas a pagar hay que pegar el script nuevo de la planilla (versión 18).', true); return; }
  const pagada = !!(base.id && base.pagado);
  if (pagada && !hayCompartirPagada()) { toast('Esa factura ya está pagada: para cambiarla, borrá el pago (la factura vuelve a quedar pendiente).', true); return; }
  const dlg = $('#dlg-venc');
  // Gasto en un mes cerrado: solo se cambian el medio previsto y las notas (el asiento no se toca).
  const cerrado = !!(base.id && mesGastoFactura(base) && mesCerrado(mesGastoFactura(base)));
  $('#venc-titulo').textContent = pagada ? 'Modificar la factura pagada' : base.id ? 'Modificar la factura' : 'Anotar una factura a pagar';
  $('#venc-nota').textContent = pagada
    ? (cerrado ? `Esta factura ya está pagada y su gasto quedó en ${nombreMes(mesGastoFactura(base))}, que está cerrado: solo podés cambiar las notas.`
      : 'Esta factura ya está pagada: podés cambiar las notas y marcarla como compartida (tu parte queda como gasto y la de la otra persona pasa a la cuenta corriente, a cobrar). El pago no cambia. Para cambiar el resto, borrá el pago.')
    : cerrado
    ? `El gasto de esta factura quedó en ${nombreMes(mesGastoFactura(base))}, que está cerrado: solo podés cambiar el medio previsto y las notas. Para corregir el resto, borrala (se anula) y anotala de nuevo.`
    : base.id && !base.asiento
      ? 'Esta factura se anotó sin asiento (versión anterior). Al guardarla se registra el gasto en el mes del vencimiento, contra "Servicios e impuestos a pagar".'
      : 'El gasto se registra en el mes del vencimiento y la deuda queda «a pagar» hasta que la pagues.';
  $('#venc-concepto').value = base.concepto || '';
  $('#venc-cuenta').innerHTML = opcionesAgrupadas(categoriasGasto(), base.cuenta || '', 'Elegí…');
  const aPagar = cuentasAPagar();
  $('#venc-deuda').innerHTML = aPagar.length ? opcionesAgrupadas(aPagar, base.deuda || (aPagar.find((c) => /servicio|impuesto/.test(sinAcentos(c.nombre))) || aPagar[0]).codigo, '')
    : '<option value="">Servicios e impuestos a pagar (se crea sola)</option>';
  $('#venc-monto').value = Number(base.monto) ? formato.format(Number(base.monto)) : '';
  $('#venc-fecha').value = base.vencimiento || '';
  $('#venc-medio').innerHTML = opcionesAgrupadas(medios().concat(tarjetas()), base.medio || '', 'Lo decido al pagar');
  $('#venc-campo-debito').hidden = !hayDebitos();
  $('#venc-campo-comparte').hidden = !hayCompartidas();
  $('#venc-compartida').checked = !!base.comparte;
  $('#venc-paga').value = base.paga === 'otro' ? 'otro' : '';
  $('#venc-campo-paga').hidden = !hayPagaOtro();
  $('#venc-parte').value = base.comparte ? formato.format(Number(base.parte) || 50).replace(/,00$/, '') : '50';
  const ctas = creditos();
  const sugerida = base.comparte || (ctas.find((c) => /compartid|corriente/.test(sinAcentos(c.nombre))) || {}).codigo || '';
  $('#venc-comparte').innerHTML = opcionesAgrupadas(ctas, sugerida, sugerida ? '' : 'Cta. cte. gastos compartidos (se crea sola)');
  const previaComparte = () => {
    $('#venc-comparte-datos').hidden = !$('#venc-compartida').checked;
    const otro = $('#venc-compartida').checked && $('#venc-paga').value === 'otro';
    $('#venc-campo-medio').hidden = otro;
    $('#venc-campo-debito').hidden = otro || !hayDebitos();
    const monto = leerMonto($('#venc-monto').value) || 0;
    const parte = leerMonto($('#venc-parte').value) || 0;
    const suya = parteAjena(monto, parte);
    $('#venc-comparte-previa').textContent = otro && monto > 0 && parte > 0 && parte < 100
      ? `La paga la otra persona: tu gasto es ${plata(C.pesos(C.centavos(monto) - C.centavos(suya)))} y se lo debés en la cuenta corriente (se compensa con su reintegro). No queda nada a pagar de tu lado; las compensaciones siguen por ${plata(monto)}.`
      : monto > 0 && parte > 0 && parte <= 100
      ? `Gasto de ustedes ${plata(C.pesos(C.centavos(monto) - C.centavos(suya)))} y ${plata(suya)} a cobrar en la cuenta corriente; la factura sigue por ${plata(monto)}.` : '';
  };
  $('#venc-compartida').onchange = previaComparte;
  $('#venc-parte').oninput = previaComparte;
  $('#venc-monto').oninput = previaComparte;
  $('#venc-paga').onchange = previaComparte;
  previaComparte();
  $('#venc-compartida').disabled = cerrado;
  $('#venc-parte').disabled = cerrado;
  $('#venc-comparte').disabled = cerrado;
  $('#venc-paga').disabled = cerrado || pagada;
  $('#venc-debito').checked = base.debito === 'si';
  $('#venc-debito').disabled = pagada;
  $('#venc-medio').disabled = pagada;
  $('#venc-notas').value = base.notas || '';
  // Se repite (2.54.0): mensual, bimestral, trimestral o semestral; el clonado lo usa para repetir la factura.
  const marcarPeriodo = (p) => $$('#venc-periodo button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.p === p)));
  marcarPeriodo(base.periodo || '');
  $('#venc-periodo').onclick = (e) => { const b = e.target.closest('button[data-p]'); if (b) marcarPeriodo(b.dataset.p); };
  // Varios vencimientos de una vez: al anotar una factura nueva y también al modificar una que está pendiente
  // (la actual se modifica y cada fecha agregada crea otra factura igual). No en las pagadas ni en las de un mes cerrado.
  $('#venc-extra').hidden = pagada || cerrado;
  $('#venc-extra').open = false;
  $('#venc-extra-nota').textContent = base.id
    ? 'Para lo que se paga varias veces por mes o en fechas que cambian (por ejemplo, las sesiones de psicología). Esta factura se modifica y cada fecha que agregues crea otra factura nueva igual a esta; si el monto es distinto, escribilo.'
    : 'Para lo que se paga varias veces por mes o en fechas que cambian (por ejemplo, las sesiones de psicología). Cada fecha que agregues crea otra factura igual a esta; si el monto es distinto, escribilo.';
  $('#venc-extra-lista').innerHTML = '';
  $('#venc-extra-agregar').onclick = () => {
    $('#venc-extra').open = true;
    $('#venc-extra-lista').insertAdjacentHTML('beforeend', `<div class="fila-campos venc-extra-fila">
      <label>Vence<input type="date" data-vx="fecha"></label>
      <label>Monto <small class="nota">(vacío = el mismo)</small><input inputmode="decimal" data-vx="monto" placeholder="$ 0,00"></label>
      <button type="button" class="icono" data-vx-quitar aria-label="Quitar este vencimiento" title="Quitar">×</button></div>`);
    const f = $$('#venc-extra-lista [data-vx="fecha"]').pop();
    if (f) f.focus();
  };
  $('#venc-extra-lista').onclick = (e) => { const q = e.target.closest('[data-vx-quitar]'); if (q) q.closest('.venc-extra-fila').remove(); };
  ['#venc-concepto', '#venc-cuenta', '#venc-deuda', '#venc-monto', '#venc-fecha'].forEach((s) => { $(s).disabled = cerrado || pagada; });
  dlg.returnValue = '';
  dlg.showModal();
  $(cerrado ? '#venc-medio' : '#venc-concepto').focus();
  const ok = await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true }));
  if (!ok) return;
  const datos = {
    id: base.id || nuevoId(), concepto: $('#venc-concepto').value.trim(), cuenta: $('#venc-cuenta').value, deuda: cerrado ? '' : $('#venc-deuda').value,
    monto: leerMonto($('#venc-monto').value) || 0, vencimiento: $('#venc-fecha').value,
    medio: $('#venc-medio').value, notas: $('#venc-notas').value.trim(), debito: hayDebitos() && $('#venc-debito').checked ? 'si' : '',
    periodo: (($('#venc-periodo [aria-checked="true"]') || {}).dataset || {}).p || '',
  };
  if (hayCompartidas() && $('#venc-compartida').checked) {
    datos.compartida = true;
    datos.comparte = $('#venc-comparte').value;
    datos.parte = leerMonto($('#venc-parte').value) || 0;
    if (!(datos.parte > 0 && datos.parte <= 100)) { toast('La parte de la otra persona va de 1 a 100 %', true); return; }
    if (hayPagaOtro() && $('#venc-paga').value === 'otro') {
      if (datos.parte >= 100) { toast('Si la paga entera la otra persona y no te toca nada, no es un gasto de ustedes: no hace falta anotarla.', true); return; }
      Object.assign(datos, { paga: 'otro', medio: '', debito: '' });
    }
  }
  if (datos.debito && !datos.medio && datos.paga !== 'otro') { toast('Con débito automático, elegí en "Medio de pago" la cuenta o tarjeta donde se debita', true); return; }
  if (!datos.concepto || !datos.vencimiento) { toast('Faltan el concepto o el vencimiento', true); return; }
  // Sin fecha de factura (pedido de la usuaria, 2.29.7): el gasto va al día 1 del mes del vencimiento, el mismo mes de la
  // columna Mes. Si se modifica sin cambiar el mes del vencimiento, conserva la fecha que tenía.
  datos.fecha = base.fecha && base.fecha.slice(0, 7) === datos.vencimiento.slice(0, 7) ? base.fecha : datos.vencimiento.slice(0, 7) + '-01';
  if (!datos.cuenta || !(datos.monto > 0)) { toast('Faltan la categoría o el monto: con ellos se registra el gasto', true); return; }
  if (!cerrado && mesCerrado(datos.fecha.slice(0, 7))) { toast(`${nombreMes(datos.fecha.slice(0, 7))} está cerrado: la factura va con fecha de un mes abierto.`, true); return; }
  // Otros vencimientos de la misma factura (2.48.0): cada fecha es una factura igual, con su monto o el mismo.
  const extras = $$('#venc-extra-lista .venc-extra-fila').map((r) => ({ vencimiento: r.querySelector('[data-vx="fecha"]').value, monto: leerMonto(r.querySelector('[data-vx="monto"]').value) || 0 }))
    .filter((x) => x.vencimiento || x.monto);
  if (extras.some((x) => !x.vencimiento)) { toast('Falta la fecha de uno de los vencimientos que agregaste', true); return; }
  const cerradoExtra = extras.find((x) => mesCerrado(x.vencimiento.slice(0, 7)));
  if (cerradoExtra) { toast(`${nombreMes(cerradoExtra.vencimiento.slice(0, 7))} está cerrado: el vencimiento del ${fechaDMA(cerradoExtra.vencimiento)} iría a un mes cerrado.`, true); return; }
  const otras = extras.map((x) => Object.assign({}, datos, { id: nuevoId(), vencimiento: x.vencimiento, monto: x.monto || datos.monto, fecha: x.vencimiento.slice(0, 7) + '-01' }));
  // Control de duplicadas (2.46.4, pedido de la usuaria: con el filtro "Sin pagar" no veía la ya pagada y la cargó dos veces).
  // Mira todas las facturas, no solo las que muestra la grilla.
  const cambiaClave = !base.id || base.cuenta !== datos.cuenta || String(base.vencimiento || '').slice(0, 7) !== datos.vencimiento.slice(0, 7)
    || sinAcentos(String(base.concepto || '').trim()) !== sinAcentos(datos.concepto);
  if (cambiaClave) {
    const dup = facturasParecidas(datos);
    if (dup.length) {
      const lista = dup.map((v) => `• ${v.concepto} · ${nombreCuenta(v.cuenta)} · vence ${fechaDMA(v.vencimiento)} · ${plata(Number(v.monto) || 0)} · ${ETIQUETA_ESTADO_FACTURA[estadoFactura(v)] || ''}`).join('\n');
      const seguir = await pedir({
        titulo: dup.length > 1 ? `Ya hay ${dup.length} facturas parecidas en ${nombreMes(datos.vencimiento.slice(0, 7))}` : `Ya hay una factura parecida en ${nombreMes(datos.vencimiento.slice(0, 7))}`,
        texto: `${lista}\n\nMisma categoría o mismo concepto con vencimiento en el mismo mes. Puede que no la veas en la lista por los filtros. ¿La anotás igual? (si es otra factura distinta, sí; si es la misma, cancelá).`,
        boton: 'Anotarla igual', destructivo: true, lineas: true,
      });
      if (!seguir) return;
    }
  }
  try {
    const r = await api('vencimientoGuardar', datos);
    for (const o of otras) await api('vencimientoGuardar', o);
    await cargar();
    if (otras.length) { toast(`${otras.length + 1} facturas anotadas ✓: vencen el ${[datos].concat(otras).map((d) => fechaDMA(d.vencimiento).slice(0, 5)).join(', ')}`); return; }
    const deuda = datos.paga === 'otro' ? nombreCuenta(datos.comparte) || 'la cuenta corriente' : nombreCuenta(r.deuda || '') || 'Servicios e impuestos a pagar';
    toast(pagada ? (datos.compartida ? `Factura marcada como compartida ✓: ${plata(parteAjena(datos.monto, datos.parte))} pasan a ${nombreCuenta(datos.comparte) || 'la cuenta corriente'}` : 'Factura modificada ✓') : cerrado ? 'Factura modificada ✓'
      : `${base.id ? 'Factura modificada' : 'Factura anotada'} ✓: gasto de ${nombreMes(datos.fecha.slice(0, 7))} contra ${deuda}`);
  } catch (e) { toast(e.message, true); }
}

const ETIQUETA_ESTADO_FACTURA = { pagada: 'pagada', otro: 'la paga la otra persona', confirmar: 'débito a confirmar', vencida: 'vencida', pendiente: 'pendiente' };

/** Facturas con vencimiento en el mismo mes y la misma categoría o el mismo concepto (sin la propia). */
function facturasParecidas(d) {
  const mes = String(d.vencimiento || '').slice(0, 7);
  const conc = sinAcentos(String(d.concepto || '').trim());
  return ((app.estado && app.estado.vencimientos) || []).filter((v) => v.id !== d.id
    && String(v.vencimiento || '').slice(0, 7) === mes
    && (v.cuenta === d.cuenta || (conc && sinAcentos(String(v.concepto || '').trim()) === conc)));
}

async function borrarFactura(id) {
  const v = app.estado.vencimientos.find((x) => x.id === id);
  if (!v) return;
  if (v.pagado) { toast('Esa factura ya está pagada: primero borrá o anulá el pago.', true); return; }
  const mes = mesGastoFactura(v);
  const hoy = hoyIso();
  let texto = `¿Borrar "${v.concepto}" de la lista? `;
  if (!v.asiento) texto += 'No tiene asiento que borrar.';
  else if (!mesCerrado(mes)) texto += `Se borra también su gasto del ${fechaDMA(v.fecha)} (y la deuda).`;
  else {
    if (mesCerrado(hoy.slice(0, 7))) { toast(`El gasto es de ${nombreMes(mes)}, que está cerrado, y para anularlo hace falta un mes abierto (${nombreMes(hoy.slice(0, 7))} también está cerrado).`, true); return; }
    texto += `Su gasto es de ${nombreMes(mes)}, que está cerrado: no se borra, se anula con un contraasiento con fecha de hoy (${fechaDMA(hoy)}). Ese mes queda como está y la corrección se ve en ${nombreMes(hoy.slice(0, 7))}.`;
  }
  if (!await pedir({ titulo: 'Borrar la factura', texto, boton: 'Borrar', destructivo: true })) return;
  try {
    const r = await api('vencimientoBorrar', { id, fecha: hoy });
    await cargar();
    toast(r.gasto === 'anulado' ? 'Factura borrada: su gasto quedó anulado con un contraasiento' : r.gasto === 'borrado' ? 'Factura y gasto borrados' : 'Factura borrada');
  } catch (e) { toast(e.message, true); }
}

/**
 * Eliminar seleccionadas (2.53.0, pedido de la usuaria): las facturas marcadas con la casilla, con su gasto y su deuda.
 * Igual que borrar una por una: las de gasto en un mes abierto se borran; las de un mes cerrado no se modifican, se anulan
 * con un contraasiento con fecha de hoy (si el mes de hoy también está cerrado, esas no se tocan); las ya pagadas no se
 * tocan (primero hay que borrar o anular el pago). Lo borrado se puede recuperar con Deshacer; lo anulado no (no se puede
 * volver a cargar un gasto en un mes cerrado).
 */
async function eliminarSeleccionadas() {
  const sel = selFacturas();
  const marcadas = (app.vencLista || []).filter((v) => sel.has(v.id));
  if (!marcadas.length) return;
  const hoy = hoyIso();
  const pagadas = marcadas.filter((v) => v.pagado);
  const cerradas = marcadas.filter((v) => !v.pagado && !sinMesCerrado(v));
  const sinAnular = mesCerrado(hoy.slice(0, 7)) ? cerradas : [];
  const anulables = cerradas.filter((v) => !sinAnular.includes(v));
  const aBorrar = marcadas.filter((v) => !v.pagado && sinMesCerrado(v));
  const aProcesar = aBorrar.concat(anulables);
  if (!aProcesar.length) {
    toast(pagadas.length ? 'Las seleccionadas ya están pagadas: primero hay que borrar o anular el pago.' : 'Las seleccionadas son de un mes cerrado y hoy también lo está: no hay dónde anularlas.', true);
    return;
  }
  const lineas = [`Se eliminan ${aProcesar.length} ${aProcesar.length === 1 ? 'factura' : 'facturas'} de la lista, con su gasto y su deuda.`];
  if (aBorrar.length) lineas.push(`• ${aBorrar.length} ${aBorrar.length === 1 ? 'se borra' : 'se borran'}.`);
  if (anulables.length) lineas.push(`• ${anulables.length} ${anulables.length === 1 ? 'tiene' : 'tienen'} el gasto en un mes cerrado: ese mes no se modifica, se anula${anulables.length === 1 ? '' : 'n'} con un contraasiento con fecha de hoy (${fechaDMA(hoy)}) y la corrección se ve en ${nombreMes(hoy.slice(0, 7))}.`);
  if (pagadas.length) lineas.push(`• ${pagadas.length} ya ${pagadas.length === 1 ? 'está pagada' : 'están pagadas'} y no se ${pagadas.length === 1 ? 'toca' : 'tocan'}: primero hay que borrar o anular el pago.`);
  if (sinAnular.length) lineas.push(`• ${sinAnular.length} ${sinAnular.length === 1 ? 'es' : 'son'} de un mes cerrado y hoy también está cerrado: no se ${sinAnular.length === 1 ? 'toca' : 'tocan'}.`);
  lineas.push('', anulables.length ? 'Después podés tocar Deshacer para recuperar las que se borran; las que se anulan por ser de un mes cerrado no vuelven. Queda en el Historial.' : 'Después podés tocar Deshacer para recuperarlas. Queda en el Historial.');
  if (!await pedir({ titulo: 'Eliminar facturas seleccionadas', texto: lineas.join('\n'), boton: `Eliminar ${aProcesar.length}`, destructivo: true, lineas: true })) return;
  let hechas = 0;
  const fallas = [];
  const restaurables = []; // solo las que se borraron de verdad
  for (const v of aProcesar) {
    toast(`Eliminando ${hechas + fallas.length + 1} de ${aProcesar.length}…`);
    try {
      await api('vencimientoBorrar', { id: v.id, fecha: hoy });
      hechas++;
      sel.delete(v.id);
      if (!anulables.includes(v)) restaurables.push(datosParaRestaurar(v));
    } catch (e) { fallas.push(`${v.concepto}: ${e.message}`); }
  }
  await cargar().catch(() => {});
  const msg = fallas.length ? `Se eliminaron ${hechas} de ${aProcesar.length}. No se pudo con: ${fallas.join('; ')}` : `Listo ✓: ${hechas} ${hechas === 1 ? 'factura eliminada' : 'facturas eliminadas'}`;
  if (restaurables.length) {
    ofrecerDeshacer(msg, async () => {
      for (const d of restaurables) await api('vencimientoGuardar', d);
      await cargar();
    });
  } else toast(msg, !!fallas.length);
}

/** Cuenta sugerida para el recargo por mora: la de intereses o comisiones. */
const cuentaRecargo = () => (categoriasGasto().find((c) => /interes|comision|recargo|mora/.test(sinAcentos(c.nombre))) || {}).codigo || '';

/** Asiento del pago de la factura `v` con lo elegido en el diálogo. */
function lineasPagoFactura(v, medio, recargo, cuentaRec) {
  const monto = C.centavos(v.monto);
  const rec = C.centavos(recargo || 0);
  const ls = [{ cuenta: v.asiento ? v.deuda : v.cuenta, debe: C.pesos(monto), haber: 0 }];
  if (rec > 0) ls.push({ cuenta: cuentaRec, debe: C.pesos(rec), haber: 0 });
  ls.push({ cuenta: medio, debe: 0, haber: C.pesos(monto + rec) });
  return ls;
}

function previaPagoFactura(v) {
  const medio = $('#vp-medio').value.split('~')[0];
  const rec = leerMonto($('#vp-recargo').value) || 0;
  $('#vp-lbl-cuenta').hidden = !(rec > 0);
  if (!medio) { $('#vp-asiento').textContent = ''; return; }
  const ls = lineasPagoFactura(v, medio, rec, $('#vp-cuenta').value);
  $('#vp-asiento').textContent = 'Asiento: ' + ls.map((l) => `${nombreCuenta(l.cuenta) || '¿cuenta?'} ${l.debe ? '(D) ' + plata(l.debe) : '(H) ' + plata(l.haber)}`).join(' · ')
    + (tarjetas().some((c) => c.codigo === medio) ? '. Entra en el resumen de la tarjeta.' : '');
}

/** Pagar: diálogo propio (fecha, medio, recargo). Sin conexión queda en la cola, como cualquier movimiento. */
async function pagarFactura(id) {
  const v = app.estado.vencimientos.find((x) => x.id === id);
  if (!v || v.pagado) return;
  if (!Number(v.monto)) { toast('A esa factura le falta el monto: modificala (✎) antes de pagarla.', true); return; }
  if (v.asiento && !v.deuda) { toast('No encuentro el gasto de esa factura en la planilla. Actualizá la pantalla y probá de nuevo.', true); return; }
  if (!v.asiento && !v.cuenta) { toast('A esa factura le falta la categoría: modificala (✎) antes de pagarla.', true); return; }
  const dlg = $('#dlg-venc-pago');
  const hoy = hoyIso();
  $('#vp-titulo').textContent = `Pagar "${v.concepto}"`;
  $('#vp-desc').textContent = `${plata(v.monto)} · vence el ${fechaDMA(v.vencimiento)}. ` + (v.asiento
    ? `El gasto ya está registrado (${nombreMes(String(v.fecha).slice(0, 7))}): el pago cancela la deuda con "${nombreCuenta(v.deuda)}".`
    : 'Se anotó sin asiento (versión anterior): el pago registra el gasto.');
  $('#vp-fecha').value = mesCerrado(hoy.slice(0, 7)) ? '' : hoy;
  // 2.40.1: debajo de cada cuenta, sus instrumentos (tarjeta de débito, débito automático…).
  $('#vp-medio').innerHTML = opcionesAgrupadas(medios().concat(tarjetas()), v.medio || '', 'Elegí…', true);
  $('#vp-recargo').value = '';
  $('#vp-cuenta').innerHTML = opcionesAgrupadas(categoriasGasto(), cuentaRecargo(), 'Elegí…');
  previaPagoFactura(v);
  const alCambiar = () => previaPagoFactura(v);
  dlg.addEventListener('input', alCambiar);
  dlg.addEventListener('change', alCambiar);
  dlg.returnValue = '';
  dlg.showModal();
  $(v.medio ? '#vp-fecha' : '#vp-medio').focus();
  const ok = await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true }));
  dlg.removeEventListener('input', alCambiar);
  dlg.removeEventListener('change', alCambiar);
  if (!ok) return;
  const fecha = $('#vp-fecha').value;
  const [medio, instPago = ''] = $('#vp-medio').value.split('~');
  const recargo = leerMonto($('#vp-recargo').value) || 0;
  const cuentaRec = $('#vp-cuenta').value;
  if (!fecha || !medio) { toast('Faltan la fecha o con qué la pagaste', true); return; }
  if (mesCerrado(fecha.slice(0, 7))) { toast(`${nombreMes(fecha.slice(0, 7))} está cerrado: el pago va con fecha de un mes abierto.`, true); return; }
  if (recargo < 0) { toast('El recargo va en positivo', true); return; }
  if (recargo > 0 && !cuentaRec) { toast('Elegí la cuenta del recargo', true); return; }
  if (monedaDe(medio)) { toast('Las facturas se pagan con cuentas en pesos. Si la pagaste en otra moneda, cargá el pago a mano.', true); return; }
  const datos = {
    id: nuevoId(), fecha, concepto: ('Pago ' + v.concepto).slice(0, 100), tipo: v.asiento ? 'transferencia' : 'gasto', cuotas: '',
    notas: (`Factura que vencía el ${fechaDMA(v.vencimiento)}` + (recargo > 0 ? `, con recargo de ${plata(recargo)}` : '')).slice(0, 200),
    origen: 'manual', vencimiento: v.asiento ? '' : v.vencimiento, lineas: lineasPagoFactura(v, medio, recargo, cuentaRec), pagaVencimiento: v.id,
  };
  if (instPago) datos.instrumento = instPago;
  try {
    const j = await api('asientoGuardar', datos);
    render();
    ofrecerDeshacer(`Pago registrado${j.offline ? ' (sin conexión: se envía después)' : ' ✓'}`, () => api('asientoBorrar', { id: datos.id }).then(render));
    if (!j.offline) refrescarPronto();
  } catch (e) { toast(e.message, true); }
}

/**
 * Confirmar débitos automáticos: registra el pago de cada factura con su medio y la fecha del vencimiento (si ese mes
 * está cerrado, con la de hoy). Mismo asiento que "Pagar": cuenta a pagar (D) / medio (H). Uno por uno, encolable.
 */
async function confirmarDebitos(ids) {
  const hoy = hoyIso();
  const lista = ids.map((id) => app.estado.vencimientos.find((x) => x.id === id)).filter((v) => v && debitoAConfirmar(v));
  if (!lista.length) { toast('No hay débitos para confirmar.', true); return; }
  const malas = lista.filter((v) => (v.asiento && !v.deuda) || monedaDe(v.medio) || !Number(v.monto));
  if (malas.length) { toast(`Revisá ${malas.map((v) => `"${v.concepto}"`).join(', ')} con ✎ (falta el monto, la cuenta a pagar o el medio es en otra moneda), o pagalas con Pagar.`, true); return; }
  const fechaDe = (v) => (!mesCerrado(v.vencimiento.slice(0, 7)) ? v.vencimiento : !mesCerrado(hoy.slice(0, 7)) ? hoy : '');
  if (lista.some((v) => !fechaDe(v))) { toast(`El mes de hoy (${nombreMes(hoy.slice(0, 7))}) está cerrado: abrilo para registrar los débitos.`, true); return; }
  const total = lista.reduce((s, v) => s + C.centavos(v.monto), 0);
  const detalle = lista.map((v) => `${v.concepto} ${plata(v.monto)} (${fechaDMA(fechaDe(v))}, ${nombreCuenta(v.medio)})`).join('; ');
  const ok = await pedir({
    titulo: lista.length === 1 ? 'Confirmar el débito' : `Confirmar ${lista.length} débitos`,
    texto: `Se registra el pago por débito automático de: ${detalle}. Total ${plata(C.pesos(total))}. Cada pago cancela la deuda de su factura con la cuenta donde se debitó. Si en el extracto el monto fue otro, cancelá y corregilo con ✎ antes de confirmar.`,
    boton: lista.length === 1 ? 'Confirmar' : `Confirmar ${lista.length}`,
  });
  if (!ok) return;
  let hechos = 0;
  const ids2 = [];
  try {
    for (const v of lista) {
      const datos = {
        id: nuevoId(), fecha: fechaDe(v), concepto: ('Pago ' + v.concepto).slice(0, 100), tipo: v.asiento ? 'transferencia' : 'gasto', cuotas: '',
        notas: `Débito automático, factura que vencía el ${fechaDMA(v.vencimiento)}`.slice(0, 200), origen: 'manual',
        vencimiento: v.asiento ? '' : v.vencimiento, lineas: lineasPagoFactura(v, v.medio, 0, ''), pagaVencimiento: v.id,
      };
      // 2.40.1: si la cuenta tiene un solo instrumento de débito automático, el pago queda marcado con él.
      const autos = instrumentosDe(v.medio).filter((i) => i.tipo === 'automatico');
      if (autos.length === 1) datos.instrumento = autos[0].id;
      if (lista.length > 1) toast(`Confirmando ${hechos + 1} de ${lista.length}…`);
      const j = await api('asientoGuardar', datos);
      ids2.push([datos.id, j.offline]);
      hechos++;
    }
    render();
    const offline = ids2.some((x) => x[1]);
    ofrecerDeshacer(`${hechos === 1 ? 'Débito confirmado' : `${hechos} débitos confirmados`}${offline ? ' (sin conexión: se envía después)' : ' ✓'}`,
      () => Promise.all(ids2.map(([id]) => api('asientoBorrar', { id }))).then(render));
    if (!offline) refrescarPronto();
  } catch (e) {
    render();
    toast(`Se confirmaron ${hechos} de ${lista.length}. Falló: ${e.message}`, true);
  }
}

// ───────────────────────── Compensaciones (liquidación con la cuenta corriente) ─────────────────────────
//
// 2.62.0, pedido de la usuaria: dejó de ser un botón de A pagar y es la pestaña Movimientos › Compensaciones (`renderCompensaciones`).
// 2.33.0, decisión de la usuaria ("la app la arma"): en vez de llevar aparte la planilla de cobro con quien comparte
// gastos, la app la arma con lo cargado en el mes en esa cuenta corriente (un crédito a cobrar):
//   1. Te devuelve, impuestos y servicios: facturas compartidas de ese rubro que pagan ustedes (su parte, al Debe de la cuenta corriente).
//   2. Te devuelve, otros gastos: las demás facturas compartidas (2.76.2) y lo pagado por cuenta suya (Transferencia de un medio a la cuenta corriente).
//   3. Le devolvés: lo que pagó por ustedes (facturas que "paga la otra persona" y gastos con medio = cuenta corriente).
// Los movimientos cuyo concepto empieza con "Reintegro" son la liquidación misma y van aparte. El saldo a fin de mes
// es lo que queda por cobrar (o, si es negativo, por pagar); "Registrar el reintegro" completa la Transferencia.

const esReintegro = (concepto) => /^reintegro/i.test(String(concepto || '').trim());

/**
 * ¿La factura es de un rubro de impuestos y servicios? (2.76.2, pedido de la usuaria: las demás compartidas, como algo del súper, van en
 * "otros gastos"). Mira el nombre del rubro y el de la categoría ("Imp-Serv", "Impuestos y servicios", "Inmobiliario": 2.78.1, la usuaria los agrupa por vivienda);
 * si en el plan no hay ninguno así, van todas arriba, como antes.
 */
const esRubroImpServ = (cod) => /\b(imp|impuestos?|serv|servicios?|inmobiliari[oa]s?)\b/.test(sinAcentos(nombreCuenta(cod)));
const esImpuestoOServicio = (cat) => !cuentas().some((c) => c.codigo.startsWith('5.') && esRubroImpServ(c.codigo)) || (!!cat && (esRubroImpServ(cat) || esRubroImpServ(C.rubroDe(cat))));

function datosLiquidacion(cta) {
  const mes = app.mes;
  const lineas = (app.estado.asientos || []).filter((l) => String(l.fecha).slice(0, 7) === mes);
  const porId = new Map();
  lineas.forEach((l) => { if (!porId.has(l.id)) porId.set(l.id, []); porId.get(l.id).push(l); });
  const imp = []; const suyas = []; const nuestras = []; const reintegros = [];
  lineas.filter((l) => l.cuenta === cta).forEach((l) => {
    const signo = l.anula ? -1 : 1; // una anulación resta en la sección del original
    const debe = C.centavos(l.debe) - C.centavos(l.haber);
    const lado = (debe >= 0 ? 1 : -1) * signo; // 1: nos debe más; -1: le debemos más (visto desde el original)
    const monto = C.pesos(Math.abs(debe) * signo);
    const base = l.anula || l.id;
    const ls = porId.get(l.id) || [];
    const venc = (ls.find((x) => x.vencimiento) || {}).vencimiento || '';
    const fila = { fecha: l.fecha, vencimiento: venc, concepto: l.concepto + (l.anula ? ' (anulación)' : ''), monto };
    // La categoría a la vista y, al tocar el renglón, su origen (2.77.0, pedido de la usuaria): la factura en A pagar o el movimiento en la Planilla.
    const gasto = ls.find((x) => C.tipoDe(x.cuenta) === 'gasto');
    const fac = String(base).startsWith('fa-') ? (app.estado.vencimientos || []).find((x) => x.asiento === base) : null;
    fila.cat = (gasto && gasto.cuenta) || (fac && fac.cuenta) || '';
    fila.ir = fac && !l.anula ? 'factura:' + fac.id : 'asiento:' + l.id;
    if (esReintegro(l.concepto)) reintegros.push(Object.assign(fila, { monto: C.pesos(debe) }));
    else if (String(base).startsWith('fa-')) {
      const valor = fac ? Number(fac.monto) * signo : 0;
      (lado > 0 ? (esImpuestoOServicio(fila.cat) ? imp : suyas) : nuestras).push(Object.assign(fila, { valor }));
    } else (lado > 0 ? suyas : nuestras).push(fila);
  });
  const suma = (xs) => C.pesos(xs.reduce((s, x) => s + C.centavos(x.monto), 0));
  const anterior = C.saldoHasta(app.estado.resumen, cta, C.mesAnterior(mes));
  const final = C.saldoHasta(app.estado.resumen, cta, mes);
  const neto = C.pesos(C.centavos(suma(imp)) + C.centavos(suma(suyas)) - C.centavos(suma(nuestras)));
  return { mes, cta, imp, suyas, nuestras, reintegros, anterior, final, neto, tImp: suma(imp), tSuyas: suma(suyas), tNuestras: suma(nuestras), tReint: suma(reintegros) };
}

function renderLiquidacion() {
  const cta = $('#liq-cuenta').value;
  if (!cta) { app.liq = null; $('#liq-saldo').innerHTML = ''; $('#liq-nota').textContent = ''; $('#liq-botones').hidden = true; $('#liq-cuerpo').innerHTML = '<p class="nota">Elegí la cuenta corriente.</p>'; return; }
  $('#liq-botones').hidden = false;
  const d = datosLiquidacion(cta);
  app.liq = d;
  const filas = (xs, conValor) => xs.map((x) => `<tr${abre(x.ir)} title="Ver de dónde sale"><td>${x.vencimiento ? fechaDMA(x.vencimiento) : fechaDMA(x.fecha)}</td><td>${esc(x.concepto)}${x.cat ? `<br><small class="nota">${esc(nombreCuenta(C.rubroDe(x.cat)))}${x.cat !== C.rubroDe(x.cat) ? ' › ' + esc(nombreCuenta(x.cat)) : ''}</small>` : ''}</td>${conValor ? `<td class="num">${x.valor ? plata(x.valor) : ''}</td>` : ''}<td class="num">${plata(x.monto)}</td></tr>`).join('')
    || `<tr><td colspan="${conValor ? 4 : 3}" class="nota">Nada este mes.</td></tr>`;
  const seccion = (titulo, xs, total, conValor, col) => `<h3>${titulo}</h3><div class="tabla-caja"><table class="tabla"><thead><tr><th>Fecha</th><th>Concepto</th>${conValor ? '<th class="num">Valor factura</th>' : ''}<th class="num">${col}</th></tr></thead>
    <tbody>${filas(xs, conValor)}</tbody><tfoot><tr><td colspan="${conValor ? 3 : 2}">Subtotal</td><td class="num">${plata(total)}</td></tr></tfoot></table></div>`;
  const nombre = nombreCuenta(cta);
  const queda = C.centavos(d.final);
  // Si se mira un mes anterior, el saldo pudo saldarse después: no ofrecer cobrar o devolver dos veces lo mismo.
  const aHoy = C.saldoHasta(app.estado.resumen, cta, '9999-12');
  const saldadoDespues = queda !== 0 && C.centavos(aHoy) === 0;
  $('#liq-saldo').innerHTML = `<span>${queda > 0 ? 'Te tiene que devolver' : queda < 0 ? 'Le tenés que devolver' : 'Están a mano'}</span><strong class="${queda > 0 ? 'positivo' : queda < 0 ? 'negativo' : ''}">${plata(Math.abs(d.final))}</strong>
    <small>${esc(nombre)}, a fin de ${nombreMes(d.mes)}${saldadoDespues ? '. Ya se saldó después ✓' : queda !== C.centavos(aHoy) ? `. Con lo cargado después, el saldo es ${plata(Math.abs(aHoy))} ${aHoy > 0 ? 'a tu favor' : 'a favor de la otra persona'}` : ''}</small>`;
  $('#liq-cuerpo').innerHTML = seccion('Te devuelve: impuestos y servicios', d.imp, d.tImp, true, 'Su parte')
    + seccion('Te devuelve: otros gastos', d.suyas, d.tSuyas, true, 'Su parte')
    + seccion('Le devolvés: lo que pagó por ustedes', d.nuestras, d.tNuestras, true, 'Tu parte')
    + `<table class="tabla conc-total"><tbody>
      <tr><td>Saldo que venía de antes</td><td class="num">${plata(d.anterior)}</td></tr>
      <tr><td>Neto del mes (1 + 2 − 3)</td><td class="num">${plata(d.neto)}</td></tr>
      ${d.reintegros.length ? `<tr${abre('cuenta:' + cta)}><td>Reintegros ya registrados en el mes</td><td class="num">${plata(C.pesos(-C.centavos(d.tReint)))}</td></tr>` : ''}
      <tr><th>${queda > 0 ? 'Te tiene que devolver' : queda < 0 ? 'Le tenés que devolver' : 'Saldado'}</th><th class="num">${plata(Math.abs(d.final))}</th></tr></tbody></table>`;
  const cuadra = C.centavos(d.anterior) + C.centavos(d.neto) + C.centavos(d.tReint) === queda;
  $('#liq-nota').textContent = (cuadra ? '' : '⚠ Hay movimientos de la cuenta corriente que no entran en las secciones (revisalos en el Mayor). ')
    + `Sale de la cuenta "${nombre}". Una factura compartida aparece apenas la anotás, esté pagada o no: arriba si su rubro o categoría es de impuestos, servicios o inmobiliario y, si no, en otros gastos, junto con lo que le compraste a esa persona (Transferencia de tu medio a la cuenta corriente). El reintegro (concepto "Reintegro…") la deja en cero. Tocá un renglón para ir a su origen y corregirlo.`;
  $('#btn-liq-reintegro').disabled = !queda || saldadoDespues;
}

/** Cuenta corriente propuesta: la usada en las facturas compartidas; si no hay, la que lo diga en el nombre. */
function cuentaACompensar(ctas) {
  if (ctas.some((c) => c.codigo === app.liqCuenta)) return app.liqCuenta;
  const usos = {};
  (app.estado.vencimientos || []).forEach((v) => { if (v.comparte) usos[v.comparte] = (usos[v.comparte] || 0) + 1; });
  const usadas = ctas.filter((c) => usos[c.codigo]).sort((x, y) => usos[y.codigo] - usos[x.codigo]);
  const porNombre = ctas.find((c) => /compartid|corriente|cta\.? ?cte/.test(sinAcentos(c.nombre)));
  return (usadas[0] || porNombre || (ctas.length === 1 ? ctas[0] : { codigo: '' })).codigo;
}

function renderCompensaciones() {
  const ctas = creditos();
  const hay = ctas.length > 0;
  $('.comp-cuenta').hidden = ctas.length < 2;
  $('#liq-botones').hidden = !hay;
  $('#liq-titulo').textContent = `Compensaciones de ${nombreMes(app.mes)}`;
  if (!hay) {
    app.liq = null;
    $('#liq-saldo').innerHTML = '';
    $('#liq-nota').textContent = '';
    $('#liq-cuerpo').innerHTML = '<p class="nota">Acá se ve cuánto se deben con la otra persona, compensando lo que pagó cada uno. Todavía no hay una cuenta corriente: se crea sola al anotar una factura <b>Compartida</b> en A pagar.</p>';
    return;
  }
  $('#liq-cuenta').innerHTML = opcionesAgrupadas(ctas, cuentaACompensar(ctas), 'Elegí…');
  renderLiquidacion();
}

function descargarLiquidacion() {
  const d = app.liq;
  if (!d) return;
  const f = (x) => (x.vencimiento || x.fecha).split('-').reverse().join('/');
  const datos = [['Vto./Pgo.', 'IMPUESTOS / SERVICIOS', 'Valor factura', 'Su parte']]
    .concat(d.imp.map((x) => [f(x), x.concepto, x.valor || '', x.monto]), [['', '', 'Subtotal', d.tImp], []],
      [['Te devuelve', '', 'Valor factura', 'Su parte']], d.suyas.map((x) => [f(x), x.concepto, x.valor || '', x.monto]), [['', '', 'Subtotal', d.tSuyas], []],
      [['Le devolvés', '', 'Monto', 'Subtotal']], d.nuestras.map((x) => [f(x), x.concepto, x.valor || '', x.monto]), [['', '', 'Subtotal', -d.tNuestras], []],
      [['', 'Saldo que venía de antes', '', d.anterior], ['', 'Neto del mes', '', d.neto]],
      d.reintegros.length ? [['', 'Reintegros ya registrados', '', C.pesos(-C.centavos(d.tReint))]] : [],
      [['', C.centavos(d.final) >= 0 ? 'Te tiene que devolver' : 'Le tenés que devolver', '', Math.abs(d.final)]]);
  descargar(`compensaciones-${d.mes}.xlsx`, Xlsx.crear('Compensaciones', datos, { anchos: [12, 44, 16, 16], moneda: [2, 3] }));
}

async function registrarReintegro() {
  const d = app.liq;
  if (!d || !C.centavos(d.final)) return;
  const cobra = d.final > 0;
  const nombre = nombreCuenta(d.cta);
  const si = await pedir({
    titulo: 'Registrar el reintegro',
    texto: `${cobra ? 'Te devuelve' : 'Le devolvés'} ${plata(Math.abs(d.final))}. Se completa una Transferencia ${cobra ? `de "${nombre}" a la cuenta donde entra la plata` : `de la cuenta con que pagás a "${nombre}"`} para que elijas esa cuenta y la revises; no se guarda hasta que toques Agregar.`,
    boton: 'Sí, completar',
  });
  if (!si) return;
  if (app.editando) cancelarEdicion();
  app.tipo = 'transferencia';
  renderForm();
  const hoy = hoyIso();
  $('#m-fecha').value = hoy.slice(0, 7) === d.mes || mesCerrado(d.mes) ? hoy : ultimoDia(d.mes); // un mes cerrado no se toca: va con fecha de hoy
  $('#m-concepto').value = `Reintegro ${nombre} ${nombreMes(d.mes)}`.slice(0, 100);
  $('#m-monto').value = formato.format(Math.abs(d.final));
  if (cobra) { $('#m-medio').value = d.cta; $('#m-destino').value = ''; } else { $('#m-destino').value = d.cta; $('#m-medio').value = ''; }
  renderForm();
  actualizarPrevia();
  app.sub = 'planilla';
  irA('movimientos');
  abrirFormCelular();
  avisoPrecarga(`Reintegro de ${nombreMes(d.mes)}: todavía no se guardó. Elegí ${cobra ? 'en qué cuenta entra la plata' : 'de qué cuenta sale'}, revisá la fecha y tocá Agregar.`);
}

/** Misma fecha corrida `k` meses (el día se ajusta al último del mes si no existe, ej. 31 → 28/02). */
function sumarMeses(fecha, k) {
  let mes = fecha.slice(0, 7);
  for (let i = 0; i < k; i++) mes = C.mesSiguiente(mes);
  const dia = Math.min(Number(fecha.slice(8, 10)), Number(ultimoDia(mes).slice(8, 10)));
  return mes + '-' + String(dia).padStart(2, '0');
}

/**
 * Clonar para el resto del año (2.26.0, pedido de la usuaria): desde la factura, una igual por cada mes siguiente
 * hasta diciembre del año del vencimiento, con el mismo día de vencimiento, monto, notas y cuentas.
 * Cada una registra su gasto en su mes (devengado). Saltea los meses cerrados y los que ya tienen una factura con el
 * mismo concepto y categoría. Usa la misma acción de siempre, una por mes (sin cambio de script).
 */
/**
 * Medio de pago que se muestra (2.29.8, pedido de la usuaria): en una factura pagada, la cuenta con la que se pagó de
 * verdad (la del Haber del asiento de pago, que manda el script v19 en `medioPago`; con un script anterior se busca en
 * los asientos del mes que se mira); si no está pagada, el medio previsto.
 */
function medioFactura(v) {
  if (v.paga === 'otro') return v.comparte || '';
  if (!v.pagado) return v.medio || '';
  if (v.medioPago) return v.medioPago;
  const ls = ((app.estado && app.estado.asientos) || []).filter((l) => l.id === v.pagado && Number(l.haber) > 0);
  return (ls[0] && ls[0].cuenta) || v.medio || '';
}

/** Clave para no repetir una factura en un mes: concepto + categoría + mes del vencimiento. */
function claveFactura(concepto, cuenta, mes) { return `${sinAcentos(String(concepto || '').trim())}|${cuenta}|${mes}`; }
function clavesFacturas() { return new Set(app.estado.vencimientos.map((x) => claveFactura(x.concepto, x.cuenta, mesFactura(x)))); }

const PERIODOS = [[1, 'Todos los meses (mensual)'], [2, 'Cada 2 meses (bimestral)'], [3, 'Cada 3 meses (trimestral)'], [6, 'Cada 6 meses (semestral)']];
/** Periodicidad guardada en cada factura (script v33): nombre → cada cuántos meses. */
const PASO_PERIODO = { mensual: 1, bimestral: 2, trimestral: 3, semestral: 6 };
const LS_PERIODO = 'hog.periodoFact'; // por concepto y categoría: cada cuántos meses se repite (por dispositivo)

/**
 * Cada cuántos meses se repite una factura (2.51.0): lo que muestran las ya cargadas de ese concepto (la distancia entre las
 * dos últimas) y, si hay una sola, lo que se eligió la última vez; si no, todos los meses.
 */
function pasoHabitual(v) {
  const g = claveFactura(v.concepto, v.cuenta, '');
  // 1) lo que se indicó en la factura (o en la última de ese concepto que lo tenga): manda sobre lo demás.
  const conPeriodo = v.periodo ? v : app.estado.vencimientos.filter((x) => x.periodo && claveFactura(x.concepto, x.cuenta, '') === g)
    .sort((a, b) => (a.vencimiento < b.vencimiento ? 1 : -1))[0];
  if (conPeriodo && PASO_PERIODO[conPeriodo.periodo]) return PASO_PERIODO[conPeriodo.periodo];
  const meses = [...new Set(app.estado.vencimientos.filter((x) => claveFactura(x.concepto, x.cuenta, '') === g && x.vencimiento).map((x) => mesFactura(x)))].sort();
  if (meses.length >= 2) {
    const [a, b] = meses.slice(-2);
    const d = (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5)) - Number(a.slice(5));
    if (PERIODOS.some((p) => p[0] === d)) return d;
  }
  return Number(leerLS(LS_PERIODO, {})[g]) || 1;
}

/**
 * Arma (sin guardar) las copias de una factura para el resto del año; anota en `claves` las que agrega.
 * `opc.paso`: cada cuántos meses (1 = mensual, 2 = bimestral…); `opc.primero`: fecha del primer vencimiento nuevo
 * (por defecto, el de la factura corrido un período). Si el primero cae en otro año, se arma ese año entero.
 */
function planClon(v, claves, anioPedido, opc = {}) {
  const paso = opc.paso || 1;
  const mesFac = mesFactura(v);
  // Desde la de diciembre se clona el año siguiente entero, enero a diciembre (pedido de la usuaria, 2.29.2).
  let anio = anioPedido || (mesFac.slice(5) === '12' ? String(Number(mesFac.slice(0, 4)) + 1) : mesFac.slice(0, 4));
  const desde = opc.primero || sumarMeses(v.vencimiento, paso);
  if (desde.slice(0, 4) > anio) anio = desde.slice(0, 4);
  const nuevas = [];
  const salteadas = [];
  for (let k = 0; k < 400; k++) {
    const vencimiento = sumarMeses(desde, k * paso);
    if (vencimiento.slice(0, 4) > anio) break;
    if (vencimiento.slice(0, 4) < anio) continue;
    const fecha = vencimiento.slice(0, 7) + '-01'; // el gasto, el día 1 del mes del vencimiento (2.29.7)
    const clave = claveFactura(v.concepto, v.cuenta, vencimiento.slice(0, 7));
    if (mesCerrado(fecha.slice(0, 7)) || claves.has(clave)) { salteadas.push(nombreMes(vencimiento.slice(0, 7))); continue; }
    claves.add(clave);
    nuevas.push({ id: nuevoId(), concepto: v.concepto, cuenta: v.cuenta, deuda: v.deuda || '', monto: Number(v.monto), fecha,
      vencimiento, medio: v.medio || '', notas: v.notas || '', debito: v.debito || '',
      compartida: !!v.comparte, comparte: v.comparte || '', parte: Number(v.parte) || 0, paga: v.paga || '', periodo: v.periodo || '' });
  }
  return { anio, nuevas, salteadas };
}

/**
 * Diálogo de clonado (2.51.0, pedido de la usuaria): por cada factura, cada cuánto se repite (mensual, bimestral…) y el primer
 * vencimiento nuevo, con la vista previa de los meses que se van a anotar. Devuelve las filas confirmadas o null.
 * Cada fila: { v, anio, paso, primero, manual }.
 */
async function dialogoClonar({ titulo, nota, filas }) {
  const dlg = $('#dlg-clonar');
  $('#clo-titulo').textContent = titulo;
  $('#clo-nota').textContent = nota;
  const opcionesPaso = (sel) => PERIODOS.map(([k, t]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${t}</option>`).join('');
  $('#clo-global-lbl').hidden = filas.length < 2;
  $('#clo-global').innerHTML = '<option value="">— elegir —</option>' + opcionesPaso(0);
  $('#clo-filas').innerHTML = filas.map((f, i) => `<tr data-i="${i}">
    <td>${esc(f.v.concepto)}<br><small class="nota">${plata(f.v.monto)} · última: vence ${fechaDMA(f.v.vencimiento)}</small></td>
    <td><select data-clo="paso" aria-label="Cada cuánto se repite ${esc(f.v.concepto)}">${opcionesPaso(f.paso)}</select></td>
    <td><input type="date" data-clo="primero" value="${f.primero}" aria-label="Primer vencimiento de ${esc(f.v.concepto)}"></td>
    <td data-clo="previa" class="clo-previa"></td></tr>`).join('');
  const repintar = () => {
    const claves = clavesFacturas();
    let total = 0;
    filas.forEach((f, i) => {
      const p = planClon(f.v, claves, f.anio, { paso: f.paso, primero: f.primero });
      f.plan = p;
      total += p.nuevas.length;
      const celda = $(`#clo-filas tr[data-i="${i}"] [data-clo="previa"]`);
      celda.innerHTML = p.nuevas.length
        ? `<b>${p.nuevas.length}</b>: ${p.nuevas.map((n) => nombreMes(n.vencimiento.slice(0, 7), true)).join(', ')}` + (p.salteadas.length ? `<br><small class="nota">Se saltean (ya la tienen o están cerrados): ${p.salteadas.join(', ')}</small>` : '')
        : `<span class="nota">Ninguna${p.salteadas.length ? ` (ya la tienen o están cerrados: ${p.salteadas.join(', ')})` : ''}</span>`;
    });
    $('#clo-ok').textContent = `Anotar ${total}`;
    $('#clo-ok').disabled = !total;
    $('#clo-resumen').textContent = total ? `Se anotan ${total} ${total === 1 ? 'factura' : 'facturas'}, cada una con su gasto en su mes (devengado).` : 'No hay nada para anotar con esos datos.';
  };
  $('#clo-filas').onchange = (e) => {
    const tr = e.target.closest('tr[data-i]');
    if (!tr) return;
    const f = filas[Number(tr.dataset.i)];
    if (e.target.dataset.clo === 'paso') {
      f.paso = Number(e.target.value);
      if (!f.manual) { f.primero = sumarMeses(f.v.vencimiento, f.paso); tr.querySelector('[data-clo="primero"]').value = f.primero; }
    } else if (e.target.dataset.clo === 'primero') {
      if (e.target.value) { f.primero = e.target.value; f.manual = true; } else e.target.value = f.primero;
    }
    repintar();
  };
  $('#clo-global').onchange = (e) => {
    const paso = Number(e.target.value);
    if (!paso) return;
    filas.forEach((f, i) => {
      f.paso = paso;
      f.manual = false;
      f.primero = sumarMeses(f.v.vencimiento, paso);
      const tr = $(`#clo-filas tr[data-i="${i}"]`);
      tr.querySelector('[data-clo="paso"]').value = String(paso);
      tr.querySelector('[data-clo="primero"]').value = f.primero;
    });
    repintar();
  };
  repintar();
  dlg.returnValue = '';
  dlg.showModal();
  const ok = await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true }));
  if (!ok) return null;
  const ls = leerLS(LS_PERIODO, {});
  filas.forEach((f) => { ls[claveFactura(f.v.concepto, f.v.cuenta, '')] = f.paso; });
  guardarLS(LS_PERIODO, ls);
  return filas;
}

/** Guarda una por una con progreso; si algo falla, dice cuántas quedaron y que volver a clonar completa lo que falta. */
async function guardarClones(nuevas) {
  const creadas = [];
  try {
    for (const n of nuevas) {
      toast(`Anotando ${creadas.length + 1} de ${nuevas.length}…`);
      await api('vencimientoGuardar', n);
      creadas.push(n.id);
    }
    await cargar();
    ofrecerDeshacer(`Listo ✓: ${creadas.length} ${creadas.length === 1 ? 'factura anotada' : 'facturas anotadas'}`, () => borrarCreadas(creadas));
  } catch (e) {
    await cargar().catch(() => {});
    if (creadas.length) app.deshacer = () => borrarCreadas(creadas);
    toast(`Se anotaron ${creadas.length} de ${nuevas.length}. Falló: ${e.message}. Si volvés a clonar, completa solo las que faltan.`, true, creadas.length ? { texto: 'Deshacer', hacer: deshacer } : undefined);
  }
}

/** Deshacer de clonar: borra las facturas recién anotadas (si alguna ya se pagó, esa queda y se avisa). */
async function borrarCreadas(ids) {
  const hoy = hoyIso();
  const fallas = [];
  for (const id of ids) {
    try { await api('vencimientoBorrar', { id, fecha: hoy }); } catch (e) { fallas.push(e.message); }
  }
  await cargar();
  if (fallas.length) throw new Error(`Se deshicieron ${ids.length - fallas.length} de ${ids.length}. ${fallas[0]}`);
}

/** Datos para volver a anotar una factura borrada (mismo id, así vuelve con su gasto y su deuda). */
const datosParaRestaurar = (v) => ({
  id: v.id, concepto: v.concepto, cuenta: v.cuenta, deuda: v.deuda || '', monto: Number(v.monto), vencimiento: v.vencimiento,
  fecha: v.fecha || String(v.vencimiento).slice(0, 7) + '-01', medio: v.medio || '', notas: v.notas || '', debito: v.debito || '',
  compartida: !!v.comparte, comparte: v.comparte || '', parte: Number(v.parte) || 0, paga: v.paga || '', periodo: v.periodo || '',
});

async function clonarFacturaAnio(id) {
  const v = app.estado.vencimientos.find((x) => x.id === id);
  if (!v) return;
  if (!v.cuenta || !Number(v.monto)) { toast('A esa factura le faltan la categoría o el monto: modificala (✎) antes de clonarla.', true); return; }
  const paso = pasoHabitual(v);
  const hechas = await dialogoClonar({
    titulo: 'Clonar para el resto del año',
    nota: `Se anotan facturas "${v.concepto}" iguales a esta (mismo monto, día de vencimiento, notas y cuentas). Elegí cada cuánto se repite y cuándo vence la primera.`,
    filas: [{ v, anio: undefined, paso, primero: sumarMeses(v.vencimiento, paso), manual: false }],
  });
  if (!hechas) return;
  await guardarClones(hechas.flatMap((f) => f.plan.nuevas));
}

/**
 * Clonar seleccionadas (era "Clonar todas", 2.29.8; desde 2.53.2, pedido de la usuaria, solo las marcadas con la casilla): toma esas facturas,
 * agrupa por concepto y categoría, y clona cada una desde su último mes (el más adelantado que exista) hasta diciembre,
 * o el año siguiente entero si la última es de diciembre. No repite: saltea los meses que ya tienen una factura con el
 * mismo concepto y categoría (ni duplica dentro de la misma tanda) y los meses cerrados.
 */
async function clonarSeleccionadas() {
  const sel = selFacturas();
  const vistas = (app.vencLista || []).filter((v) => sel.has(v.id));
  if (!vistas.length) { toast('Marcá con la casilla las facturas que querés clonar.', true); return; }
  // La base de cada grupo es la última factura de ese concepto y categoría entre TODAS (no solo las filtradas),
  // así no se clona de nuevo lo que ya está cargado más adelante.
  const grupos = new Map();
  for (const v of vistas) {
    if (!v.cuenta || !Number(v.monto)) continue;
    const g = claveFactura(v.concepto, v.cuenta, '');
    if (grupos.has(g)) continue;
    const ultima = app.estado.vencimientos
      .filter((x) => claveFactura(x.concepto, x.cuenta, '') === g && x.vencimiento)
      .sort((a, b) => (a.vencimiento < b.vencimiento ? 1 : -1))[0] || v;
    grupos.set(g, ultima);
  }
  const filas = [];
  for (const v of grupos.values()) {
    // Si la última es de diciembre y es la única de ese año, es el punto de partida del año siguiente; si el año ya
    // está completo hasta diciembre, no hay nada que agregar (tocar dos veces no salta al año que viene).
    const anioUlt = v.vencimiento.slice(0, 4);
    const sola = !app.estado.vencimientos.some((x) => x !== v && claveFactura(x.concepto, x.cuenta, '') === claveFactura(v.concepto, v.cuenta, '')
      && mesFactura(x).slice(0, 4) === anioUlt);
    const anio = mesFactura(v).slice(5) === '12' && sola ? String(Number(anioUlt) + 1) : anioUlt;
    const paso = pasoHabitual(v);
    filas.push({ v, anio, paso, primero: sumarMeses(v.vencimiento, paso), manual: false });
  }
  if (!filas.length) { toast('No hay facturas para clonar en la grilla.', true); return; }
  const hechas = await dialogoClonar({
    titulo: 'Clonar seleccionadas para el resto del año',
    nota: 'Cada factura se anota con el mismo monto, día de vencimiento, notas y cuentas que la última que ya tenés. Elegí de cada una cada cuánto se repite (mensual, bimestral…) y cuándo vence la primera nueva; ya viene según lo que muestran las que cargaste. No se repiten los meses que ya tienen esa factura ni los meses cerrados. Cuando llegue la factura real, si el monto cambió, corregilo con ✎.',
    filas,
  });
  if (!hechas) return;
  sel.clear();
  const todas = hechas.flatMap((f) => f.plan.nuevas);
  if (!todas.length) { toast('Ya están todas hasta diciembre (o los meses que faltan están cerrados): no hay nada para agregar.', true); return; }
  await guardarClones(todas);
}

/**
 * Pestaña "A pagar" (2.28.0, revisión UX pedida por la usuaria): contador en la pestaña (facturas vencidas o que vencen
 * en 3 días + lo que se repite sin cargar) y una sola línea de resumen en la Planilla con el enlace.
 */
function renderResumenAPagar() {
  // Las sin pagar del mes que se mira y las de meses anteriores que quedaron sin pagar (2.46.7, pedido de la usuaria:
  // el número rojo cuenta todas, no solo las urgentes, para revisar los vencimientos al entrar).
  const pend = facturasPendientes().filter((v) => mesFactura(v) <= app.mes);
  const vencidas = pend.filter((v) => diasHasta(v.vencimiento) < 0).length;
  const rec = $('#recurrentes-mes').hidden ? 0 : recurrentes().filter((a) => !cargadoEnMes(a)).length;
  const tarj = app.tarjAPagar || { n: 0, total: 0 };
  const cuo = app.cuotasAPagar || { n: 0, total: 0 };
  const partes = [];
  if (pend.length) partes.push(`🧾 ${pend.length} ${pend.length === 1 ? 'factura sin pagar' : 'facturas sin pagar'}${vencidas ? ` (${vencidas} ${vencidas === 1 ? 'vencida' : 'vencidas'})` : ''}`);
  if (rec) partes.push(`${rec} para confirmar`);
  if (tarj.n) partes.push(`💳 ${tarj.n} ${tarj.n === 1 ? 'resumen de tarjeta' : 'resúmenes de tarjeta'} por ${plata(C.pesos(tarj.total))}`);
  if (cuo.n) partes.push(`🏦 ${cuo.n} ${cuo.n === 1 ? 'cuota de préstamo' : 'cuotas de préstamos'} por ${plata(C.pesos(cuo.total))}`);
  $('#apagar-resumen').hidden = !partes.length;
  $('#apagar-resumen-txt').textContent = partes.join(' · ');
  const n = pend.length + rec + tarj.n + cuo.n;
  $('#apagar-cuenta').hidden = !n;
  $('#apagar-cuenta').textContent = n;
  $('#apagar-cuenta').setAttribute('aria-label', `${n} para atender`);
  $('#apagar-cuenta').title = `${pend.length} ${pend.length === 1 ? 'factura sin pagar' : 'facturas sin pagar'} hasta ${nombreMes(app.mes)}${vencidas ? ` (${vencidas} ${vencidas === 1 ? 'vencida' : 'vencidas'})` : ''}${tarj.n ? `, ${tarj.n} ${tarj.n === 1 ? 'resumen de tarjeta' : 'resúmenes de tarjeta'}` : ''}${cuo.n ? `, ${cuo.n} ${cuo.n === 1 ? 'cuota de préstamo' : 'cuotas de préstamos'}` : ''}${rec ? ` y ${rec} para confirmar` : ''}`;
  $('#apagar-vacio').hidden = !($('#venc-sec').hidden && $('#recurrentes-mes').hidden && $('#tarjetas-sec').hidden && $('#cuotas-prest-sec').hidden);
  // Índice arriba (2.33.1, pedido de la usuaria: la grilla quedaba larga y no se llegaba a lo de abajo): un botón por
  // sección visible, con su cantidad o total; lleva a la sección y la abre.
  const secs = [['venc-sec', 'Facturas', pend.length ? `${pend.length} sin pagar` : ''], ['tarjetas-sec', 'Tarjetas', tarj.n ? `${tarj.n} a pagar` : ''],
    ['cuotas-prest-sec', 'Préstamos', cuo.n ? `${cuo.n} a pagar` : ''],
    ['recurrentes-mes', 'Para confirmar', rec ? String(rec) : '']].filter(([id]) => !$('#' + id).hidden);
  $('#apagar-indice').hidden = secs.length < 2;
  actualizarBotonAPagar();
  $('#apagar-indice').innerHTML = secs.map(([id, t, x]) => `<button type="button" class="chip-ir" data-ir-sec="${id}">${t}${x ? ` <small>${esc(x)}</small>` : ''}</button>`).join('');
}

/** Avisos: facturas vencidas o que vencen en 3 días. */
function avisosFacturas(avisos) {
  facturasPendientes().forEach((v) => {
    const n = diasHasta(v.vencimiento);
    const m = Number(v.monto) ? ` (${plata(v.monto)})` : '';
    const ir = 'facturas:' + mesFactura(v);
    if (debitoAConfirmar(v)) { avisos.push(['🏦', `Débito de ${v.concepto}${m} del ${fechaDMA(v.vencimiento)} en ${nombreCuenta(v.medio)}: confirmalo cuando lo veas en el extracto.`, ir]); return; }
    if (v.debito === 'si') { if (n <= 3) avisos.push(['🏦', `${v.concepto}${m} se debita ${n === 0 ? 'hoy' : `en ${n} ${n === 1 ? 'día' : 'días'}`} de ${nombreCuenta(v.medio)}: que haya saldo.`, ir]); return; }
    if (n < 0) avisos.push(['🧾', `${v.concepto}${m} venció el ${fechaDMA(v.vencimiento)} y no está pagada.`, ir]);
    else if (n <= 3) avisos.push(['🧾', `${v.concepto}${m} ${n === 0 ? 'vence hoy' : `vence en ${n} ${n === 1 ? 'día' : 'días'}`}.`, ir]);
  });
}

/** Control: el total de las facturas devengadas pendientes es el saldo de su cuenta de deuda. */
function controlFacturas(add) {
  if (!hayVencimientos()) return;
  const porDeuda = {};
  app.estado.vencimientos.forEach((v) => { if (v.deuda) porDeuda[v.deuda] = porDeuda[v.deuda] || 0; });
  facturasPendientes().forEach((v) => { if (v.deuda) porDeuda[v.deuda] += C.centavos(v.monto); });
  Object.keys(porDeuda).forEach((c) => {
    // Saldo a hoy (saldoHasta ya da el pasivo como "a pagar", en positivo).
    const saldo = C.centavos(C.saldoHasta(app.estado.resumen, c, '9999-12'));
    const ok = saldo === porDeuda[c];
    add(ok, ok ? `${nombreCuenta(c)}: el saldo coincide con las facturas sin pagar (${plata(C.pesos(saldo))}).`
      : `${nombreCuenta(c)} tiene un saldo de ${plata(C.pesos(saldo))} y las facturas sin pagar suman ${plata(C.pesos(porDeuda[c]))}: revisá si hay un movimiento cargado a mano en esa cuenta.`, null, 'cuenta:' + c);
  });
}

// ───────────────────────── Asiento manual (libre, con PIN) ─────────────────────────
// Para lo que no entra en ningún tipo (reclasificaciones, correcciones entre cuentas, ajustes de ejercicios
// anteriores contra 3.x). Se elige cada cuenta y su Debe o Haber; tiene que balancear. Va con tipo "ajuste".

const cuentasLibres = () => cuentas().filter((c) => esHoja(c.codigo) && activa(c) && c.codigo.length > 1).sort((a, b) => compararNombres(a.nombre, b.nombre));

function filaLibre(l = {}) {
  const ops = cuentasLibres().map((c) => `<option value="${c.codigo}"${c.codigo === l.cuenta ? ' selected' : ''}>${esc(c.nombre + ' (' + c.codigo + ')')}</option>`).join('');
  return `<tr><td><select class="lib-cuenta" aria-label="Cuenta"><option value="">Elegí…</option>${ops}</select></td>
    <td><input class="lib-debe" inputmode="decimal" placeholder="$ 0,00" aria-label="Debe" value="${l.debe ? formato.format(l.debe) : ''}"></td>
    <td><input class="lib-haber" inputmode="decimal" placeholder="$ 0,00" aria-label="Haber" value="${l.haber ? formato.format(l.haber) : ''}"></td>
    <td><button type="button" class="icono" data-lib-quitar aria-label="Quitar línea">×</button></td></tr>`;
}

function lineasLibres() {
  return $$('#lib-lineas tr').map((tr) => ({
    cuenta: tr.querySelector('.lib-cuenta').value,
    debe: leerMonto(tr.querySelector('.lib-debe').value),
    haber: leerMonto(tr.querySelector('.lib-haber').value),
  })).filter((l) => l.cuenta && (C.centavos(l.debe) || C.centavos(l.haber)));
}

function totalesLibre() {
  const ls = lineasLibres();
  const d = ls.reduce((s, l) => s + C.centavos(l.debe), 0);
  const h = ls.reduce((s, l) => s + C.centavos(l.haber), 0);
  $('#lib-totales').innerHTML = `Debe ${plata(C.pesos(d))} · Haber ${plata(C.pesos(h))} · ${d === h && d ? '✓ balancea' : `<span class="negativo">diferencia ${plata(C.pesos(Math.abs(d - h)))}</span>`}`;
  return { ls, ok: d === h && d > 0 && ls.length >= 2 };
}

async function abrirAsientoLibre() {
  if (((app.estado && app.estado.version) || 0) < 16) { toast('Para cargar asientos manuales hay que pegar el script nuevo de la planilla (versión 16).', true); return; }
  if (mesCerrado(app.mes)) { toast(`${nombreMes(app.mes)} está cerrado: elegí un mes abierto.`, true); return; }
  const dlg = $('#dlg-libre');
  const hoy = hoyIso();
  $('#lib-fecha').value = hoy.slice(0, 7) === app.mes ? hoy : ultimoDia(app.mes);
  $('#lib-concepto').value = '';
  $('#lib-notas').value = '';
  $('#lib-lineas').innerHTML = filaLibre() + filaLibre();
  totalesLibre();
  dlg.returnValue = '';
  dlg.showModal();
  const ok = await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true }));
  if (!ok) return;
  const { ls, ok: balancea } = totalesLibre();
  const fecha = $('#lib-fecha').value;
  const concepto = $('#lib-concepto').value.trim();
  if (!balancea) { toast('El asiento tiene que balancear (Debe = Haber) y llevar al menos dos líneas', true); return; }
  if (ls.some((l) => C.centavos(l.debe) && C.centavos(l.haber))) { toast('Cada línea va al Debe o al Haber, no a los dos', true); return; }
  if (!fecha || !concepto) { toast('Falta la fecha o el concepto', true); return; }
  if (mesCerrado(fecha.slice(0, 7))) { toast(`${nombreMes(fecha.slice(0, 7))} está cerrado.`, true); return; }
  const pin = await pedirPin('Asiento manual', 'Los asientos manuales (cualquier cuenta al Debe o al Haber) se cargan con el PIN de administración.');
  if (!pin) return;
  const id = nuevoId();
  try {
    await api('asientoGuardar', { id, fecha, concepto: concepto.slice(0, 100), tipo: 'ajuste', cuotas: '', notas: $('#lib-notas').value.trim().slice(0, 200), origen: 'manual', vencimiento: '', lineas: ls, libre: true, pin });
    await cargar();
    toast('Asiento cargado ✓', false, { texto: 'Deshacer', hacer: async () => { try { await api('asientoBorrar', { id }); await cargar(); toast('Deshecho'); } catch (e) { toast(e.message, true); } } });
  } catch (e) { toast(e.message, true); }
}

// ───────────────────────── Control de salud de la contabilidad ─────────────────────────

/** Revisiones de consistencia, como haría un contador antes de presentar: [ok, texto]. */
function controlesSalud(mes = app.mes, paraCerrar = false) {
  const r = app.estado.resumen;
  const hoy = hoyIso();
  const out = [];
  const add = (ok, texto, lista, ir, bloquea) => out.push([ok, texto, lista, ir, !ok && !!bloquea]);
  const t = totalesSumas(filasSumasSaldos(mes));
  add(t.cuadra, t.cuadra ? 'Balance de sumas y saldos: Debe = Haber y saldos deudores = acreedores.' : 'El balance de sumas y saldos no cuadra: hay un asiento desbalanceado. Avisanos, es un error.', null, null, true);
  const p = C.patrimonio(r, mes);
  add(p.cuadra, p.cuadra ? 'Estado patrimonial: activo − pasivo = patrimonio neto.' : 'El estado patrimonial no cuadra con los resultados.', null, null, true);
  const e = evolucionPN(mes);
  add(e.cuadra, e.cuadra ? 'La evolución del patrimonio neto llega al patrimonio del estado patrimonial.' : 'La evolución del patrimonio neto no llega al patrimonio del estado patrimonial.', null, null, true);
  const sinCerrar = [...new Set(Object.values(r).flatMap((x) => Object.keys(x)))]
    .filter((m) => /^\d{4}-\d{2}$/.test(m) && m < (paraCerrar ? mes : hoy.slice(0, 7)) && !mesCerrado(m)).sort();
  add(!sinCerrar.length, sinCerrar.length ? `Meses anteriores sin cerrar: ${sinCerrar.map((m) => nombreMes(m)).join(', ')}. Cerrarlos deja los números firmes.` : 'Los meses anteriores están cerrados.', null, 'cierres');
  const negativos = medios().filter((c) => C.centavos(C.saldoHasta(r, c.codigo, mes)) < 0);
  add(!negativos.length, negativos.length ? (negativos.length === 1 ? 'Una cuenta con saldo negativo' : `${negativos.length} cuentas con saldo negativo`) + ', que no puede ser salvo un descubierto. Suele faltar el saldo inicial (Ajustes › Datos › Empezar a registrar desde un mes) o cargar una entrada:' : 'Ningún medio de pago tiene saldo negativo.',
    negativos.length ? negativos.map((c) => [c.nombre, C.saldoHasta(r, c.codigo, mes), 'cuenta:' + c.codigo]) : undefined);
  const aFavor = tarjetas().filter((c) => C.centavos(C.saldoHasta(r, c.codigo, mes)) < 0);
  if (aFavor.length) add(false, `Tarjetas con saldo a favor (¿un pago duplicado o una compra sin cargar?): ${aFavor.map((c) => c.nombre).join(', ')}.`);
  const limite = new Date(Date.parse(hoy + 'T00:00') - 60 * 86400000).toISOString().slice(0, 10);
  const viejas = (app.estado.pendientesConciliar || []).filter((l) => String(l.fecha) < limite);
  if (app.estado.pendientesConciliar) add(!viejas.length, viejas.length ? `${viejas.length} ${viejas.length === 1 ? 'movimiento' : 'movimientos'} de bancos y tarjetas de hace más de 60 días sin conciliar: revisalos contra el extracto (Mayor › Conciliar con el extracto).` : 'No hay movimientos sin conciliar de hace más de 60 días.', null, 'cuenta:' + ((viejas[0] || {}).cuenta || ''));
  const sinVida = bienesSinVida();
  if (sinVida.length) add(false, `Algunos bienes se amortizan y estos no, porque no tienen vida útil (está bien si es un terreno o si ya no lo tienen): ${sinVida.map((b) => b.nombre).join(', ')}.`);
  // Estos dos miran los asientos del mes que está en pantalla.
  if (mes === app.mes && calculoAmortizacion(mes).length) add(amortizadoEn(mes), amortizadoEn(mes) ? `${nombreMes(mes)} tiene la amortización cargada.` : `Falta la amortización de ${nombreMes(mes)} (Balance › Amortizar bienes de uso).`);
  if (mes === app.mes && cuentasEnMoneda().length) add(revaluadoEn(mes), revaluadoEn(mes) ? `Las cuentas en moneda extranjera están revaluadas en ${nombreMes(mes)}.` : `Falta revaluar las cuentas en dólares y euros en ${nombreMes(mes)}.`, null, 'balance');
  const aCobrar = creditos().filter((c) => C.centavos(C.saldoHasta(r, c.codigo, mes)) < 0);
  if (aCobrar.length) add(false, `Créditos con saldo negativo (se cobró más de lo devengado): ${aCobrar.map((c) => c.nombre).join(', ')}.`);
  controlFacturas(add);
  add(!cola.length, cola.length ? `${cola.length} ${cola.length === 1 ? 'movimiento espera' : 'movimientos esperan'} para enviarse a la planilla (falta conexión).` : 'Todo lo cargado está en la planilla.', null, null, true);
  const v = (app.estado && app.estado.version) || 0;
  add(v >= VERSION_SCRIPT, v >= VERSION_SCRIPT ? `El script de la planilla está al día (versión ${v}).` : `El script de la planilla es viejo (versión ${v}, hace falta la ${VERSION_SCRIPT}): pegá el nuevo.`);
  return out;
}

/**
 * Control previo al cierre de un mes (2.72.0, criterio contable): lo mismo que Control de la contabilidad, para ese mes, más lo que tiene que
 * estar antes de dejarlo firme. Bloquea solo lo que haría firmes números que no cuadran o incompletos en la planilla; lo demás, avisa.
 */
function controlesCierreMes(mes) {
  const cs = controlesSalud(mes, true);
  const add = (ok, texto, ir) => cs.push([ok, texto, null, ir, false]);
  if (hoyIso() < ultimoDia(mes)) add(false, `${nombreMes(mes)} todavía no terminó: después de cerrarlo no se puede cargar nada más con fecha de ese mes.`);
  if (mes === app.mes) {
    const falta = recurrentes().filter((a) => !cargadoEnMes(a));
    if (falta.length) add(false, `Movimientos que se repiten y no se cargaron: ${falta.map((a) => a.nombre).join(', ')}.`, 'repetidos');
    // El efectivo no tiene extracto: se controla con el arqueo.
    const conExtracto = medios().filter((c) => c.clase !== 'efectivo' && !/efectivo/i.test(c.nombre)).map((c) => c.codigo);
    const sin = (app.estado.asientos || []).filter((l) => l.conciliado !== 'si' && conExtracto.includes(l.cuenta)).length;
    if (conExtracto.length) add(!sin, sin ? `${sin} ${sin === 1 ? 'movimiento' : 'movimientos'} de bancos y billeteras sin conciliar con el extracto.` : 'Los movimientos de bancos y billeteras están conciliados.', 'cuenta:' + conExtracto[0]);
    const cuotas = cuotasAPagar().filter((x) => !x.pagada);
    if (cuotas.length) add(false, `Cuotas de préstamos que vencieron y no figuran pagadas: ${cuotas.map((x) => `${x.c.nombre} ${x.q.cuota}/${x.total}`).join(', ')}.`, 'cuotas');
  }
  const pend = facturasPendientes().filter((v) => mesFactura(v) <= mes);
  if (pend.length) cs.push([null, `${pend.length} ${pend.length === 1 ? 'factura queda sin pagar' : 'facturas quedan sin pagar'}: está bien cerrar igual, el gasto ya cuenta en su mes y la deuda sigue pendiente.`, null, 'facturas', false]);
  return cs;
}

/** Muestra el control y devuelve true si se decide seguir y cerrar. */
function controlCierreMes(mes) {
  const cs = controlesCierreMes(mes);
  const bloquea = cs.some((c) => c[4]);
  const ojo = cs.filter((c) => c[0] === false && !c[4]).length;
  const orden = (c) => (c[4] ? 0 : c[0] === false ? 1 : c[0] === null ? 2 : 3);
  const icono = (c) => (c[4] ? '❌' : c[0] === false ? '⚠️' : c[0] === null ? 'ℹ️' : '✓');
  const fila = (c) => `<div class="aviso-item"${c[0] === true || c[2] ? '' : abre(c[3])}><span>${icono(c)}</span><span>${esc(c[1])}${c[2] ? `<ul class="lista-simple">${c[2].map(([n, v, ir]) => `<li${abre(ir)}><span>${esc(n)}</span><span class="num negativo">${plata(v)}</span></li>`).join('')}</ul>` : ''}</span></div>`;
  const bien = cs.filter((c) => c[0] === true);
  $('#cm-titulo').textContent = `Cerrar ${nombreMes(mes)}`;
  $('#cm-lista').innerHTML = cs.filter((c) => c[0] !== true).sort((x, y) => orden(x) - orden(y)).map(fila).join('')
    + `<details class="salud-bien"><summary>${bien.length} ${bien.length === 1 ? 'control' : 'controles'} en orden</summary>${bien.map(fila).join('')}</details>`;
  $('#cm-nota').textContent = bloquea ? 'Hay que resolver lo marcado con ❌ antes de cerrar.'
    : ojo ? 'Lo marcado con ⚠️ no impide cerrar, pero revisalo antes: después, para corregir hay que anular o ajustar en un mes abierto.'
      : 'Todo en orden: podés cerrarlo.';
  $('#btn-cm-cerrar').disabled = bloquea;
  $('#btn-cm-cerrar').textContent = ojo ? 'Cerrar igual' : 'Seguir y cerrar';
  const dlg = $('#dlg-cierre-mes');
  dlg.returnValue = '';
  dlg.showModal();
  return new Promise((ok) => dlg.addEventListener('close', () => ok(dlg.returnValue === 'cerrar'), { once: true }));
}

/** Indicadores › Control de la contabilidad (en Ajustes hasta 2.67; al lado de Avisos por pedido de la usuaria): lo que hay que revisar a la vista y lo que está bien, plegado. */
function renderSalud() {
  if (!$('#salud-lista') || !app.estado) return;
  const cs = controlesSalud();
  const mal = cs.filter((c) => !c[0]);
  const bien = cs.filter((c) => c[0]);
  const antes = $('#salud-lista .salud-bien');
  const abierto = antes && antes.open;
  const fila = ([ok, t, lista, ir]) => `<div class="aviso-item"${ok || lista ? '' : abre(ir)}><span>${ok ? '✓' : '⚠️'}</span><span>${esc(t)}${lista ? `<ul class="lista-simple">${lista.map(([n, v, ir2]) => `<li${abre(ir2)}><span>${esc(n)}</span><span class="num negativo">${plata(v)}</span></li>`).join('')}</ul>` : ''}</span></div>`;
  const r = $('#salud-resumen');
  r.textContent = mal.length ? `⚠ ${mal.length} para revisar` : '✓ todo en orden';
  r.classList.toggle('prest-ojo', mal.length > 0);
  $('#salud-lista').innerHTML = mal.map(fila).join('')
    + `<details class="salud-bien"${abierto ? ' open' : ''}><summary>${bien.length} ${bien.length === 1 ? 'control' : 'controles'} en orden</summary>${bien.map(fila).join('')}</details>`;
}

// ───────────────────────── Eventos ─────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  $('#btn-amortizar').addEventListener('click', amortizarBienes);
  $('#btn-sumas-descargar').addEventListener('click', descargarSumasSaldos);
  $('#btn-er-descargar').addEventListener('click', descargarEstadoResultados);
  $('#btn-esp-descargar').addEventListener('click', () => descargar(`estado-patrimonial-${app.mes}.xlsx`, Xlsx.crear('Situación patrimonial', datosSituacion(app.mes), OPC_SITUACION)));
  $('#btn-eepn-descargar').addEventListener('click', descargarEvolucionPN);
  $('#btn-conciliacion').addEventListener('click', abrirConciliacion);
  $('#conc-extracto').addEventListener('input', renderConciliacion);
  $('#btn-conc-descargar').addEventListener('click', descargarConciliacion);
  $('#recurrentes-lista').addEventListener('click', (e) => { const b = e.target.closest('[data-recurrente]'); if (b) cargarRecurrente(b.dataset.recurrente); });
  $('#lista-atajos').addEventListener('click', (e) => { const b = e.target.closest('[data-editar-atajo]'); if (b) editarAtajo(b.dataset.editarAtajo); });
  $('#btn-asiento-libre').addEventListener('click', abrirAsientoLibre);
  $('#btn-arranque').addEventListener('click', abrirArranque);
  $('#btn-venc-nueva').addEventListener('click', () => dialogoFactura());
  $('#btn-venc-clonar').addEventListener('click', () => clonarSeleccionadas());
  $('#btn-venc-eliminar').addEventListener('click', eliminarSeleccionadas);
  // Casillas de la grilla: se actualizan en el lugar (sin volver a dibujar), así no se pierde el desplazamiento.
  $('#venc-lista').addEventListener('change', (e) => {
    const sel = selFacturas();
    if (e.target.matches('[data-venc-sel]')) {
      const tr = e.target.closest('tr[data-venc]');
      if (e.target.checked) sel.add(tr.dataset.venc); else sel.delete(tr.dataset.venc);
      tr.classList.toggle('sel', e.target.checked);
    } else if (e.target.matches('[data-venc-sel-todas]')) {
      const marcar = e.target.checked;
      (app.vencLista || []).forEach((v) => { if (marcar) sel.add(v.id); else sel.delete(v.id); });
      $$('#venc-lista tr[data-venc]').forEach((tr) => { tr.classList.toggle('sel', marcar); tr.querySelector('[data-venc-sel]').checked = marcar; });
    } else return;
    actualizarSeleccionFacturas();
  });
  $('#liq-cuenta').addEventListener('change', () => { app.liqCuenta = $('#liq-cuenta').value; renderLiquidacion(); });
  $('#btn-apagar-todo').addEventListener('click', alternarAPagarTodo);
  $('#sub-apagar').addEventListener('toggle', actualizarBotonAPagar, true); // toggle no sube: se escucha en la captura
  $('#apagar-indice').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ir-sec]');
    if (!b) return;
    const sec = $('#' + b.dataset.irSec);
    sec.open = true;
    sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#btn-liq-descargar').addEventListener('click', descargarLiquidacion);
  $('#btn-flujo-todo').addEventListener('click', alternarFlujoTodo);
  $('#ind-flujo').addEventListener('toggle', actualizarBotonFlujo, true); // toggle no sube: se escucha en la captura
  $('#btn-liq-reintegro').addEventListener('click', registrarReintegro);
  $('#btn-venc-confirmar').addEventListener('click', () => confirmarDebitos(app.estado.vencimientos.filter(debitoAConfirmar).map((v) => v.id)));
  // Filtros y orden de la grilla de facturas (2.29.0).
  $('#venc-filtros').addEventListener('change', (e) => { const k = e.target.dataset.vf; if (k && k !== 'texto') { app.vencF[k] = e.target.value; renderFacturas(); } });
  $('#venc-filtros').addEventListener('input', (e) => {
    if (e.target.dataset.vf !== 'texto') return;
    app.vencF.texto = e.target.value;
    clearTimeout(app.vencT);
    app.vencT = setTimeout(() => { renderFacturas(); const i = $('#venc-filtros [data-vf="texto"]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250);
  });
  $('#venc-chips').addEventListener('click', (e) => {
    const q = e.target.closest('[data-vf-quitar]');
    if (q) { app.vencF[q.dataset.vfQuitar] = ''; renderFacturas(); }
    if (e.target.closest('[data-vf-limpiar]')) { Object.assign(app.vencF, { mes: '', estado: '', cuenta: '', deuda: '', medio: '', debito: '', texto: '' }); renderFacturas(); }
  });
  $('#venc-lista').addEventListener('click', (e) => {
    const b = e.target.closest('[data-vorden]');
    if (!b) return;
    const k = b.dataset.vorden;
    const antes = app.vencF.criterios || [];
    const i = antes.findIndex((c) => c.k === k);
    if (e.shiftKey) {
      // Shift: suma la columna como criterio siguiente; otra vez invierte su sentido y a la tercera la saca.
      const st = antes.map((c) => ({ k: c.k, dir: c.dir }));
      if (i < 0) st.push({ k, dir: 1 });
      else if (st[i].dir > 0) st[i].dir = -1;
      else st.splice(i, 1);
      app.vencF.criterios = st.length ? st : [{ k: 'vence', dir: 1 }];
    } else {
      // Clic común: solo esa columna (si ya era la única, invierte el sentido).
      app.vencF.criterios = [{ k, dir: antes.length === 1 && i === 0 ? -antes[0].dir : 1 }];
    }
    renderFacturas();
  });
  $('#btn-ver-apagar').addEventListener('click', () => { app.sub = 'apagar'; entrarAPagar(); renderMovimientos(); });
  $('#venc-lista').addEventListener('click', (e) => {
    const fila = e.target.closest('[data-venc]');
    if (!fila) return;
    const id = fila.dataset.venc;
    if (e.target.closest('[data-venc-pagar]')) pagarFactura(id);
    else if (e.target.closest('[data-venc-confirmar]')) confirmarDebitos([id]);
    else if (e.target.closest('[data-venc-editar]')) dialogoFactura(app.estado.vencimientos.find((v) => v.id === id));
    else if (e.target.closest('[data-venc-borrar]')) borrarFactura(id);
    else if (e.target.closest('[data-venc-clonar]')) clonarFacturaAnio(id);
    else if (e.target.closest('[data-venc-repetir]')) {
      const v = app.estado.vencimientos.find((x) => x.id === id);
      if (v) dialogoFactura({ concepto: v.concepto, cuenta: v.cuenta, deuda: v.deuda, medio: v.medio, monto: v.monto, notas: v.notas, debito: v.debito, comparte: v.comparte, parte: v.parte, paga: v.paga, periodo: v.periodo });
    }
  });
  $('#arr-mes').addEventListener('change', renderArranque);
  $('#arr-filas').addEventListener('input', difArranque);
  $('#arr-filas').addEventListener('click', (e) => { const b = e.target.closest('[data-repartir]'); if (b) alternarRepartoArranque(b.dataset.repartir); });
  $('#lib-agregar').addEventListener('click', () => { $('#lib-lineas').insertAdjacentHTML('beforeend', filaLibre()); totalesLibre(); });
  $('#lib-lineas').addEventListener('input', totalesLibre);
  $('#lib-lineas').addEventListener('change', totalesLibre);
  $('#lib-lineas').addEventListener('click', (e) => { if (e.target.closest('[data-lib-quitar]') && $$('#lib-lineas tr').length > 2) { e.target.closest('tr').remove(); totalesLibre(); } });
  document.addEventListener('click', async (e) => {
    const r = e.target.closest('[data-crear-amort]');
    if (r) {
      cerrarMenuCuenta();
      const b = cuenta(r.dataset.crearAmort);
      if (!b) return;
      try {
        await api('cuentaGuardar', { nombre: ('Amort. acum. ' + b.nombre).slice(0, 60), padre: b.padre, uso: '', regulariza: b.codigo });
        await cargar();
        toast(`Creada "Amort. acum. ${b.nombre}". Si ya tenía amortización, cargala con ⋯ › Saldo inicial.`);
      } catch (err) { toast(err.message, true); }
      return;
    }
    const s = e.target.closest('[data-saldo-inicial]');
    if (s) { cerrarMenuCuenta(); abrirSaldoInicial(s.dataset.saldoInicial); }
  });
  $('#si-orig').addEventListener('input', () => {
    const o = leerMonto($('#si-orig').value);
    const q = leerMonto($('#si-cotiz').value);
    $('#si-monto').value = o && q ? formato.format(C.aPesos(o, q)) : '';
  });
  $('#si-cotiz').addEventListener('input', () => $('#si-orig').dispatchEvent(new Event('input')));
});

// ───────────────────────── Orden de todas las grillas ─────────────────────────
// 2.37.0, pedido de la usuaria: toda grilla con encabezado se ordena tocando el título de la columna
// (↑ ascendente, ↓ descendente y, la tercera vez, el orden original). Es genérico: vale para cualquier
// table.tabla con thead, también las nuevas. Las filas de sección y de totales quedan fijas en su lugar y
// se ordena lo que está entre ellas; los asientos del Diario (asiento-inicio + sus líneas) y los rubros
// del Estado de resultados (er-rubro + er-cuenta) se mueven en bloque. El orden se recuerda en memoria
// por grilla y se vuelve a aplicar cuando la grilla se redibuja. Facturas a pagar tiene su propio orden.
const ordenGrillas = new Map(); // clave de la grilla → [{ col, dir }, …]: la primera es el criterio principal (2.47.3: Shift+clic suma más)
// 2.37.2, pedido de la usuaria: el Diario arranca ordenado por N.º de asiento, del más nuevo al más viejo.
ordenGrillas.set('#lista-diario', [{ col: 0, dir: -1 }]);

/** Cuerpo que se ordena: el de los datos (en la Planilla de la PC, la fila de carga va en otro cuerpo aparte, arriba). */
const cuerpoGrilla = (t) => t.querySelector('tbody:not(.fila-nueva)') || t.tBodies[0];

function claveGrilla(t) {
  if (t.id) return '#' + t.id;
  const tb = cuerpoGrilla(t);
  if (tb && tb.id) return '#' + tb.id;
  const cont = t.parentElement && t.parentElement.closest('[id]');
  return cont ? '#' + cont.id + ':' + Array.from(cont.querySelectorAll('table')).indexOf(t) : null;
}

const grillaOrdenable = (t) => t.matches('table.tabla') && t.tHead && t.tHead.rows.length && t.tBodies.length
  && !t.tHead.querySelector('.th-orden') && !t.classList.contains('conc-total');

function textoCelda(td) {
  if (!td) return '';
  const tilde = td.querySelector('input[type=checkbox]');
  if (tilde) return tilde.checked ? '1' : '0';
  const campo = td.querySelector('input, select');
  if (campo) return campo.tagName === 'SELECT' ? ((campo.selectedOptions[0] || {}).textContent || '') : campo.value;
  return td.textContent;
}

/** Clave para comparar: { n } si es fecha (d/m o dd/mm/aa), monto o número; { t } si es texto; null si está vacía. */
function claveCelda(txt) {
  const s = String(txt).replace(/\s+/g, ' ').trim();
  if (!s || s === '—' || s === '-') return null;
  let m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?: (\d{2}):(\d{2}))?$/);
  if (m) return { n: (m[3] ? Number(m[3].slice(-2)) : 0) * 10000 + Number(m[2]) * 100 + Number(m[1]) + (m[4] ? (Number(m[4]) * 60 + Number(m[5])) / 1440 : 0) };
  m = s.match(/^([+−\-⇄▲▼]?)\s*(?:US\$|\$|€)?\s*([+−-]?)\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?\s*%?$/);
  if (m) {
    const n = Number(m[3].replace(/\./g, '') + (m[4] ? '.' + m[4] : ''));
    return { n: /[−-]/.test(m[1] + m[2]) ? -n : n };
  }
  return { t: s };
}

function compararClaves(a, b) {
  if (!a || !b) return a ? -1 : b ? 1 : 0; // las vacías siempre al final
  if ('n' in a && 'n' in b) return a.n - b.n;
  if ('n' in a) return -1;
  if ('n' in b) return 1;
  return a.t.localeCompare(b.t, 'es', { numeric: true, sensitivity: 'base' });
}

const inicioDeBloque = (tr) => tr.classList.contains('asiento-inicio') || tr.classList.contains('er-rubro');

/** Parte el cuerpo en filas fijas (secciones, totales, avisos) y tramos de bloques que se ordenan entre sí. */
function partesGrilla(tb, ncols) {
  const filas = Array.from(tb.rows);
  const conBloques = filas.some(inicioDeBloque);
  const partes = [];
  let tramo = null;
  filas.forEach((tr) => {
    const fija = 'fijo' in tr.dataset || /(^|\s)(seccion|total|resultado|er-seccion|er-total)(\s|$)/.test(tr.className);
    if (!fija && conBloques && !inicioDeBloque(tr) && tramo && tramo.length) { tramo[tramo.length - 1].push(tr); return; }
    const primera = tr.cells[0] ? tr.cells[0].textContent.trim() : '';
    if (fija || tr.cells.length < ncols || /^totales?\b/i.test(primera)) {
      tramo = null;
      partes.push(tr);
      return;
    }
    if (!tramo) { tramo = []; partes.push(tramo); }
    tramo.push([tr]);
  });
  return partes;
}

function aplicarOrdenGrilla(t, st) {
  const tb = cuerpoGrilla(t);
  const filas = Array.from(tb.rows);
  if (!filas.length) return;
  filas.forEach((tr, i) => { if (tr._ordOriginal === undefined) tr._ordOriginal = i; });
  const ncols = Array.from(t.tHead.rows[0].cells).reduce((s, c) => s + c.colSpan, 0);
  const frag = document.createDocumentFragment();
  partesGrilla(tb, ncols).forEach((p) => {
    if (!Array.isArray(p)) { frag.appendChild(p); return; }
    const bloques = p.map((b) => {
      const fijos = b[0].dataset.orden ? JSON.parse(b[0].dataset.orden) : null; // fila en edición: por lo que decía antes de editar
      return { b, ks: st ? st.map((x) => claveCelda(fijos ? fijos[x.col] || '' : textoCelda(b[0].cells[x.col]))) : null, o: b[0]._ordOriginal };
    });
    bloques.sort((x, y) => {
      if (st) {
        // Varias columnas: se ordena por la primera y, si empatan, por la siguiente, y así.
        for (let i = 0; i < st.length; i++) {
          const c = compararClaves(x.ks[i], y.ks[i]);
          if (c) return x.ks[i] && y.ks[i] ? c * st[i].dir : c; // las vacías quedan al final en los dos sentidos
        }
      }
      return x.o - y.o;
    });
    bloques.forEach((x) => x.b.forEach((tr) => frag.appendChild(tr)));
  });
  tb.appendChild(frag);
}

function marcarEncabezado(t, st) {
  Array.from(t.tHead.rows[0].cells).forEach((th, i) => {
    if (!th.classList.contains('ordenable')) return;
    const k = st ? st.findIndex((x) => x.col === i) : -1;
    th.setAttribute('aria-sort', k >= 0 ? (st[k].dir > 0 ? 'ascending' : 'descending') : 'none');
    // Con más de una columna, el número dice la prioridad (1 = principal).
    if (k >= 0 && st.length > 1) th.dataset.prioridad = String(k + 1); else delete th.dataset.prioridad;
  });
}

/** Prepara los encabezados de las grillas nuevas y vuelve a ordenar las que se redibujaron. */
function revisarGrillas() {
  $$('table.tabla').forEach((t) => {
    if (!grillaOrdenable(t)) return;
    Array.from(t.tHead.rows[0].cells).forEach((th) => {
      if (th.classList.contains('ordenable')) return;
      const nombre = th.textContent.trim();
      const oculto = th.querySelector('.oculto');
      if (!nombre || (oculto && oculto.textContent.trim() === nombre)) return; // columnas de acciones
      th.classList.add('ordenable');
      th.tabIndex = 0;
      th.title = 'Ordenar por ' + nombre.toLowerCase() + ' (con Shift se suma como otro criterio)';
    });
    const st = ordenGrillas.get(claveGrilla(t));
    marcarEncabezado(t, st);
    const tb = cuerpoGrilla(t);
    if (st && tb.rows.length && tb.rows[0]._ordOriginal === undefined) aplicarOrdenGrilla(t, st);
  });
}

function alternarOrdenGrilla(th, sumar) {
  const t = th.closest('table');
  const clave = t && claveGrilla(t);
  if (!clave) return;
  const col = th.cellIndex;
  const antes = ordenGrillas.get(clave) || [];
  const i = antes.findIndex((x) => x.col === col);
  let st;
  if (sumar) {
    // Shift: la columna se suma como criterio siguiente; otra vez la invierte y a la tercera se quita.
    st = antes.map((x) => ({ col: x.col, dir: x.dir }));
    if (i < 0) st.push({ col, dir: 1 });
    else if (st[i].dir > 0) st[i].dir = -1;
    else st.splice(i, 1);
  } else {
    // Clic común: ordena solo por esa columna (↑, ↓ y orden original), como siempre.
    const dir = antes.length === 1 && i === 0 ? (antes[0].dir > 0 ? -1 : 0) : 1;
    st = dir ? [{ col, dir }] : [];
  }
  if (!st.length) st = null;
  if (st) ordenGrillas.set(clave, st); else ordenGrillas.delete(clave);
  aplicarOrdenGrilla(t, st);
  marcarEncabezado(t, st);
}

document.addEventListener('click', (e) => {
  const th = e.target.closest && e.target.closest('th.ordenable');
  if (th && !e.target.closest('button, a, input, select, label')) alternarOrdenGrilla(th, e.shiftKey);
});
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('th.ordenable')) {
    e.preventDefault();
    e.stopPropagation();
    alternarOrdenGrilla(e.target, e.shiftKey);
  }
}, true);
let revisionGrillas = false;
new MutationObserver(() => {
  if (revisionGrillas) return;
  revisionGrillas = true;
  requestAnimationFrame(() => { revisionGrillas = false; revisarGrillas(); });
}).observe(document.body, { childList: true, subtree: true });
revisarGrillas();

// ───────────────────────── Descargar el plan de cuentas (2.38.2) ─────────────────────────

const CLASE_USO = {
  medio: 'Disponible (medio de pago)', tarjeta: 'Tarjeta de crédito', prestamo: 'Préstamo', bien: 'Bien de uso',
  credito: 'Crédito a cobrar', deuda: 'Deuda a pagar', inversion: 'Inversión',
};
const TIPO_RAIZ = { 1: 'Activo', 2: 'Pasivo', 3: 'Patrimonio', 4: 'Ingresos', 5: 'Gastos' };

/** Plan de cuentas completo en .xlsx, por código: incluye dadas de baja y las cuentas que arma la app. */
const OPC_PLAN = { anchos: [10, 44, 7, 12, 34, 12, 26, 9, 10, 15, 34, 10, 13] };
function descargarPlanCuentas() {
  if (!cuentas().length) { toast('Todavía no hay plan de cuentas.'); return; }
  descargar(`plan-de-cuentas-${hoyIso()}.xlsx`, Xlsx.crear('Plan de cuentas', datosPlanCuentas(), OPC_PLAN));
}

function datosPlanCuentas() {
  const todas = ordenCodigo(cuentas());
  const usos = (app.estado && app.estado.usos) || {};
  const porCod = {};
  todas.forEach((c) => { porCod[c.codigo] = c; });
  const movs = (cod) => Object.keys(usos).reduce((s, k) => s + ((k === cod || k.startsWith(cod + '.')) ? Number(usos[k]) || 0 : 0), 0);
  const datos = [['Código', 'Cuenta', 'Nivel', 'Tipo', 'Cuenta madre', 'Imputable', 'Clase', 'Moneda', 'Gasto fijo',
    'Vida útil (años)', 'Regulariza a', 'Estado', 'Movimientos', 'Tipo de cuenta']];
  todas.forEach((c) => {
    const n = nivel(c.codigo);
    const madre = c.padre && porCod[c.padre] ? `${c.padre} ${porCod[c.padre].nombre}` : '';
    const reg = c.regulariza ? `${c.regulariza} ${(porCod[c.regulariza] || {}).nombre || ''}`.trim() : '';
    const hoja = esHoja(c.codigo);
    datos.push([String(c.codigo), '   '.repeat(n - 1) + c.nombre, n, TIPO_RAIZ[String(c.codigo).split('.')[0]] || c.tipo || '',
      madre, hoja ? 'Sí' : 'No (rubro)', CLASE_USO[c.uso] || (reg ? 'Regularizadora' : ''), c.moneda || (hoja && n > 1 ? 'Pesos' : ''),
      c.fijo === 'si' ? 'Sí' : '', Number(c.vida) > 0 ? Number(c.vida) : '', reg, activa(c) ? 'Activa' : 'De baja', movs(c.codigo), c.clase ? (CLASES_CUENTA[c.clase] || c.clase) : '']);
  });
  return datos;
}

document.addEventListener('click', (e) => { if (e.target.closest('#btn-plan-descargar')) descargarPlanCuentas(); });

// ───────────────────────── Cierre del ejercicio: control previo y carpeta (2.39.0) ─────────────────────────
// Pedido de la usuaria contadora. El control repite lo que el script exige (meses cerrados, ejercicio anterior
// cerrado) y agrega los ajustes de cierre que conviene hacer antes (amortización, revaluación, conciliación).
// La carpeta junta en un solo .xlsx lo que sería el Libro Inventario y Balances más el Diario y el Mayor del año.

/** Meses AAAA-MM con movimientos según el resumen (sin la clave del cierre 'AAAA-12~'). */
function mesesConMovimientos() {
  const r = (app.estado && app.estado.resumen) || {};
  return [...new Set(Object.values(r).flatMap((x) => Object.keys(x)))].filter((m) => /^\d{4}-\d{2}$/.test(m)).sort();
}

/** Controles antes de cerrar el ejercicio `anio`: [{ ok (true, false o null = recordatorio), texto, bloquea }]. */
function controlesEjercicio(anio) {
  const r = app.estado.resumen;
  const dic = anio + '-12';
  const out = [];
  const add = (ok, texto, bloquea = false) => out.push({ ok, texto, bloquea: bloquea && !ok });
  const meses = mesesConMovimientos();
  const abiertos = meses.filter((m) => m.startsWith(anio + '-') && !mesCerrado(m));
  if (!mesCerrado(dic) && !abiertos.includes(dic)) abiertos.push(dic);
  add(!abiertos.length, abiertos.length ? `Faltan cerrar: ${abiertos.map((m) => nombreMes(m)).join(', ')}.` : `Todos los meses de ${anio} están cerrados.`, true);
  const previo = meses.filter((m) => m < anio + '-01').pop();
  if (previo) {
    const pa = previo.slice(0, 4);
    const ok = !!(app.estado.ejercicios || {})[pa];
    add(ok, ok ? `El ejercicio ${pa} está cerrado.` : `Primero hay que cerrar el ejercicio ${pa}.`, true);
  }
  const t = totalesSumas(filasSumasSaldos(dic));
  add(t.cuadra, t.cuadra ? 'Balance de sumas y saldos al 31/12: Debe = Haber.' : 'El balance de sumas y saldos al 31/12 no cuadra (hay un asiento desbalanceado). Avisanos, es un error.', true);
  const p = C.patrimonio(r, dic);
  const e = evolucionPN(dic);
  add(p.cuadra && e.cuadra, p.cuadra && e.cuadra ? 'Estado patrimonial y evolución del patrimonio neto cuadran.' : 'El estado patrimonial o la evolución del patrimonio neto no cuadran. Avisanos, es un error.', true);
  // Ajustes de cierre: solo se pueden ver mirando diciembre (los asientos del mes están en memoria).
  const enDic = app.mes === dic;
  if (enDic && calculoAmortizacion(dic).length) add(amortizadoEn(dic), amortizadoEn(dic) ? 'La amortización de diciembre está cargada.' : 'Falta la amortización de diciembre de los bienes de uso (reabrí diciembre, Balance › Amortizar bienes de uso).');
  const sinVida = bienesSinVida();
  if (sinVida.length) add(false, `Algunos bienes se amortizan y estos no, porque no tienen vida útil (está bien si es un terreno o si ya no lo tienen): ${sinVida.map((b) => b.nombre).join(', ')}.`);
  if (enDic && cuentasEnMoneda().length) add(revaluadoEn(dic), revaluadoEn(dic) ? 'Las cuentas en moneda extranjera están revaluadas al tipo de cambio de cierre.' : 'Falta revaluar las cuentas en dólares y euros al tipo de cambio de cierre.');
  const invs = inversiones().filter((c) => C.centavos(C.saldoHasta(r, c.codigo, dic)));
  if (invs.length) add(null, `Revisá que las inversiones estén a su valor al 31/12 (Indicadores › Inversiones): ${invs.map((c) => c.nombre).join(', ')}.`);
  const negativos = medios().filter((c) => C.centavos(C.saldoHasta(r, c.codigo, dic)) < 0);
  if (negativos.length) add(false, `Medios con saldo negativo al 31/12 (falta una entrada o sobra una salida, salvo un descubierto): ${negativos.map((c) => `${c.nombre} ${plata(C.saldoHasta(r, c.codigo, dic))}`).join(', ')}.`);
  const aFavor = tarjetas().filter((c) => C.centavos(C.saldoHasta(r, c.codigo, dic)) < 0);
  if (aFavor.length) add(false, `Tarjetas con saldo a favor al 31/12: ${aFavor.map((c) => c.nombre).join(', ')}.`);
  const aCobrar = creditos().filter((c) => C.centavos(C.saldoHasta(r, c.codigo, dic)) < 0);
  if (aCobrar.length) add(false, `Créditos con saldo negativo al 31/12: ${aCobrar.map((c) => c.nombre).join(', ')}.`);
  if (app.estado.pendientesConciliar) {
    const sin = app.estado.pendientesConciliar.filter((l) => String(l.fecha) <= dic + '-31');
    add(!sin.length, sin.length ? `${sin.length} movimientos de bancos y tarjetas hasta el 31/12 sin conciliar (Mayor › Conciliar con el extracto).` : 'Bancos y tarjetas conciliados al 31/12.');
  }
  add(!cola.length, cola.length ? `${cola.length} ${cola.length === 1 ? 'movimiento espera' : 'movimientos esperan'} para enviarse a la planilla (falta conexión).` : 'Todo lo cargado está en la planilla.', true);
  return out;
}

const iconoControl = (c) => (c.ok === true ? '✓' : c.ok === null ? 'ℹ️' : c.bloquea ? '❌' : '⚠️');

/** Diálogo previo al cierre del ejercicio. Devuelve true si se elige cerrar. */
function controlCierreEjercicio(anio) {
  const cs = controlesEjercicio(anio);
  const bloquea = cs.some((c) => c.bloquea);
  const avisos = cs.filter((c) => c.ok === false && !c.bloquea).length;
  $('#ej-titulo').textContent = `Cerrar el ejercicio ${anio}`;
  const orden = (c) => (c.bloquea ? 0 : c.ok === false ? 1 : c.ok === null ? 2 : 3);
  $('#ej-lista').innerHTML = cs.slice().sort((a, b) => orden(a) - orden(b))
    .map((c) => `<div class="aviso-item"><span>${iconoControl(c)}</span><span>${esc(c.texto)}</span></div>`).join('');
  $('#ej-nota').textContent = bloquea ? 'Hay que resolver lo marcado con ❌ antes de cerrar.'
    : avisos ? 'Lo marcado con ⚠️ no impide cerrar, pero conviene revisarlo: después del cierre, corregir algo de este año obliga a reabrir el ejercicio.'
      : 'Todo listo. Antes de cerrar podés bajar la carpeta del ejercicio para guardarla.';
  $('#btn-ej-cerrar').disabled = bloquea;
  const dlg = $('#dlg-ejercicio');
  dlg.returnValue = '';
  dlg.showModal();
  return new Promise((ok) => dlg.addEventListener('close', () => ok(dlg.returnValue === 'cerrar'), { once: true }));
}

/** Hasta qué mes va la carpeta del año: diciembre si el año terminó; si no, el mes de hoy (o el que se mira). */
function hastaCarpeta(anio) {
  const hoy = hoyIso().slice(0, 7);
  if (anio + '-12' <= hoy) return anio + '-12';
  return hoy.startsWith(anio) ? hoy : app.mes;
}

const OPC_SITUACION = { anchos: [10, 52, 18], moneda: [2] };

/** AAAA-MM-DD del límite entre corriente y no corriente: 12 meses después del fin de `mes`. */
const limiteCorriente = (mes) => ultimoDia(`${Number(mes.slice(0, 4)) + 1}-${mes.slice(5)}`);

/**
 * Parte no corriente de una cuenta imputable al fin de `mes` (2.76.0, criterio de estudio: más de 12 meses).
 *   - Bienes de uso y su amortización acumulada: todo.
 *   - Préstamos (los que deben y los que les deben): el capital de las cuotas del cronograma que vencen después del límite.
 *   - Tarjetas: las cuotas de compras ya hechas que vencen después del límite.
 *   - Lo demás (plata, créditos, inversiones, cuentas a pagar): nada.
 */
function parteNoCorriente(c, mes) {
  const saldo = C.saldoHasta(app.estado.resumen, c.codigo, mes);
  if (c.uso === 'bien' || c.regulariza) return Number(saldo);
  const limite = limiteCorriente(mes);
  if (c.uso === 'prestamo') return C.noCorriente(saldo, datosPrestamo(c.codigo).tabla.map((q) => ({ vence: q.vencimiento, monto: q.capital })), limite);
  if (c.uso === 'tarjeta') {
    const fin = ultimoDia(mes);
    const partes = [];
    // Si la tarjeta no tiene el día de vencimiento cargado, se toma el 10 del mes siguiente al cierre.
    resumenesDe(c).resumenes.forEach((r) => r.items.forEach((x) => { if (x.fecha <= fin) partes.push({ vence: r.vence || sumarMeses(r.mes + '-10', 1), monto: x.monto }); }));
    return C.noCorriente(saldo, partes, limite);
  }
  return 0;
}

/** Activo y Pasivo separados en corriente y no corriente al fin de `mes`; `sinPlazo` = préstamos con saldo y sin cronograma. */
function corrientes(mes) {
  const r = app.estado.resumen;
  const hojas = cuentas().filter((c) => (C.tipoDe(c.codigo) === 'activo' || C.tipoDe(c.codigo) === 'pasivo') && esHoja(c.codigo) && c.codigo.includes('.') && C.centavos(C.saldoHasta(r, c.codigo, mes)));
  const no = {};
  hojas.forEach((c) => { no[c.codigo] = parteNoCorriente(c, mes); });
  const lado = (raiz) => {
    const n = hojas.filter((c) => c.codigo.startsWith(raiz + '.')).reduce((s, c) => s + C.centavos(no[c.codigo]), 0);
    return { no: C.pesos(n), corriente: C.pesos(C.centavos(C.saldoHasta(r, raiz, mes)) - n) };
  };
  return { activo: lado('1'), pasivo: lado('2'), cuentas: no, sinPlazo: hojas.filter((c) => c.uso === 'prestamo' && !cronogramaDe(c.codigo).length).map((c) => c.nombre) };
}

/** Estado de situación patrimonial al fin de `mes`, en corriente y no corriente, con rubros y subtotales (antes del cierre del ejercicio). */
function datosSituacion(mes) {
  const r = app.estado.resumen;
  const filas = [[`Estado de situación patrimonial al ${ultimoDia(mes).split('-').reverse().join('/')}`, '', ''], ['Código', 'Cuenta', 'Importe']];
  const saldo = (cod) => C.saldoHasta(r, cod, mes);
  const k = corrientes(mes);
  // Importe de una cuenta en la parte que se está armando; el de un rubro es la suma de sus cuentas.
  const valor = (c, esNo) => {
    if (!esHoja(c.codigo)) return cuentas().filter((x) => x.padre === c.codigo).reduce((s, x) => s + valor(x, esNo), 0);
    const no = C.centavos(k.cuentas[c.codigo] || 0);
    return esNo ? no : C.centavos(saldo(c.codigo)) - no;
  };
  const tiene = (c, esNo) => (esHoja(c.codigo) ? !!valor(c, esNo) : cuentas().some((x) => x.padre === c.codigo && tiene(x, esNo)));
  const rama = (cod, nivelBase, esNo) => {
    ordenCodigo(cuentas().filter((c) => c.padre === cod)).forEach((c) => {
      if (!tiene(c, esNo)) return;
      const sangria = '    '.repeat(nivel(c.codigo) - nivelBase + 1);
      const v = C.pesos(valor(c, esNo));
      if (esHoja(c.codigo)) { filas.push([c.codigo, sangria + c.nombre, v]); return; }
      filas.push([c.codigo, sangria + c.nombre, '']);
      rama(c.codigo, nivelBase, esNo);
      filas.push(['', sangria + 'Total ' + c.nombre, v]);
    });
  };
  const parte = (raiz, nombre, x) => {
    filas.push([raiz, nombre, '']);
    if (C.centavos(x.corriente)) { filas.push(['', `${nombre} CORRIENTE`, '']); rama(raiz, 2, false); filas.push(['', `Total del ${nombre.toLowerCase()} corriente`, Number(x.corriente)]); }
    if (C.centavos(x.no)) { filas.push(['', `${nombre} NO CORRIENTE`, '']); rama(raiz, 2, true); filas.push(['', `Total del ${nombre.toLowerCase()} no corriente`, Number(x.no)]); }
    filas.push(['', `TOTAL DEL ${nombre}`, Number(saldo(raiz))], ['', '', '']);
  };
  parte('1', 'ACTIVO', k.activo);
  parte('2', 'PASIVO', k.pasivo);
  const e = evolucionPN(mes);
  const fin = e.filas[e.filas.length - 1].v;
  const pn = e.filas[e.filas.length - 1].total;
  filas.push(['3', 'PATRIMONIO NETO', ''], ['', '    Saldos iniciales', Number(fin[0])], ['', '    Resultados no asignados', Number(fin[1])],
    ['', `    Resultado del ejercicio (${periodoTexto(mes)})`, Number(fin[2])], ['', 'TOTAL DEL PATRIMONIO NETO', Number(pn)],
    ['', 'TOTAL DEL PASIVO Y PATRIMONIO NETO', C.pesos(C.centavos(saldo('2')) + C.centavos(pn))]);
  const cuadra = C.centavos(saldo('1')) === C.centavos(saldo('2')) + C.centavos(pn);
  filas.push(['', '', ''], ['', cuadra ? 'Control: Activo = Pasivo + Patrimonio neto ✓' : 'Control: NO cuadra Activo con Pasivo + Patrimonio neto', '']);
  filas.push(['', `Corriente: lo que se cobra, se usa o vence hasta el ${ultimoDia(mes).slice(8)}/${mes.slice(5)}/${Number(mes.slice(0, 4)) + 1} (12 meses).${k.sinPlazo.length ? ` Sin cronograma, van enteros como corrientes: ${k.sinPlazo.join(', ')}.` : ''}`, '']);
  return filas;
}

/** Libro mayor del año: por cada cuenta imputable con saldo o movimientos, saldo al inicio, líneas y saldo corrido. */
function datosMayorAnio(anio, asientos) {
  const r = app.estado.resumen;
  const inicioClave = (Number(anio) - 1) + '-12~';
  const porCuenta = {};
  asientos.forEach((a) => a.lineas.forEach((l) => { (porCuenta[l.cuenta] = porCuenta[l.cuenta] || []).push({ a, l }); }));
  const filas = [['Código', 'Cuenta', 'N.º', 'Fecha', 'Concepto', 'Debe', 'Haber', 'Saldo']];
  ordenCodigo(cuentas().filter((c) => esHoja(c.codigo))).forEach((c) => {
    const ini = C.saldoHasta(r, c.codigo, inicioClave);
    const movs = porCuenta[c.codigo] || [];
    if (!movs.length && !C.centavos(ini)) return;
    let saldo = C.centavos(ini);
    filas.push([c.codigo, c.nombre, '', '', `Saldo al 1/1/${anio}`, '', '', C.pesos(saldo)]);
    movs.forEach(({ a, l }) => {
      saldo += C.centavos(C.saldoNatural(c.codigo, Number(l.debe) || 0, Number(l.haber) || 0));
      filas.push([c.codigo, c.nombre, nroAsiento(a), fechaLarga(a.fecha), a.concepto + (l.instrumento && instrumento(l.instrumento) ? ` (${instrumento(l.instrumento).nombre})` : ''), Number(l.debe) || '', Number(l.haber) || '', C.pesos(saldo)]);
    });
    filas.push(['', '', '', '', '', '', '', '']);
  });
  return filas;
}

/** Carpeta del ejercicio: un .xlsx con carátula y controles, plan de cuentas, estados, sumas y saldos, Diario y Mayor. */
async function descargarCarpetaEjercicio(anio = app.mes.slice(0, 4)) {
  if (!app.estado) return;
  const hasta = hastaCarpeta(anio);
  const desde = anio + '-01';
  const boton = $('#btn-carpeta');
  if (boton) boton.disabled = true;
  ocupado(1);
  try {
    const lineas = await lineasDeMeses(desde, hasta, (m, i) => { toast(`Armando la carpeta: ${nombreMes(m)} (${i})…`); }, true);
    const asientos = C.agrupar(lineas).sort(compararAsientos);
    const diario = [['N.º', 'Fecha', 'Concepto', 'Código', 'Cuenta', 'Debe', 'Haber', 'Tipo', 'Notas', 'Quién', 'Conciliado', 'N.º interno']];
    let td = 0;
    let th = 0;
    asientos.forEach((a) => a.lineas.slice().sort((x, y) => (C.centavos(y.debe) > 0) - (C.centavos(x.debe) > 0)).forEach((l) => {
      td += C.centavos(l.debe);
      th += C.centavos(l.haber);
      diario.push([nroAsiento(a), fechaLarga(a.fecha), a.concepto, l.cuenta, nombreMedio(l.cuenta, [l]), Number(l.debe) || '', Number(l.haber) || '', TIPOS_MOV[a.tipo] || a.tipo, a.notas || '', a.usuario || '', l.conciliado ? 'sí' : '', a.numero || '']);
    }));
    diario.push(['', '', 'Totales', '', '', C.pesos(td), C.pesos(th), '', '', '', '', '']);
    const cerrado = !!(app.estado.ejercicios || {})[anio];
    const cs = controlesEjercicio(anio);
    const caratula = [[`Carpeta del ejercicio ${anio}`, ''],
      ['Período', `1/1/${anio} al ${ultimoDia(hasta).split('-').reverse().join('/')}${hasta.endsWith('-12') ? '' : ' (ejercicio en curso)'}`],
      ['Estado del ejercicio', cerrado ? 'Cerrado (los estados se leen antes de la refundición y el cierre)' : 'Abierto'],
      ['Emitida', `${fechaLarga(hoyIso())} por ${config.nombre || ''}`.trim()],
      ['Asientos', asientos.length], ['', ''], ['Controles', '']]
      .concat(cs.map((c) => [iconoControl(c), c.texto]))
      .concat([['', ''], ['Contenido', ''], ['Plan de cuentas', 'Todas las cuentas, con su código y clase'],
        ['Situación patrimonial', 'Activo, Pasivo y Patrimonio neto al cierre del período'], ['Estado de resultados', 'Comparado con el mismo período del año anterior'],
        ['Evolución del PN', 'Saldos iniciales, resultados no asignados y resultado del ejercicio'], ['Sumas y saldos', 'Debe, Haber y saldos por cuenta'],
        ['Libro diario', 'Todos los asientos del período, con los del cierre del ejercicio'], ['Libro mayor', 'Cada cuenta con su saldo al inicio y saldo corrido']]);
    const blob = Xlsx.crearLibro([
      { nombre: 'Carátula', filas: caratula, opciones: { anchos: [24, 110] } },
      { nombre: 'Plan de cuentas', filas: datosPlanCuentas(), opciones: OPC_PLAN },
      { nombre: 'Situación patrimonial', filas: datosSituacion(hasta), opciones: OPC_SITUACION },
      { nombre: 'Estado de resultados', filas: datosEstadoResultados(hasta), opciones: OPC_ER },
      { nombre: 'Evolución del PN', filas: datosEvolucionPN(hasta), opciones: OPC_EEPN },
      { nombre: 'Sumas y saldos', filas: datosSumasSaldos(hasta), opciones: OPC_SUMAS },
      { nombre: 'Libro diario', filas: diario, opciones: { anchos: [8, 12, 32, 10, 28, 16, 16, 16, 24, 12, 10, 10], moneda: [5, 6] } },
      { nombre: 'Libro mayor', filas: datosMayorAnio(anio, asientos), opciones: { anchos: [10, 28, 8, 12, 36, 16, 16, 16], moneda: [5, 6, 7] } },
    ]);
    descargar(`carpeta-ejercicio-${anio}.xlsx`, blob);
    toast(`Carpeta del ejercicio ${anio} descargada (${asientos.length} asientos).`);
  } catch (err) {
    toast(err.message, true);
  } finally {
    ocupado(-1);
    if (boton) boton.disabled = false;
  }
}

document.addEventListener('click', (e) => {
  if (e.target.closest('#btn-carpeta')) descargarCarpetaEjercicio();
  if (e.target.closest('#btn-ej-carpeta')) descargarCarpetaEjercicio($('#ej-titulo').textContent.slice(-4));
});

// ───────────────────────── Instrumentos de pago (2.40.0, script v26) ─────────────────────────
// Criterio de la usuaria contadora: en el Activo quedan solo las cuentas donde está la plata; la tarjeta de débito y el
// débito automático son instrumentos de esa cuenta. Se eligen al cargar (debajo de la cuenta en "Medio de pago").

let instCuenta = '';

function renderInstrumentos() {
  const c = cuenta(instCuenta);
  if (!c) return;
  $('#inst-titulo').textContent = `Instrumentos de ${c.nombre}`;
  const lista = instrumentosDe(c.codigo, true);
  $('#inst-lista').innerHTML = lista.length ? lista.map((i) => `<div class="inst-fila${i.activa === 'no' ? ' inactiva' : ''}">
      <span><b>${esc(i.nombre)}</b> <span class="etiqueta">${esc(etiquetaTipoInst(i.tipo))}</span>${i.activa === 'no' ? ' <span class="etiqueta">de baja</span>' : ''}</span>
      <span class="acciones">
        <button type="button" class="icono" data-inst-editar="${esc(i.id)}" title="Cambiar el nombre" aria-label="Cambiar el nombre de ${esc(i.nombre)}">✎</button>
        <button type="button" class="icono" data-inst-baja="${esc(i.id)}" title="${i.activa === 'no' ? 'Volver a activar' : 'Dar de baja'}" aria-label="${i.activa === 'no' ? 'Volver a activar' : 'Dar de baja'} ${esc(i.nombre)}">${i.activa === 'no' ? '↺' : '⊘'}</button>
        <button type="button" class="icono" data-inst-borrar="${esc(i.id)}" title="Eliminar" aria-label="Eliminar ${esc(i.nombre)}">🗑</button>
      </span></div>`).join('')
    : '<p class="nota">Esta cuenta todavía no tiene instrumentos.</p>';
}

function abrirInstrumentos(cod) {
  if (!hayInstrumentos()) { toast('Para usar instrumentos de pago hace falta el script nuevo (versión 26).', true); return; }
  if ((cuenta(cod) || {}).uso === 'tarjeta' && (app.estado.version || 0) < 27) { toast('Para instrumentos en tarjetas de crédito hace falta el script nuevo (versión 27).', true); return; }
  instCuenta = cod;
  $('#inst-nombre').value = '';
  // 2.43.0: en una tarjeta de crédito lo habitual es el débito automático (servicios cargados a la tarjeta).
  const esTarjeta = (cuenta(cod) || {}).uso === 'tarjeta';
  opcionesTipoInst(esTarjeta ? 'automatico' : 'debito');
  $('#inst-nombre').placeholder = esTarjeta ? 'Ej.: Débito automático Visa' : 'Ej.: T. Déb. Visa';
  $('#inst-nota').textContent = esTarjeta
    ? 'Un débito automático cargado a la tarjeta no es una cuenta: el gasto va contra la tarjeta (entra en su resumen) y el movimiento recuerda que fue por débito automático.'
    : 'Una tarjeta de débito o un débito automático no son cuentas: mueven esta cuenta. Al cargar un movimiento elegís el instrumento debajo de la cuenta; el asiento va contra la cuenta y el movimiento recuerda con qué pagaste.';
  renderInstrumentos();
  $('#dlg-instrumentos').showModal();
  setTimeout(() => $('#inst-nombre').focus(), 50);
}

// 2.45.0 (script v29): los tipos de la app más los propios que ya usa la familia, en orden alfabético, y al final
// "＋ Agregar un tipo…" para crear otro (se guarda como texto en el instrumento).
function opcionesTipoInst(elegido) {
  const propios = [...new Set(instrumentos().map((i) => i.tipo).filter((t) => t && !TIPOS_INSTRUMENTO[t]))];
  if (elegido && !TIPOS_INSTRUMENTO[elegido] && propios.indexOf(elegido) < 0) propios.push(elegido);
  const ops = Object.keys(TIPOS_INSTRUMENTO).map((k) => [k, TIPOS_INSTRUMENTO[k]]).concat(propios.map((t) => [t, t]))
    .sort((a, b) => compararNombres(a[1], b[1]));
  const sel = $('#inst-tipo');
  sel.innerHTML = ops.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')
    + ((app.estado.version || 0) >= 29 ? '<option value="+nuevo">＋ Agregar un tipo…</option>' : '');
  sel.value = elegido;
  sel.dataset.antes = elegido;
}

document.addEventListener('change', async (e) => {
  if (e.target.id !== 'inst-tipo' || e.target.value !== '+nuevo') return;
  const sel = e.target;
  const t = await pedir({ titulo: 'Nuevo tipo de instrumento', texto: 'Por ejemplo "Billetera QR" o "Link de pago". Queda disponible para todos los instrumentos.', campo: 'text', etiqueta: 'Tipo', valor: '', boton: 'Agregar' });
  $('#dlg-instrumentos').open || $('#dlg-instrumentos').showModal();
  const nombre = (t || '').trim().slice(0, 30);
  if (!nombre) { sel.value = sel.dataset.antes || 'otro'; return; }
  const ya = Object.keys(TIPOS_INSTRUMENTO).find((k) => compararNombres(TIPOS_INSTRUMENTO[k], nombre) === 0);
  opcionesTipoInst(ya || nombre);
});

async function guardarInstrumento(datos, msg) {
  try {
    ocupado(1);
    await api('instrumentoGuardar', datos);
    await cargar();
    renderInstrumentos();
    if (msg) toast(msg);
    return true;
  } catch (e) { toast(e.message, true); return false; } finally { ocupado(-1); }
}

document.addEventListener('click', async (e) => {
  const abrir = e.target.closest('[data-instrumentos]');
  if (abrir) { cerrarMenuCuenta(); abrirInstrumentos(abrir.dataset.instrumentos); return; }
  if (e.target.closest('#btn-inst-agregar')) {
    const nombre = $('#inst-nombre').value.trim();
    if (!nombre) { toast('Poné un nombre (por ejemplo "T. Déb. Visa").', true); $('#inst-nombre').focus(); return; }
    if (await guardarInstrumento({ nombre, cuenta: instCuenta, tipo: $('#inst-tipo').value }, `Agregado "${nombre}" ✓`)) $('#inst-nombre').value = '';
    return;
  }
  const ed = e.target.closest('[data-inst-editar]');
  if (ed) {
    const i = instrumento(ed.dataset.instEditar);
    if (!i) return;
    const nombre = await pedir({ titulo: 'Cambiar el nombre', texto: '', campo: 'text', etiqueta: 'Nombre', valor: i.nombre, boton: 'Guardar' });
    if (nombre && nombre.trim() !== i.nombre) await guardarInstrumento({ id: i.id, nombre: nombre.trim(), cuenta: i.cuenta, tipo: i.tipo, activa: i.activa }, 'Nombre cambiado ✓');
    $('#dlg-instrumentos').open || $('#dlg-instrumentos').showModal();
    return;
  }
  const bj = e.target.closest('[data-inst-baja]');
  if (bj) {
    const i = instrumento(bj.dataset.instBaja);
    if (i) await guardarInstrumento({ id: i.id, nombre: i.nombre, cuenta: i.cuenta, tipo: i.tipo, activa: i.activa === 'no' ? 'si' : 'no' }, i.activa === 'no' ? 'Activado ✓' : 'Dado de baja: ya no aparece al cargar ✓');
    return;
  }
  const br = e.target.closest('[data-inst-borrar]');
  if (br) {
    const i = instrumento(br.dataset.instBorrar);
    if (!i) return;
    const ok = await pedir({ titulo: `Eliminar "${i.nombre}"`, texto: 'Si tiene movimientos queda dado de baja (los movimientos lo conservan); si no, se borra.', boton: 'Eliminar', destructivo: true });
    if (!$('#dlg-instrumentos').open) $('#dlg-instrumentos').showModal();
    if (!ok) return;
    try {
      ocupado(1);
      const j = await api('instrumentoBorrar', { id: i.id });
      await cargar();
      renderInstrumentos();
      toast(j.baja ? 'Tiene movimientos: quedó dado de baja ✓' : 'Eliminado ✓');
    } catch (err) { toast(err.message, true); } finally { ocupado(-1); }
  }
});

// ───────────────────────── Vaciar los movimientos (2.44.0, script v28) ─────────────────────────
// Pedido de la usuaria: con el plan mal armado convenía volver a cargar desde cero. Borra asientos,
// facturas y cierres (con respaldo automático en Drive antes) y conserva todo lo demás.

function actualizarBotonVaciar() {
  const b = $('#btn-vaciar');
  if (b) b.hidden = ((app.estado && app.estado.version) || 0) < 28;
}

async function vaciarMovimientos() {
  if (cola.length) { toast('Hay movimientos esperando conexión: esperá a que se envíen antes de vaciar.', true); return; }
  let r;
  try { ocupado(1); r = await api('movimientosVaciar', { soloContar: true }); } catch (e) { toast(e.message, true); return; } finally { ocupado(-1); }
  const c = r.cuenta || {};
  if (!c.lineas && !c.facturas && !c.cierres) { toast('No hay movimientos, facturas ni cierres para borrar.'); return; }
  const rango = c.desde ? ` (del ${fechaDMA(c.desde)} al ${fechaDMA(c.hasta)})` : '';
  const conf = await pedir({
    titulo: 'Vaciar los movimientos',
    texto: `Se borran ${c.asientos} asientos${rango}, incluidos los saldos iniciales, ${c.facturas} facturas a pagar y ${c.cierres} cierres de mes. `
      + 'Se conservan el plan de cuentas, los instrumentos, los atajos, el presupuesto, los cronogramas y las fechas de los resúmenes. '
      + 'Antes de borrar se hace una copia completa en Drive (carpeta "Hogareña respaldos"). Desde la app no se puede deshacer. '
      + 'Si querés tener la Planilla o el Libro diario a mano, cancelá y descargalos primero. Para seguir, escribí VACIAR.',
    campo: 'texto', etiqueta: 'Escribí VACIAR', boton: 'Vaciar', destructivo: true,
  });
  if (!conf) return;
  if (conf.toUpperCase() !== 'VACIAR') { toast('No se borró nada: hay que escribir VACIAR.', true); return; }
  const pin = await pedirPin('Vaciar los movimientos', 'Último paso: con el PIN de administración se hace el respaldo y se borra.');
  if (!pin) return;
  try {
    ocupado(1);
    const res = await api('movimientosVaciar', { pin, confirmar: 'VACIAR' });
    guardarLS(LS_CACHE, {});
    await cargar();
    render();
    toast(`Listo: movimientos vaciados. Respaldo previo en Drive: ${res.respaldo} ✓`);
  } catch (e) { toast(e.message, true); } finally { ocupado(-1); }
}
document.addEventListener('click', (e) => { if (e.target.closest('#btn-vaciar')) vaciarMovimientos(); });

// ───────────────────────── Avisos al cargar un movimiento (2.73.0) ─────────────────────────

/** Asientos del mes en pantalla más los de los otros meses que el dispositivo tiene guardados. */
function asientosAMano() {
  const cache = leerLS(LS_CACHE, {});
  const otros = Object.keys(cache).filter((m) => m !== app.estado.mes).map((m) => (cache[m] || {}).asientos || []);
  return C.agrupar([].concat(app.estado.asientos || [], ...otros));
}

/**
 * Lo que conviene mirar antes de guardar: [{ titulo, texto }]. No impide cargar: avisa y decide la persona.
 * `antes` es el asiento original si se está editando (solo se avisa lo que cambió) y `fondeo`, la transferencia previa de una cuota.
 */
function avisosAlCargar(datos, antes, fondeo) {
  if (!app.estado) return [];
  const out = [];
  const total = (x) => x.lineas.reduce((s, l) => s + C.centavos(l.debe), 0);
  const cuentasDe = (x) => x.lineas.map((l) => l.cuenta).sort().join('|');
  const cambio = !antes || antes.fecha !== datos.fecha || total(antes) !== total(datos) || cuentasDe(antes) !== cuentasDe(datos);

  if (cambio) {
    const anulados = app.estado.anulados || {};
    const fuera = new Set(Object.keys(anulados).concat(Object.values(anulados)));
    const rep = C.posiblesRepetidos(asientosAMano().filter((a) => !fuera.has(a.id) && !/^fa-/.test(a.id)), datos, config.nombre);
    if (rep.length) {
      out.push({ titulo: '¿Ya estaba cargado?', texto: `Ya hay ${rep.length === 1 ? 'un movimiento parecido' : rep.length + ' movimientos parecidos'}:\n`
        + rep.slice(0, 3).map((a) => `• ${fechaDMA(a.fecha)} · ${a.concepto} · ${plata(C.pesos(total(a)))}${a.usuario ? ` · lo cargó ${a.usuario}` : ''}`).join('\n')
        + '\nSi es el mismo, cancelá. Si son dos distintos, cargalo.' });
    }
    // Un gasto que ya está como factura: el gasto se registró al anotarla, y cargarlo otra vez lo cuenta doble.
    if (datos.tipo === 'gasto') {
      const facturas = (app.estado.vencimientos || []).filter((v) => datos.lineas.some((l) => l.cuenta === v.cuenta && C.centavos(l.debe))
        && [C.centavos(v.monto), C.centavos(miParte(v))].includes(total(datos))
        && (mesFactura(v) === datos.fecha.slice(0, 7) || (!v.pagado && estadoFactura(v) !== 'otro' && mesFactura(v) < datos.fecha.slice(0, 7))));
      if (facturas.length) {
        const v = facturas[0];
        out.push({ titulo: 'Ya está en Facturas a pagar', texto: `"${v.concepto}", que vence el ${fechaDMA(v.vencimiento)} por ${plata(Number(v.monto) || 0)}, ya está en Facturas a pagar (${ETIQUETA_ESTADO_FACTURA[estadoFactura(v)] || 'anotada'}). El gasto se registró al anotarla: si lo cargás de nuevo, cuenta dos veces.${v.pagado || estadoFactura(v) === 'otro' ? '' : ' Para pagarla, cancelá y tocá Pagar en Movimientos › A pagar.'}` });
      }
    }
  }

  if (datos.fecha > hoyIso() && (!antes || antes.fecha !== datos.fecha)) {
    out.push({ titulo: 'La fecha todavía no llegó', texto: `La fecha es ${fechaDMA(datos.fecha)} y todavía no llegó. Un movimiento se registra cuando pasa: cargado antes, el saldo de hoy no va a coincidir con el real.${datos.tipo === 'gasto' ? ' Si es algo que vence, anotalo en Movimientos › A pagar.' : ''}` });
  }

  // Un bien que sale por Transferencia a otro valor que el registrado: la diferencia quedaría en la cuenta del bien (2.74.0).
  const sale = datos.tipo === 'transferencia' && cambio && datos.lineas.find((l) => C.centavos(l.haber) && (cuenta(l.cuenta) || {}).uso === 'bien');
  if (sale && !antes) {
    const v = valorBien(sale.cuenta);
    if (v.origen > 0 && C.centavos(sale.haber) !== v.origen) {
      out.push({ titulo: '¿Vendieron el bien?', texto: `${nombreCuenta(sale.cuenta)} está registrado en ${plata(C.pesos(v.origen))} y sale por ${plata(sale.haber)}: la diferencia quedaría en la cuenta del bien y no llegaría al resultado. Para venderlo o entregarlo usá Ajustes › menú ⋯ del bien › Vender o dar de baja.` });
    }
  }

  // Cuentas de plata que este movimiento deja por debajo de cero. Las que ya estaban en negativo no se repiten acá: las muestra el Control.
  const cambios = {};
  const sumar = (lineas, signo) => lineas.forEach((l) => {
    const c = cuenta(l.cuenta);
    if (!c || c.uso !== 'medio') return;
    const v = c.moneda ? Number(l.montoOrig) || 0 : Math.max(Number(l.debe) || 0, Number(l.haber) || 0);
    cambios[c.codigo] = (cambios[c.codigo] || 0) + signo * (Number(l.debe) ? 1 : -1) * C.centavos(v);
  });
  sumar(datos.lineas, 1);
  if (fondeo) sumar(fondeo.lineas, 1);
  if (antes) sumar(antes.lineas, -1);
  Object.keys(cambios).forEach((cod) => {
    const c = cuenta(cod);
    const hoy = C.centavos(c.moneda ? Number(((app.estado.monedas || {})[cod] || {}).saldo) || 0 : C.saldoHasta(app.estado.resumen, cod, '9999-12'));
    if (cambios[cod] >= 0 || hoy < 0 || hoy + cambios[cod] >= 0) return;
    out.push({ titulo: 'La cuenta queda en negativo', texto: `${c.nombre} tiene ${enSuMoneda(C.pesos(hoy), c.moneda)} y quedaría en ${enSuMoneda(C.pesos(hoy + cambios[cod]), c.moneda)}. Puede ser otro medio de pago, faltar el saldo inicial o una entrada sin cargar. Si el banco te cubre la diferencia (descubierto), está bien.` });
  });
  return out;
}

// ───────────────────────── Vender, entregar o dar de baja un bien de uso (2.74.0) ─────────────────────────

const NOMBRE_BIEN_GANANCIA = 'Resultado por venta de bienes (ganancia)';
const NOMBRE_BIEN_PERDIDA = 'Resultado por venta o baja de bienes (pérdida)';

/** Valor registrado del bien al fin de `mes` (o el actual), en centavos: origen, amortización acumulada y residual. */
function valorBien(codigo, mes = '9999-12') {
  const r = (app.estado && app.estado.resumen) || {};
  const reg = cuentas().find((c) => c.regulariza === codigo);
  const origen = C.centavos(C.saldoHasta(r, codigo, mes));
  const acum = reg ? Math.max(0, -C.centavos(C.saldoHasta(r, reg.codigo, mes))) : 0;
  return { origen, acum, residual: origen - acum, reg: reg ? reg.codigo : '' };
}

/** La línea del bien, si el asiento es una venta o baja cargada desde acá. */
function bajaDeBien(a) {
  if (a.tipo !== 'ajuste' || a.origen !== 'sistema') return null;
  return a.lineas.find((l) => C.centavos(l.haber) && (cuenta(l.cuenta) || {}).uso === 'bien') || null;
}

/** Lee el diálogo: { lineas, error, dif… }. Las cuentas de resultado que todavía no existen van con su nombre. */
function leerBajaBien(codigo) {
  const que = $('#bien-que').value;
  const fecha = $('#bien-fecha').value;
  const destino = que === 'baja' ? '' : $('#bien-destino').value;
  const moneda = destino ? monedaDe(destino) : '';
  const orig = moneda ? leerMonto($('#bien-orig').value) : 0;
  const cotiz = moneda ? leerMonto($('#bien-cotiz').value) : 0;
  const recibido = que === 'baja' ? 0 : moneda ? (orig > 0 && cotiz > 0 ? C.aPesos(orig, cotiz) : 0) : leerMonto($('#bien-monto').value);
  const v = valorBien(codigo, fecha ? fecha.slice(0, 7) : undefined);
  const r = { que, fecha, destino, moneda, orig, cotiz, recibido, v, error: '' };
  if (!fecha) r.error = 'Falta la fecha';
  else if (fecha > hoyIso()) r.error = 'La fecha todavía no llegó: cargalo el día que pase.';
  else if (mesCerrado(fecha.slice(0, 7))) r.error = `${nombreMes(fecha.slice(0, 7))} está cerrado: usá una fecha de un mes abierto.`;
  else if (v.origen <= 0) r.error = 'A esa fecha el bien no tiene valor registrado: revisá la compra o el saldo inicial.';
  else if (que !== 'baja' && !destino) r.error = que === 'entrega' ? 'Elegí el bien que recibieron' : 'Elegí dónde entró la plata';
  else if (que !== 'baja' && !(recibido > 0)) r.error = moneda ? 'Falta el monto o la cotización' : que === 'entrega' ? 'Falta el valor que te reconocieron' : 'Falta el precio de venta';
  const cta = (raiz, nombre) => (hijos(raiz).find((x) => x.nombre === nombre && activaSola(x)) || {}).codigo || '';
  r.ganancia = cta('4', NOMBRE_BIEN_GANANCIA);
  r.perdida = cta('5', NOMBRE_BIEN_PERDIDA);
  r.dif = C.centavos(recibido) - v.residual;
  r.armar = (ganancia, perdida) => C.lineasBajaBien({ bien: codigo, origen: C.pesos(v.origen), reg: v.reg, acumulada: C.pesos(v.acum), destino, recibido, ganancia, perdida });
  return r;
}

function pintarBajaBien() {
  const codigo = $('#dlg-bien').dataset.cuenta;
  const r = leerBajaBien(codigo);
  $('#bien-campo-destino').hidden = r.que === 'baja';
  $('#bien-campos-moneda').hidden = !r.moneda;
  $('#bien-campo-monto').hidden = r.que === 'baja' || !!r.moneda;
  if (r.moneda) $('#bien-lbl-orig').textContent = `Monto en ${SIMBOLO[r.moneda] || r.moneda}`;
  const res = $('#bien-resultado');
  $('#bien-vista').hidden = !!r.error;
  $('#bien-ok').disabled = !!r.error;
  if (r.error) { res.className = 'nota'; res.textContent = r.error; return; }
  const G = '+ganancia';
  const P = '+perdida';
  const nombre = (cod) => (cod === G ? '4 ' + NOMBRE_BIEN_GANANCIA : cod === P ? '5 ' + NOMBRE_BIEN_PERDIDA : `${cod} ${nombreCuenta(cod)}`);
  $('#bien-lineas').innerHTML = r.armar(G, P).map((l) => `<tr data-fijo><td>${C.centavos(l.haber) ? 'a ' : ''}${esc(nombre(l.cuenta))}</td><td class="num">${C.centavos(l.debe) ? plata(l.debe).slice(2) : ''}</td><td class="num">${C.centavos(l.haber) ? plata(l.haber).slice(2) : ''}</td></tr>`).join('');
  res.className = r.dif > 0 ? 'm-ingreso' : r.dif < 0 ? 'negativo' : '';
  res.textContent = r.dif > 0 ? `Ganancia de ${plata(C.pesos(r.dif))}: ${r.que === 'entrega' ? 'te lo reconocieron' : 'se vendió'} por más de lo registrado.`
    : r.dif < 0 ? `Pérdida de ${plata(C.pesos(-r.dif))}${r.que === 'baja' ? ': el valor que tenía registrado.' : `: ${r.que === 'entrega' ? 'te lo reconocieron' : 'se vendió'} por menos de lo registrado.`}`
      : 'Sin ganancia ni pérdida: es el mismo valor que tenía registrado.';
}

/** Al cambiar qué pasó: la lista de destino y los textos. */
function cambiarQueBien() {
  const codigo = $('#dlg-bien').dataset.cuenta;
  const que = $('#bien-que').value;
  const lista = que === 'entrega' ? bienes().filter((b) => b.codigo !== codigo) : medios().concat(creditos());
  $('#bien-destino').innerHTML = opcionesAgrupadas(lista, '', 'Elegí…');
  $('#bien-lbl-destino').textContent = que === 'entrega' ? '¿Qué bien recibieron?' : '¿Dónde entró la plata? (o el crédito, si te la deben)';
  $('#bien-lbl-monto').textContent = que === 'entrega' ? 'Valor que te reconocieron' : 'Precio de venta';
  pintarBajaBien();
}

async function abrirBajaBien(codigo) {
  const b = cuenta(codigo);
  if (!b) return;
  const v = valorBien(codigo);
  if (v.origen <= 0) { toast(`${b.nombre} no tiene valor registrado: cargá primero su compra o su saldo inicial.`, true); return; }
  const dlg = $('#dlg-bien');
  dlg.dataset.cuenta = codigo;
  $('#bien-titulo').textContent = `Vender o dar de baja: ${b.nombre}`;
  $('#bien-valor').textContent = `Valor registrado: ${plata(C.pesos(v.residual))}${v.acum ? ` (origen ${plata(C.pesos(v.origen))} menos ${plata(C.pesos(v.acum))} amortizados)` : ''}. Solo la diferencia con lo que recibieron es ganancia o pérdida.${Number(b.vida) > 0 ? ' Si lo amortizás, cargá antes la amortización hasta el mes anterior.' : ''}`;
  $('#bien-que').value = 'venta';
  $('#bien-fecha').value = hoyIso().slice(0, 7) === app.mes ? hoyIso() : ultimoDia(app.mes) < hoyIso() ? ultimoDia(app.mes) : hoyIso();
  ['#bien-monto', '#bien-orig', '#bien-cotiz'].forEach((s) => { $(s).value = ''; });
  cambiarQueBien();
  dlg.returnValue = '';
  dlg.showModal();
  const ok = await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true }));
  if (!ok) return;
  const r = leerBajaBien(codigo);
  if (r.error) { toast(r.error, true); return; }
  try {
    const crear = async (raiz, nombre) => (await api('cuentaGuardar', { padre: raiz, nombre })).codigo;
    const ganancia = r.dif > 0 ? r.ganancia || await crear('4', NOMBRE_BIEN_GANANCIA) : '';
    const perdida = r.dif < 0 ? r.perdida || await crear('5', NOMBRE_BIEN_PERDIDA) : '';
    let lineas = r.armar(ganancia, perdida);
    if (r.moneda) lineas = C.anotarMoneda(lineas, monedaDe, r.orig, r.cotiz);
    const id = nuevoId();
    const concepto = (r.que === 'venta' ? 'Venta de ' : r.que === 'entrega' ? 'Entrega en parte de pago de ' : 'Baja de ') + b.nombre;
    await api('asientoGuardar', { id, fecha: r.fecha, concepto: concepto.slice(0, 100), tipo: 'ajuste', cuotas: '', notas: `Valor registrado ${plata(C.pesos(r.v.residual))}${r.dif ? `, ${r.dif > 0 ? 'ganancia' : 'pérdida'} ${plata(C.pesos(Math.abs(r.dif)))}` : ''}`, origen: 'sistema', vencimiento: '', lineas });
    await cargar();
    ofrecerDeshacer(`${concepto} ✓`, () => api('asientoBorrar', { id }).then(render));
  } catch (e) { toast(e.message, true); }
}

document.addEventListener('DOMContentLoaded', () => {
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-vender-bien]');
    if (b) { cerrarMenuCuenta(); abrirBajaBien(b.dataset.venderBien); }
  });
  $('#bien-que').addEventListener('change', cambiarQueBien);
  $('#bien-destino').addEventListener('change', () => {
    const m = monedaDe($('#bien-destino').value);
    const q = m && cotizacionHoy(m, 'compra');
    if (q) $('#bien-cotiz').value = formato.format(q.valor);
    pintarBajaBien();
  });
  ['#bien-fecha', '#bien-monto', '#bien-orig', '#bien-cotiz'].forEach((s) => ['input', 'change'].forEach((ev) => $(s).addEventListener(ev, pintarBajaBien)));
  $('#form-bien').addEventListener('focusout', () => setTimeout(pintarBajaBien, 0)); // por las cuentas con "=" en el monto
});

// ───────────────────────── Historial de cambios (2.75.0, script v34) ─────────────────────────

const HIST_PAGINA = 200;

/** El detalle que anotó el script, legible: cuentas por su nombre, Debe y Haber, importes y fechas en formato argentino. */
function detalleHistorial(texto) {
  return String(texto || '')
    .replace(/(\d(?:\.\d+)+) ([DH]) (\d+(?:\.\d+)?)/g, (_, cod, lado, monto) => `${cuenta(cod) ? nombreCuenta(cod) : 'cuenta ' + cod} ${plata(Number(monto))} al ${lado === 'D' ? 'Debe' : 'Haber'}`)
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, a, m, d) => `${d}/${m}/${a.slice(2)}`)
    .replace(/\b(20\d{2})-(0[1-9]|1[0-2])\b/g, (m) => nombreMes(m))
    .replace(/^(N\.º \d+) antes: /, '$1, antes estaba así: ');
}

function pintarHistorial() {
  const h = app.historial;
  if (!h) return;
  const q = sinAcentos($('#hist-buscar').value.trim());
  const que = $('#hist-que').value;
  const quien = $('#hist-quien').value;
  const lista = h.items.filter((x) => (!que || x.accion === que) && (!quien || x.usuario === quien)
    && (!q || sinAcentos(`${x.texto} ${x.detalle} ${x.accion}`).includes(q)));
  $('#hist-lista').innerHTML = lista.map((x) => `<tr><td>${esc(x.cuando)}</td><td>${esc(mayuscula(x.accion))}</td><td>${esc(x.usuario)}</td><td>${esc(x.texto)}</td></tr>`).join('')
    || `<tr data-fijo><td colspan="4" class="vacio">${h.items.length ? 'Nada coincide con lo que buscás.' : 'Todavía no hay cambios anotados.'}</td></tr>`;
  const faltan = h.total - h.items.length;
  $('#btn-hist-mas').hidden = faltan <= 0;
  $('#hist-nota').textContent = h.items.length ? `${lista.length === h.items.length ? '' : `${lista.length} de `}${h.items.length} ${h.items.length === 1 ? 'cambio' : 'cambios'}${faltan > 0 ? `. Hay ${faltan} más viejos: la búsqueda mira solo los que ya se trajeron.` : '.'}` : '';
}

const mayuscula = (t) => t.charAt(0).toUpperCase() + t.slice(1);

async function traerHistorial() {
  const h = app.historial;
  const b = $('#btn-hist-mas');
  b.disabled = true;
  try {
    const r = await api('historial', { saltar: h.items.length, limite: HIST_PAGINA });
    h.total = r.total;
    h.items.push(...r.items.map((x) => Object.assign(x, { cuando: fechaDMA(x.fecha.slice(0, 10)) + x.fecha.slice(10), texto: detalleHistorial(x.detalle) })));
    const opciones = (sel, campo, todos) => {
      const antes = $(sel).value;
      $(sel).innerHTML = `<option value="">${todos}</option>` + [...new Set(h.items.map((x) => x[campo]).filter(Boolean))].sort(compararNombres).map((v) => `<option value="${esc(v)}">${esc(campo === 'accion' ? mayuscula(v) : v)}</option>`).join('');
      $(sel).value = antes;
    };
    opciones('#hist-que', 'accion', 'Todos los cambios');
    opciones('#hist-quien', 'usuario', 'Todas las personas');
    pintarHistorial();
  } catch (e) { toast(e.message, true); $('#hist-nota').textContent = 'No se pudo traer el historial: ' + e.message; } finally { b.disabled = false; }
}

function abrirHistorial() {
  if (!app.estado || (app.estado.version || 0) < 34) { toast('Para ver el historial en la app hay que pegar el script nuevo de la planilla (versión 34). Mientras tanto está en la hoja Historial.', true); return; }
  app.historial = { items: [], total: 0 };
  ['#hist-buscar', '#hist-que', '#hist-quien'].forEach((s) => { $(s).value = ''; });
  $('#hist-lista').innerHTML = '<tr data-fijo><td colspan="4" class="vacio">Trayendo el historial…</td></tr>';
  $('#hist-nota').textContent = '';
  $('#btn-hist-mas').hidden = true;
  $('#dlg-historial').showModal();
  traerHistorial();
}

document.addEventListener('DOMContentLoaded', () => {
  $('#btn-historial').addEventListener('click', abrirHistorial);
  $('#btn-hist-mas').addEventListener('click', traerHistorial);
  let espera;
  $('#hist-buscar').addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(pintarHistorial, 200); });
  $('#hist-buscar').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); }); // Enter no cierra el cartel
  ['#hist-que', '#hist-quien'].forEach((s) => $(s).addEventListener('change', pintarHistorial));
});

// ───────────────────────── Pasar categorías a otro rubro (2.78.0) ─────────────────────────
// Pedido de la usuaria contadora: ordenar el plan (todos los impuestos y servicios en un rubro) sin crear cada categoría de nuevo ni eliminar
// la vieja. Usa `cuentaAgrupar` con `padre` (script v25), una vez por categoría: cambia el código en todas las hojas y lo anota en el Historial.

const esCategoria = (c) => ['4', '5'].includes(c.codigo.charAt(0)) && c.codigo.split('.').length === 3 && esHoja(c.codigo);
const puedeCambiarRubro = (c) => (app.estado.version || 0) >= 25 && esCategoria(c);
/** Un rubro sirve de destino si agrupa categorías o si todavía no se usó (uno con movimientos propios no puede pasar a ser rubro). */
const esRubroDestino = (c) => ['4', '5'].includes(c.padre) && !c.uso && activaSola(c) && !BASE.includes(c.codigo) && (!esHoja(c.codigo) || !usosDe(c.codigo));
const puedeTraerCategorias = (c) => (app.estado.version || 0) >= 25 && esRubroDestino(c) && cuentas().some((x) => esCategoria(x) && x.codigo.charAt(0) === c.codigo.charAt(0) && x.padre !== c.codigo);
/** Meses cerrados en los que la cuenta tiene movimientos: ahí no se puede mover (los libros cerrados no se tocan). */
const mesesCerradosDe = (cod) => Object.keys((app.estado.resumen || {})[cod] || {}).filter((m) => !m.includes('~') && mesCerrado(m)).sort();

function pintarListaRubro() {
  const r = app.rubro;
  const destino = $('#rub-destino').value;
  $('#rub-campo-nombre').hidden = destino !== '+';
  const q = sinAcentos($('#rub-buscar').value.trim());
  const cats = cuentas().filter((c) => esCategoria(c) && c.codigo.charAt(0) === r.raiz && c.padre !== destino && activaSola(c));
  [...r.sel].forEach((x) => { if (!cats.some((c) => c.codigo === x)) r.sel.delete(x); });
  const visibles = cats.filter((c) => !q || r.sel.has(c.codigo) || sinAcentos(`${c.nombre} ${nombreCuenta(c.padre)}`).includes(q));
  const grupos = porNombreAZ(hijos(r.raiz)).map((g) => [g, porNombreAZ(visibles.filter((c) => c.padre === g.codigo))]).filter(([, cs]) => cs.length);
  $('#rub-lista').innerHTML = grupos.map(([g, cs]) => `<div class="rub-grupo">${esc(g.nombre)}</div>` + cs.map((c) => {
    const cerrados = mesesCerradosDe(c.codigo);
    return `<label class="check"><input type="checkbox" data-rub="${c.codigo}"${r.sel.has(c.codigo) ? ' checked' : ''}${cerrados.length ? ' disabled' : ''}><span>${esc(c.nombre)} <small class="nota">${c.codigo}${cerrados.length ? ` · tiene movimientos en un mes cerrado (${cerrados.map((m) => nombreMes(m, true)).join(', ')})` : ''}</small></span></label>`;
  }).join('')).join('') || '<p class="nota">No hay categorías para mostrar.</p>';
  notaRubro();
}

function notaRubro() {
  const n = app.rubro.sel.size;
  const falta = !$('#rub-destino').value ? 'Elegí el rubro de destino.' : $('#rub-destino').value === '+' && !$('#rub-nombre').value.trim() ? 'Falta el nombre del rubro nuevo.' : !n ? 'Marcá las categorías que querés pasar.' : '';
  $('#rub-nota').textContent = falta;
  $('#rub-ok').disabled = !!falta;
  $('#rub-ok').textContent = n ? `Pasar ${n} ${n === 1 ? 'categoría' : 'categorías'}` : 'Pasar';
}

/** Los códigos que este dispositivo recuerda (lo aprendido al importar, los tickets, el último medio) pasan al nuevo. */
function cambiarCodigosLocales(mapa) {
  [LS_IMPORTAR, LS_CUITS].forEach((k) => {
    const cambiar = (x) => (typeof x === 'string' ? mapa[x] || x : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([c, v]) => [c, cambiar(v)])) : x);
    guardarLS(k, cambiar(leerLS(k, {})));
  });
}

async function abrirPasarRubro({ categoria = '', destino = '' }) {
  if (cola.length) { toast('Hay movimientos esperando para enviarse: conectate primero, así no quedan con el código viejo.', true); return; }
  const raiz = (categoria || destino).charAt(0);
  const actual = categoria ? cuenta(categoria).padre : '';
  app.rubro = { raiz, sel: new Set(categoria && !mesesCerradosDe(categoria).length ? [categoria] : []) };
  const rubros = porNombreAZ(cuentas().filter((c) => c.padre === raiz && esRubroDestino(c) && c.codigo !== actual));
  $('#rub-destino').innerHTML = '<option value="">Elegí…</option>' + rubros.map((c) => `<option value="${c.codigo}"${c.codigo === destino ? ' selected' : ''}>${esc(c.nombre)}</option>`).join('') + '<option value="+">＋ Rubro nuevo…</option>';
  $('#rub-nombre').value = '';
  $('#rub-buscar').value = '';
  pintarListaRubro();
  const dlg = $('#dlg-rubro');
  dlg.returnValue = '';
  dlg.showModal();
  const ok = await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true }));
  if (!ok || !app.rubro.sel.size) return;
  const lista = [...app.rubro.sel].map(cuenta).filter(Boolean);
  let padre = $('#rub-destino').value;
  const nombre = $('#rub-nombre').value.trim();
  if (padre === '+') {
    const ya = hijos(raiz).find((c) => sinAcentos(c.nombre) === sinAcentos(nombre));
    if (ya) { toast(`Ya existe el rubro "${ya.nombre}": elegilo de la lista.`, true); return; }
  }
  const pin = await pedirPin('Pasar de rubro', `${lista.length === 1 ? 'Pasa' : 'Pasan'} a "${padre === '+' ? nombre : nombreCuenta(padre)}": ${lista.map((c) => c.nombre).join(', ')}. Se mudan con todo lo cargado, sin cambiar importes ni fechas, y queda anotado en el Historial.`);
  if (!pin) return;
  const mapa = {};
  const fallas = [];
  try {
    if (padre === '+') padre = (await api('cuentaGuardar', { padre: raiz, nombre })).codigo;
    for (const c of lista) {
      if (lista.length > 1) toast(`Pasando ${c.nombre}…`);
      try { mapa[c.codigo] = (await api('cuentaAgrupar', { codigo: c.codigo, padre, pin })).codigo; } catch (e) { fallas.push(`${c.nombre}: ${e.message}`); if (/pin/i.test(e.message)) break; }
    }
  } catch (e) { fallas.push(e.message); }
  const n = Object.keys(mapa).length;
  if (n) {
    cambiarCodigosLocales(mapa);
    guardarLS(LS_CACHE, {}); // los meses guardados tienen los códigos viejos
    app.filtros = { buscar: '', tipo: '', rubro: '', categoria: '', medio: '', quien: '' };
    if (!gruposAbiertos.includes(padre)) gruposAbiertos.push(padre);
  }
  await cargar();
  if (fallas.length) await pedir({ titulo: n ? 'Algunas no se pasaron' : 'No se pudo pasar', texto: `${n ? `${n} ${n === 1 ? 'categoría pasó' : 'categorías pasaron'} bien.\n\n` : ''}${fallas.join('\n')}`, boton: 'Entendido', lineas: true });
  else toast(`${n === 1 ? 'La categoría ya está' : `Las ${n} categorías ya están`} en ${nombreCuenta(padre)} ✓`);
}

document.addEventListener('DOMContentLoaded', () => {
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pasar-rubro], [data-traer-rubro]');
    if (!b) return;
    cerrarMenuCuenta();
    abrirPasarRubro({ categoria: b.dataset.pasarRubro, destino: b.dataset.traerRubro });
  });
  $('#rub-destino').addEventListener('change', pintarListaRubro);
  $('#rub-buscar').addEventListener('input', pintarListaRubro);
  $('#rub-buscar').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  $('#rub-nombre').addEventListener('input', notaRubro);
  $('#rub-lista').addEventListener('change', (e) => {
    const c = e.target.closest('[data-rub]');
    if (!c) return;
    if (c.checked) app.rubro.sel.add(c.dataset.rub); else app.rubro.sel.delete(c.dataset.rub);
    notaRubro();
  });
});
