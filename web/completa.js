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
  return (t === 'activo' || t === 'pasivo') && esHoja(c.codigo) && !c.regulariza && activaSola(c);
}

/**
 * Asiento de apertura parcial para una cuenta: activo → cuenta (D) / 3.1 Saldos iniciales (H); pasivo, al revés.
 * Con un saldo al revés del normal (un descubierto, un crédito a favor) se carga con signo menos.
 */
async function abrirSaldoInicial(codigo) {
  const c = cuenta(codigo);
  if (!c) return;
  const pasivo = C.tipoDe(codigo) === 'pasivo';
  const dlg = $('#dlg-saldo-ini');
  $('#si-titulo').textContent = 'Saldo inicial de ' + c.nombre;
  $('#si-nota').textContent = `Para una cuenta que ya tenía ${pasivo ? 'deuda' : 'saldo'} el día que empezaste a registrarla. Se carga un asiento de apertura: ${pasivo ? '3.1 Saldos iniciales (D) / ' + c.nombre + ' (H)' : c.nombre + ' (D) / 3.1 Saldos iniciales (H)'}. Si el saldo era al revés (un descubierto, un saldo a favor), ponelo con signo menos.`;
  $('#si-lbl-monto').textContent = pasivo ? 'Lo que se debía, en pesos' : 'Saldo en pesos';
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

function descargarSumasSaldos() {
  const filas = filasSumasSaldos(app.mes);
  const t = totalesSumas(filas);
  const datos = [['Código', 'Cuenta', 'Debe', 'Haber', 'Saldo deudor', 'Saldo acreedor']]
    .concat(filas.map((f) => [f.c.codigo, f.c.nombre, Number(f.debe) || '', Number(f.haber) || '', Number(f.deudor) || '', Number(f.acreedor) || '']))
    .concat([['', 'Totales', t.debe, t.haber, t.deudor, t.acreedor]]);
  descargar(`sumas-y-saldos-${app.mes}.xlsx`, Xlsx.crear('Sumas y saldos', datos, { anchos: [10, 36, 16, 16, 16, 16], moneda: [2, 3, 4, 5] }));
}

// ───────────────────────── Eventos ─────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  $('#btn-amortizar').addEventListener('click', amortizarBienes);
  $('#btn-sumas-descargar').addEventListener('click', descargarSumasSaldos);
  document.addEventListener('click', (e) => {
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
