#!/usr/bin/env node
// Pruebas de las reglas contables (web/contable.js). Correr: node dev/probar-contable.js
'use strict';
const assert = require('assert');
const C = require('../web/contable.js');

let n = 0;
const prueba = (nombre, fn) => { fn(); n++; console.log('✓', nombre); };

// Resumen como lo arma el script: { cuenta: { mes: [debe, haber] } }
function resumenDe(asientos) {
  const r = {};
  asientos.forEach(({ fecha, lineas }) => lineas.forEach((l) => {
    const m = fecha.slice(0, 7);
    const x = ((r[l.cuenta] = r[l.cuenta] || {})[m] = (r[l.cuenta] || {})[m] || [0, 0]);
    x[0] = C.pesos(C.centavos(x[0]) + C.centavos(l.debe));
    x[1] = C.pesos(C.centavos(x[1]) + C.centavos(l.haber));
  }));
  return r;
}

prueba('gasto: categoría al Debe, medio al Haber', () => {
  const ls = C.armarLineas({ tipo: 'gasto', monto: 48199, categoria: '5.1.1', medio: '2.1' });
  assert.deepStrictEqual(ls, [{ cuenta: '5.1.1', debe: 48199, haber: 0 }, { cuenta: '2.1', debe: 0, haber: 48199 }]);
  assert(C.balanceado(ls));
});

prueba('ingreso: cuenta que recibe al Debe, ingreso al Haber', () => {
  const ls = C.armarLineas({ tipo: 'ingreso', monto: 1520000, categoria: '4.1.1', medio: '1.1' });
  assert.strictEqual(ls[0].cuenta, '1.1'); assert.strictEqual(ls[1].haber, 1520000);
});

prueba('pago de tarjeta con impuestos: tres líneas que balancean', () => {
  const ls = C.armarLineas({ tipo: 'pago_tarjeta', monto: 350000, impuestos: 4210, cuentaImpuestos: '5.6.1', destino: '2.1', medio: '1.1' });
  assert.strictEqual(ls.length, 3); assert(C.balanceado(ls)); assert.strictEqual(ls[2].haber, 354210);
  const m = C.leerLineas('pago_tarjeta', ls);
  assert.strictEqual(m.monto, 350000); assert.strictEqual(m.impuestos, 4210); assert.strictEqual(m.destino, '2.1');
});

prueba('préstamos en los cuatro sentidos', () => {
  const esP = (c) => c === '1.5' || c === '2.5';
  for (const [sentido, prestamo] of [['dado', '1.5'], ['cobro', '1.5'], ['recibido', '2.5'], ['devolucion', '2.5']]) {
    const ls = C.armarLineas({ tipo: 'prestamo', monto: 100000, medio: '1.4', prestamo, sentido });
    assert(C.balanceado(ls), sentido);
    const m = C.leerLineas('prestamo', ls, esP);
    assert.strictEqual(m.sentido, sentido); assert.strictEqual(m.prestamo, prestamo); assert.strictEqual(m.medio, '1.4');
  }
});

prueba('cuota de préstamo con intereses: capital baja la deuda, intereses a gasto', () => {
  const esP = (c) => c === '2.5';
  const ls = C.armarLineas({ tipo: 'prestamo', monto: 400000, impuestos: 120000.55, cuentaImpuestos: '5.6.1', medio: '1.1.2', prestamo: '2.5', sentido: 'devolucion' });
  assert(C.balanceado(ls));
  assert.deepStrictEqual(ls.map((l) => [l.cuenta, l.debe, l.haber]), [['2.5', 400000, 0], ['5.6.1', 120000.55, 0], ['1.1.2', 0, 520000.55]]);
  const m = C.leerLineas('prestamo', ls, esP);
  assert.strictEqual(m.sentido, 'devolucion'); assert.strictEqual(m.monto, 400000); assert.strictEqual(m.impuestos, 120000.55);
  assert.strictEqual(m.cuentaImpuestos, '5.6.1'); assert.strictEqual(m.prestamo, '2.5'); assert.strictEqual(m.medio, '1.1.2');
});

prueba('cronograma de préstamo: capital e intereses a partir del total de cada cuota', () => {
  // 1.000.000 en 12 cuotas fijas de 100.000: la tasa sale sola y el capital suma exacto lo prestado.
  const t = C.amortizacion(1000000, Array(12).fill(100000));
  assert.strictEqual(t.length, 12);
  assert.strictEqual(C.pesos(t.reduce((s, q) => s + C.centavos(q.capital), 0)), 1000000);
  assert.strictEqual(C.pesos(t.reduce((s, q) => s + C.centavos(q.interes), 0)), 200000);
  assert(t[0].interes > t[11].interes, 'el interés baja con el tiempo');
  assert.strictEqual(t[11].saldo, 0);
  t.forEach((q) => assert.strictEqual(C.pesos(C.centavos(q.capital) + C.centavos(q.interes)), 100000));
  // Cuotas distintas (como da el banco) también cierran.
  const u = C.amortizacion(500000, [60000, 59000, 58000, 57000, 56000, 55000, 54000, 53000, 52000, 51000]);
  assert.strictEqual(C.pesos(u.reduce((s, q) => s + C.centavos(q.capital), 0)), 500000);
  // Sin intereses (las cuotas suman lo prestado): todo es capital.
  const z = C.amortizacion(300, [100, 100, 100]);
  assert.deepStrictEqual(z.map((q) => q.interes), [0, 0, 0]);
  // Próxima cuota según el capital ya devuelto.
  assert.strictEqual(C.proximaCuota(t, 0).cuota, 1);
  assert.strictEqual(C.proximaCuota(t, C.pesos(C.centavos(t[0].capital) + C.centavos(t[1].capital))).cuota, 3);
  assert.strictEqual(C.proximaCuota(t, 1000000), null);
});

prueba('centavos sin errores de redondeo', () => {
  const ls = C.armarLineas({ tipo: 'gasto', monto: 0.1 + 0.2, categoria: '5.1.1', medio: '1.4' });
  assert.strictEqual(ls[0].debe, 0.3); assert(C.balanceado(ls));
  assert(!C.balanceado([{ cuenta: 'a', debe: 10, haber: 0 }, { cuenta: 'b', debe: 0, haber: 10.01 }]));
});

prueba('apertura: activos al Debe, pasivos al Haber, diferencia contra 3.1', () => {
  const ls = C.lineasApertura([{ cuenta: '1.1', monto: 1000 }, { cuenta: '1.4', monto: 200 }, { cuenta: '2.1', monto: 300 }]);
  assert(C.balanceado(ls));
  assert.deepStrictEqual(ls[ls.length - 1], { cuenta: '3.1', debe: 0, haber: 900 });
});

prueba('arqueo: faltante contra 5.9 y sobrante contra 4.9', () => {
  const f = C.lineasArqueo('1.2', 812000, 808500);
  assert.deepStrictEqual(f, [{ cuenta: '5.9', debe: 3500, haber: 0 }, { cuenta: '1.2', debe: 0, haber: 3500 }]);
  const s = C.lineasArqueo('1.4', 120000, 121200);
  assert.deepStrictEqual(s, [{ cuenta: '1.4', debe: 1200, haber: 0 }, { cuenta: '4.9', debe: 0, haber: 1200 }]);
  assert.deepStrictEqual(C.lineasArqueo('1.1', 5, 5), []);
});

// Un escenario completo de dos meses.
const asientos = [
  { fecha: '2026-11-01', lineas: C.lineasApertura([{ cuenta: '1.1', monto: 500000 }, { cuenta: '1.4', monto: 50000 }, { cuenta: '2.1', monto: 120000 }]) },
  { fecha: '2026-11-01', lineas: C.armarLineas({ tipo: 'ingreso', monto: 1500000, categoria: '4.1.1', medio: '1.1' }) },
  { fecha: '2026-11-10', lineas: C.armarLineas({ tipo: 'gasto', monto: 80000, categoria: '5.1.2', medio: '2.1' }) },
  { fecha: '2026-11-15', lineas: C.armarLineas({ tipo: 'gasto', monto: 30000, categoria: '5.2.1', medio: '1.1' }) },
  { fecha: '2026-12-01', lineas: C.armarLineas({ tipo: 'ingreso', monto: 1520000, categoria: '4.1.1', medio: '1.1' }) },
  { fecha: '2026-12-04', lineas: C.armarLineas({ tipo: 'pago_tarjeta', monto: 200000, impuestos: 4210, cuentaImpuestos: '5.6.1', destino: '2.1', medio: '1.1' }) },
  { fecha: '2026-12-06', lineas: C.armarLineas({ tipo: 'gasto', monto: 48199, categoria: '5.1.1', medio: '2.1' }) },
  { fecha: '2026-12-07', lineas: C.armarLineas({ tipo: 'transferencia', monto: 10000, destino: '1.4', medio: '1.1' }) },
  { fecha: '2026-12-08', lineas: C.lineasArqueo('1.4', 60000, 59000) },
];
const resumen = resumenDe(asientos);
const cuentas = [
  { codigo: '4', padre: '' }, { codigo: '4.1', padre: '4', nombre: 'Ingresos Ana' }, { codigo: '4.1.1', padre: '4.1', nombre: 'Sueldo' },
  { codigo: '5', padre: '' }, { codigo: '5.1', padre: '5', nombre: 'Gtos Hogar' }, { codigo: '5.2', padre: '5', nombre: 'Imp-Serv' },
  { codigo: '5.6', padre: '5', nombre: 'Intereses' }, { codigo: '5.9', padre: '5', nombre: 'Diferencias de arqueo' },
];

prueba('resultado del mes = ingresos − gastos', () => {
  assert.strictEqual(C.resultado(resumen, '2026-11'), 1500000 - 80000 - 30000);
  assert.strictEqual(C.resultado(resumen, '2026-12'), 1520000 - 4210 - 48199 - 1000);
});

prueba('estado patrimonial cuadra con el balance en cada mes', () => {
  for (const mes of ['2026-11', '2026-12']) {
    const p = C.patrimonio(resumen, mes);
    assert(p.cuadra, mes);
    assert.strictEqual(p.resultadoMes, C.resultado(resumen, mes));
  }
  const p = C.patrimonio(resumen, '2026-12');
  assert.strictEqual(p.inicial, 430000);
  assert.strictEqual(p.anteriores, 1390000);
});

prueba('tarjeta: la compra sube lo que se debe y el pago lo baja', () => {
  assert.strictEqual(C.saldoHasta(resumen, '2.1', '2026-11'), 200000);
  assert.strictEqual(C.saldoHasta(resumen, '2.1', '2026-12'), 48199);
});

prueba('libro mayor con saldo inicial y saldo corrido', () => {
  const lineasDic = [];
  asientos.filter((a) => a.fecha >= '2026-12').forEach((a, i) => a.lineas.forEach((l, j) => lineasDic.push(Object.assign({ fecha: a.fecha, numero: i + 10, linea: j + 1 }, l))));
  const m = C.mayor('2.1', lineasDic, resumen, '2026-12');
  assert.strictEqual(m.inicial, 200000);
  assert.deepStrictEqual(m.movs.map((x) => x.saldo), [0, 48199]);
  assert.strictEqual(m.final, C.saldoHasta(resumen, '2.1', '2026-12'));
});

prueba('balance por rubro', () => {
  const b = C.balance(cuentas, resumen, ['2026-11', '2026-12']);
  assert.deepStrictEqual(b.ingresos[0].valores, [1500000, 1520000]);
  assert.deepStrictEqual(b.gastos.find((g) => g.codigo === '5.1').valores, [80000, 48199]);
  assert.deepStrictEqual(b.saldoMensual, [C.resultado(resumen, '2026-11'), C.resultado(resumen, '2026-12')]);
  assert.strictEqual(b.acumulado[1], C.resultadoHasta(resumen, '2026-12'));
});

prueba('meses anteriores y siguientes', () => {
  assert.strictEqual(C.mesAnterior('2026-01'), '2025-12');
  assert.strictEqual(C.mesSiguiente('2026-12'), '2027-01');
  assert.deepStrictEqual(C.mesesHasta('2026-02', 3), ['2025-12', '2026-01', '2026-02']);
});

prueba('tarjeta: resumen según el día de cierre y vencimiento', () => {
  assert.strictEqual(C.mesResumen('2026-12-25', 25), '2026-12');
  assert.strictEqual(C.mesResumen('2026-12-26', 25), '2027-01');
  assert.strictEqual(C.mesResumen('2026-12-26', ''), '2026-12');
  assert.strictEqual(C.vencimientoResumen('2026-12', 25, 5), '2027-01-05');
  assert.strictEqual(C.vencimientoResumen('2026-12', 3, 15), '2026-12-15');
  assert.strictEqual(C.fechaDia('2027-02', 31), '2027-02-28');
  assert.strictEqual(C.mesResumen('2027-02-28', 30), '2027-02');
});

prueba('cuotas: "3", "1 de 3" o vacío', () => {
  assert.strictEqual(C.cantidadCuotas('3'), 3);
  assert.strictEqual(C.cantidadCuotas('1 de 6'), 6);
  assert.strictEqual(C.cantidadCuotas('2/12'), 12);
  assert.strictEqual(C.cantidadCuotas(''), 1);
  assert.strictEqual(C.cantidadCuotas('0'), 1);
});

prueba('tarjeta: cuotas repartidas en los resúmenes y pagos a lo más viejo', () => {
  const t = {
    cierre: 25, vencimiento: 5, hoy: '2027-01-03', desde: '2026-11-01', saldoAnterior: 0,
    lineas: [
      { id: 'a', fecha: '2026-12-10', concepto: 'Heladera', haber: 100000, cuotas: '3' },
      { id: 'b', fecha: '2026-12-27', concepto: 'Super', haber: 5000 },
      { id: 'c', fecha: '2027-01-04', concepto: 'Pago resumen', debe: 20000 },
    ],
  };
  const r = C.resumenesTarjeta(t);
  assert.deepStrictEqual(r.resumenes.map((x) => [x.mes, x.total]), [['2026-12', 33333.34], ['2027-01', 38333.33], ['2027-02', 33333.33]]);
  assert.deepStrictEqual(r.resumenes[0].items.map((i) => i.cuota), ['1/3']);
  assert.strictEqual(r.resumenes[0].vence, '2027-01-05');
  assert.deepStrictEqual(r.resumenes.map((x) => x.pendiente), [13333.34, 38333.33, 33333.33]);
  assert.deepStrictEqual(r.resumenes.map((x) => x.estado), ['a pagar', 'abierto', 'futuro']);
  // Lo pendiente suma lo que se debe: cargos − pagos.
  assert.strictEqual(r.deuda, 105000 - 20000);
  assert.strictEqual(r.aFavor, 0);
});

prueba('tarjeta: saldo anterior, vencido y saldo a favor', () => {
  const r = C.resumenesTarjeta({ cierre: 25, vencimiento: 5, hoy: '2027-01-10', desde: '2026-12-01', saldoAnterior: 7000,
    lineas: [{ fecha: '2026-12-01', concepto: 'x', haber: 3000 }] });
  assert.strictEqual(r.resumenes.length, 1);
  assert.strictEqual(r.resumenes[0].total, 10000);
  assert.strictEqual(r.resumenes[0].estado, 'vencido');
  const f = C.resumenesTarjeta({ cierre: 25, vencimiento: 5, hoy: '2027-01-10', desde: '2026-12-01', saldoAnterior: 0,
    lineas: [{ fecha: '2026-12-01', concepto: 'x', haber: 3000 }, { fecha: '2026-12-20', concepto: 'pago', debe: 5000 }] });
  assert.strictEqual(f.resumenes[0].estado, 'pagado');
  assert.strictEqual(f.aFavor, 2000);
  assert.strictEqual(f.deuda, 0);
});

prueba('tarjeta: saldo inicial repartido por resumen', () => {
  const r = C.resumenesTarjeta({ cierre: 25, vencimiento: 10, hoy: '2026-12-08', desde: '2025-07-01', saldoAnterior: 0,
    lineas: [
      { fecha: '2026-12-01', concepto: 'Saldos', haber: 900, cuotas: 'resumen 2026-11', tipo: 'apertura' },
      { fecha: '2026-12-01', concepto: 'Saldos', haber: 120, cuotas: 'resumen 2026-12', tipo: 'apertura' },
      { fecha: '2026-12-01', concepto: 'Saldos', haber: 40, cuotas: 'resumen 2027-01', tipo: 'apertura' },
      { fecha: '2026-12-06', concepto: 'Súper', haber: 300, cuotas: '3', tipo: 'gasto' },
      { fecha: '2026-12-10', concepto: 'Pago', debe: 900, tipo: 'pago_tarjeta' }] });
  const t = Object.fromEntries(r.resumenes.map((x) => [x.mes, x.total]));
  assert.deepStrictEqual(t, { '2026-11': 900, '2026-12': 220, '2027-01': 140, '2027-02': 100 });
  assert.strictEqual(r.resumenes[0].estado, 'pagado');
  assert.strictEqual(r.deuda, 460);
  assert.strictEqual(C.cuotasDe('resumen 2027-01').n, 1);
  assert.strictEqual(C.resumenFijo('3'), '');
});

prueba('presupuesto contra real: rubro propio o suma de categorías', () => {
  const cs = [
    { codigo: '5', padre: '' }, { codigo: '5.1', padre: '5', nombre: 'Gtos Hogar', orden: 0 }, { codigo: '5.1.1', padre: '5.1', nombre: 'Super' },
    { codigo: '5.1.2', padre: '5.1', nombre: 'Almacén' }, { codigo: '5.2', padre: '5', nombre: 'Imp-Serv', orden: 1 }, { codigo: '5.2.1', padre: '5.2', nombre: 'Luz' },
    { codigo: '5.3', padre: '5', nombre: 'Viajes', orden: 2 }, { codigo: '5.9', padre: '5', nombre: 'Arqueo' },
  ];
  const lista = [{ mes: '2026-12', cuenta: '5.1.1', monto: 60000 }, { mes: '2026-12', cuenta: '5.1.2', monto: 10000 },
    { mes: '2026-12', cuenta: '5.2', monto: 20000 }, { mes: '2026-11', cuenta: '5.2', monto: 99999 }];
  const montos = C.presupuestoDelMes(lista, '2026-12');
  assert.deepStrictEqual(montos, { '5.1.1': 60000, '5.1.2': 10000, '5.2': 20000 });
  const p = C.presupuestoVsReal(cs, resumen, montos, '2026-12', '5');
  const hogar = p.filas.find((f) => f.codigo === '5.1');
  assert.strictEqual(hogar.presupuesto, 70000);
  assert.strictEqual(hogar.real, 48199);
  assert.strictEqual(hogar.diferencia, 70000 - 48199);
  assert.strictEqual(hogar.hijas.find((h) => h.codigo === '5.1.1').diferencia, 60000 - 48199);
  const imp = p.filas.find((f) => f.codigo === '5.2');
  assert.strictEqual(imp.presupuesto, 20000); assert.strictEqual(imp.real, 0);
  assert(!p.filas.some((f) => f.codigo === '5.3' || f.codigo === '5.9'));
  assert.strictEqual(p.total.presupuesto, 90000);
  assert.strictEqual(p.total.real, 48199);
});

prueba('mismo mes del año anterior', () => {
  const r2 = resumenDe([
    { fecha: '2025-12-05', lineas: C.armarLineas({ tipo: 'gasto', monto: 40000, categoria: '5.1.1', medio: '1.1' }) },
    { fecha: '2025-12-01', lineas: C.armarLineas({ tipo: 'ingreso', monto: 1000000, categoria: '4.1.1', medio: '1.1' }) },
    { fecha: '2026-12-05', lineas: C.armarLineas({ tipo: 'gasto', monto: 50000, categoria: '5.1.1', medio: '1.1' }) },
    { fecha: '2026-12-06', lineas: C.armarLineas({ tipo: 'gasto', monto: 8000, categoria: '5.2.1', medio: '1.1' }) },
    { fecha: '2026-12-01', lineas: C.armarLineas({ tipo: 'ingreso', monto: 1200000, categoria: '4.1.1', medio: '1.1' }) },
  ]);
  assert.strictEqual(C.mesAnioAnterior('2026-01'), '2025-01');
  const c = C.comparacionAnual(cuentas, r2, '2026-12');
  assert.strictEqual(c.anterior, '2025-12');
  const hogar = c.gastos.find((g) => g.codigo === '5.1');
  assert.strictEqual(hogar.actual, 50000); assert.strictEqual(hogar.anterior, 40000); assert.strictEqual(hogar.variacion, 0.25);
  assert.strictEqual(c.gastos.find((g) => g.codigo === '5.2').variacion, null);
  assert.strictEqual(c.totales.resultado.actual, 1200000 - 58000);
  assert.strictEqual(c.totales.resultado.anterior, 1000000 - 40000);
  assert(!c.gastos.some((g) => g.codigo === '5.6'));
});

prueba('gastos fijos contra variables (la marca del rubro alcanza a sus categorías)', () => {
  const cs = [
    { codigo: '5', padre: '' }, { codigo: '5.1', padre: '5', nombre: 'Gtos Hogar' }, { codigo: '5.1.1', padre: '5.1', nombre: 'Super' },
    { codigo: '5.1.2', padre: '5.1', nombre: 'Alquiler', fijo: 'si' }, { codigo: '5.2', padre: '5', nombre: 'Imp-Serv', fijo: 'si' },
    { codigo: '5.2.1', padre: '5.2', nombre: 'Luz' }, { codigo: '5.3', padre: '5', nombre: 'Varios' },
  ];
  const r3 = resumenDe([
    { fecha: '2026-12-02', lineas: C.armarLineas({ tipo: 'gasto', monto: 30000, categoria: '5.1.1', medio: '1.1' }) },
    { fecha: '2026-12-03', lineas: C.armarLineas({ tipo: 'gasto', monto: 200000, categoria: '5.1.2', medio: '1.1' }) },
    { fecha: '2026-12-04', lineas: C.armarLineas({ tipo: 'gasto', monto: 15000, categoria: '5.2.1', medio: '1.1' }) },
    { fecha: '2026-12-05', lineas: C.armarLineas({ tipo: 'gasto', monto: 5000, categoria: '5.3', medio: '1.1' }) },
  ]);
  const f = C.fijosVariables(cs, r3, '2026-12');
  assert.strictEqual(f.fijos, 215000);
  assert.strictEqual(f.variables, 35000);
  assert.strictEqual(f.total, C.saldoDelMes(r3, '5', '2026-12'));
  assert.deepStrictEqual(f.detalle.map((d) => d.codigo), ['5.1.2', '5.2.1']);
  assert.strictEqual(f.detalleVariables.reduce((s, d) => s + d.monto, 0), f.variables);
  assert(f.detalleVariables.length > 0 && !f.detalleVariables.some((d) => f.detalle.some((x) => x.codigo === d.codigo)));
});

prueba('moneda extranjera: líneas en pesos con monto original y cotización', () => {
  const monedaDe = (c) => (c === '1.1.5' ? 'USD' : c === '1.1.6' ? 'EUR' : '');
  assert.strictEqual(C.aPesos(100, 1171.2), 117120);
  assert.strictEqual(C.aPesos(33.33, 1165.55), 38847.78);
  // Compra de dólares: del banco (pesos) a la caja en dólares.
  const ls = C.armarLineas({ tipo: 'transferencia', monto: C.aPesos(100, 1171.2), destino: '1.1.5', medio: '1.1.2' });
  const a = C.anotarMoneda(ls, monedaDe, 100, 1171.2);
  assert(C.balanceado(a));
  assert.deepStrictEqual(a[0], { cuenta: '1.1.5', debe: 117120, haber: 0, moneda: 'USD', montoOrig: 100, cotizacion: 1171.2 });
  assert.strictEqual(a[1].moneda, undefined);
  // Sin cuentas en otra moneda no cambia nada.
  const p = C.armarLineas({ tipo: 'gasto', monto: 10, categoria: '5.1.1', medio: '1.1.2' });
  assert.deepStrictEqual(C.anotarMoneda(p, monedaDe), p);
  assert.throws(() => C.anotarMoneda(ls, monedaDe, 0, 1171.2), /Falta el monto/);
  const mezcla = C.armarLineas({ tipo: 'transferencia', monto: 1000, destino: '1.1.5', medio: '1.1.6' });
  assert.throws(() => C.anotarMoneda(mezcla, monedaDe, 1, 1), /dos monedas/);
});

prueba('cotización según el tipo elegido (MEP, oficial, manual)', () => {
  const cot = { fecha: '2026-12-07', USD: { bolsa: { compra: 1165.5, venta: 1171.2 }, oficial: { compra: 1040, venta: 1090 } }, EUR: { oficial: { compra: 1150, venta: 1220 } } };
  assert.strictEqual(C.cotizacionDe(cot, { cotizacion: 'bolsa' }, 'USD', 'venta').valor, 1171.2);
  assert.strictEqual(C.cotizacionDe(cot, { cotizacion: 'bolsa' }, 'USD', 'compra').valor, 1165.5);
  // Sin configuración: dólar oficial (Banco Nación).
  assert.strictEqual(C.cotizacionDe(cot, {}, 'USD', 'venta').valor, 1090);
  const eur = C.cotizacionDe(cot, { cotizacion: 'bolsa' }, 'EUR', 'venta');
  assert.strictEqual(eur.valor, 1220); assert.strictEqual(eur.tipo, 'oficial');
  assert.strictEqual(C.cotizacionDe(cot, { cotizacion: 'manual', manual: { USD: 1200 } }, 'USD').valor, 1200);
  assert.strictEqual(C.cotizacionDe(cot, { cotizacion: 'manual', manual: {} }, 'USD'), null);
  assert.strictEqual(C.cotizacionDe(null, { cotizacion: 'bolsa' }, 'USD'), null);
});

prueba('revaluación: diferencia de cambio contra resultado, el patrimonio sigue cuadrando', () => {
  const monedaDe = (c) => (c === '1.1.5' || c === '2.5.1' ? 'USD' : '');
  const asientos2 = [
    { fecha: '2026-11-01', lineas: C.lineasApertura([{ cuenta: '1.1', monto: 500000 }]) },
    // Compra 100 US$ a 1000 y debe 50 US$ (préstamo en dólares) tomados a 1000.
    { fecha: '2026-11-02', lineas: C.armarLineas({ tipo: 'transferencia', monto: 100000, destino: '1.1.5', medio: '1.1' }) },
    { fecha: '2026-11-03', lineas: C.armarLineas({ tipo: 'prestamo', sentido: 'recibido', monto: 50000, prestamo: '2.5.1', medio: '1.1' }) },
  ];
  const r0 = resumenDe(asientos2);
  // El dólar sube a 1200: la caja gana 20.000 y la deuda pierde 10.000 → neto +10.000 de ganancia.
  const rv = C.lineasRevaluacion([
    { codigo: '1.1.5', saldoMoneda: 100, libros: C.saldoHasta(r0, '1.1.5', '2026-11') },
    { codigo: '2.5.1', saldoMoneda: 50, libros: C.saldoHasta(r0, '2.5.1', '2026-11') },
  ], () => 1200, monedaDe, '4.5', '5.7');
  assert(C.balanceado(rv.lineas));
  assert.deepStrictEqual(rv.lineas, [
    { cuenta: '1.1.5', debe: 20000, haber: 0 }, { cuenta: '2.5.1', debe: 0, haber: 10000 }, { cuenta: '4.5', debe: 0, haber: 10000 },
  ]);
  const r1 = resumenDe(asientos2.concat([{ fecha: '2026-11-30', lineas: rv.lineas }]));
  assert.strictEqual(C.saldoHasta(r1, '1.1.5', '2026-11'), 120000);
  assert.strictEqual(C.resultado(r1, '2026-11'), 10000);
  assert(C.patrimonio(r1, '2026-11').cuadra);
  // Si baja, pérdida; si no cambia, no hay líneas.
  const baja = C.lineasRevaluacion([{ codigo: '1.1.5', saldoMoneda: 100, libros: 120000 }], () => 1100, monedaDe, '4.5', '5.7');
  assert.deepStrictEqual(baja.lineas, [{ cuenta: '1.1.5', debe: 0, haber: 10000 }, { cuenta: '5.7', debe: 10000, haber: 0 }]);
  assert.deepStrictEqual(C.lineasRevaluacion([{ codigo: '1.1.5', saldoMoneda: 100, libros: 110000 }], () => 1100, monedaDe, '4.5', '5.7').lineas, []);
});

prueba('tarjeta: fechas reales de cada resumen (cierres que cambian de mes a mes)', () => {
  // Día fijo 25 como sugerencia; dic cierra de verdad el 28/12 y vence el 8/1; ene cierra el 22/1.
  const t = { cierre: 25, vencimiento: 5, fechas: { '2026-12': { cierre: '2026-12-28', vencimiento: '2027-01-08' }, '2027-01': { cierre: '2027-01-22' } } };
  const f = C.fechasResumen(t, '2026-12');
  assert.deepStrictEqual(f, { cierre: '2026-12-28', vence: '2027-01-08', cierreEstimado: false, venceEstimado: false });
  const e = C.fechasResumen(t, '2027-01');
  assert.strictEqual(e.cierre, '2027-01-22'); assert.strictEqual(e.vence, '2027-02-05'); assert.strictEqual(e.venceEstimado, true);
  assert.strictEqual(C.mesResumenDe('2026-12-27', t), '2026-12'); // con el día fijo (25) habría ido a enero
  assert.strictEqual(C.mesResumenDe('2027-01-23', t), '2027-02'); // cerró el 22: va al siguiente
  assert.strictEqual(C.mesResumenDe('2027-01-05', t), '2027-01');
  // Resumen de noviembre que cierra el 2/12: una compra del 1/12 todavía entra en noviembre.
  assert.strictEqual(C.mesResumenDe('2026-12-01', { cierre: 25, fechas: { '2026-11': { cierre: '2026-12-02' } } }), '2026-11');
  const r = C.resumenesTarjeta(Object.assign({ hoy: '2026-12-29', desde: '2026-11-01', saldoAnterior: 0,
    lineas: [{ fecha: '2026-12-27', concepto: 'x', haber: 1000 }, { fecha: '2026-12-29', concepto: 'y', haber: 500 }] }, t));
  assert.deepStrictEqual(r.resumenes.map((x) => [x.mes, x.total, x.vence, x.estado]), [['2026-12', 1000, '2027-01-08', 'a pagar'], ['2027-01', 500, '2027-02-05', 'abierto']]);
  assert.strictEqual(r.resumenes[1].venceEstimado, true);
});

prueba('inversiones: aportes, intereses, valuación y rendimiento', () => {
  const as = [
    { fecha: '2026-11-01', lineas: C.lineasApertura([{ cuenta: '1.1', monto: 1000000 }]) },
    // Plazo fijo de 500.000 y FCI de 200.000 (transferencias desde el banco).
    { fecha: '2026-11-02', lineas: C.armarLineas({ tipo: 'transferencia', monto: 500000, destino: '1.3.1', medio: '1.1' }) },
    { fecha: '2026-11-02', lineas: C.armarLineas({ tipo: 'transferencia', monto: 200000, destino: '1.3.2', medio: '1.1' }) },
    // Intereses del plazo fijo (ingreso a la inversión) y rescate parcial del FCI.
    { fecha: '2026-12-02', lineas: C.armarLineas({ tipo: 'ingreso', monto: 15000, categoria: '4.4.1', medio: '1.3.1' }) },
    { fecha: '2026-12-03', lineas: C.armarLineas({ tipo: 'transferencia', monto: 50000, destino: '1.1', medio: '1.3.2' }) },
  ];
  const r = resumenDe(as);
  // El FCI vale 160.000 a fin de mes (tenía 150.000 en libros): ganancia de 10.000.
  const val = C.lineasValuacion('1.3.2', C.saldoHasta(r, '1.3.2', '2026-12'), 160000, '4.4.2', '5.8');
  assert.deepStrictEqual(val, [{ cuenta: '1.3.2', debe: 10000, haber: 0 }, { cuenta: '4.4.2', debe: 0, haber: 10000 }]);
  assert.deepStrictEqual(C.lineasValuacion('1.3.2', 160000, 155000, '4.4.2', '5.8'), [{ cuenta: '5.8', debe: 5000, haber: 0 }, { cuenta: '1.3.2', debe: 0, haber: 5000 }]);
  const r2 = resumenDe(as.concat([{ fecha: '2026-12-31', lineas: val }]));
  assert(C.patrimonio(r2, '2026-12').cuadra);
  const pf = C.rendimientoInversion({ saldo: C.saldoHasta(r2, '1.3.1', '2026-12'), aportes: 500000, retiros: 0 });
  assert.deepStrictEqual(pf, { aportado: 500000, resultado: 15000, porcentaje: 0.03 });
  const fci = C.rendimientoInversion({ saldo: C.saldoHasta(r2, '1.3.2', '2026-12'), aportes: 200000, retiros: 50000 });
  assert.strictEqual(fci.resultado, 10000); assert.strictEqual(fci.aportado, 150000);
  assert.strictEqual(C.rendimientoInversion({ saldo: 0, aportes: 0, retiros: 0 }).porcentaje, null);
});

prueba('inflación: índices, pesos constantes y variación real', () => {
  const ofi = { '2025-12': 100, '2026-10': 120, '2026-11': 123 };
  const idx = C.indicesIPC(ofi, { '2026-12': 2.5, '2027-02': 9 });
  assert.strictEqual(Math.round(idx['2026-12'] * 1000) / 1000, 126.075);
  assert.strictEqual(idx['2027-02'], undefined); // falta enero: no se encadena
  assert.strictEqual(Math.round(C.inflacionMensual(idx, '2026-11') * 1000) / 1000, 0.025);
  assert.strictEqual(C.inflacionMensual(idx, '2026-01'), null);
  assert.strictEqual(Math.round(C.inflacionEntre(idx, '2025-12', '2026-12') * 1000) / 1000, 0.261);
  // 100.000 de dic-25 en pesos de dic-26.
  assert.strictEqual(C.enPesosDe(100000, '2025-12', '2026-12', idx), 126075);
  assert.strictEqual(C.enPesosDe(100000, '2024-12', '2026-12', idx), null);
  // Gastaron 120.000 contra 100.000 (+20 % nominal) con 26,075 % de inflación: bajaron en términos reales.
  const real = C.variacionReal(120000, '2026-12', 100000, '2025-12', idx);
  assert(real < 0); assert.strictEqual(Math.round(real * 1000) / 1000, -0.048);
});

prueba('devoluciones: monto negativo en gasto e ingreso, asiento invertido sin líneas negativas', () => {
  const dg = C.armarLineas({ tipo: 'gasto', monto: -25209.3, categoria: '5.1.4', medio: '2.1.1' });
  assert.deepStrictEqual(dg, [{ cuenta: '2.1.1', debe: 25209.3, haber: 0 }, { cuenta: '5.1.4', debe: 0, haber: 25209.3 }]);
  assert(C.balanceado(dg));
  const lg = C.leerLineas('gasto', dg);
  assert.strictEqual(lg.monto, -25209.3); assert.strictEqual(lg.categoria, '5.1.4'); assert.strictEqual(lg.medio, '2.1.1'); assert(lg.devolucion);
  const di = C.armarLineas({ tipo: 'ingreso', monto: -1000, categoria: '4.1.1', medio: '1.1' });
  assert.deepStrictEqual(di, [{ cuenta: '4.1.1', debe: 1000, haber: 0 }, { cuenta: '1.1', debe: 0, haber: 1000 }]);
  const li = C.leerLineas('ingreso', di);
  assert.strictEqual(li.monto, -1000); assert.strictEqual(li.categoria, '4.1.1'); assert.strictEqual(li.medio, '1.1');
  // Un gasto normal sigue leyéndose igual.
  assert.strictEqual(C.leerLineas('gasto', C.armarLineas({ tipo: 'gasto', monto: 50, categoria: '5.1.1', medio: '1.1' })).monto, 50);
  assert.throws(() => C.armarLineas({ tipo: 'transferencia', monto: -5, destino: '1.2', medio: '1.1' }), /positivo/);
  // El gasto del rubro baja con la devolución.
  const r = resumenDe([
    { fecha: '2026-12-02', lineas: C.armarLineas({ tipo: 'gasto', monto: 30000, categoria: '5.1.4', medio: '2.1.1' }) },
    { fecha: '2026-12-10', lineas: dg },
  ]);
  assert.strictEqual(C.saldoDelMes(r, '5.1', '2026-12'), C.pesos(C.centavos(30000) - C.centavos(25209.3)));
});

prueba('tarjeta: la devolución se descuenta del resumen de su fecha', () => {
  const r = C.resumenesTarjeta({ cierre: 25, vencimiento: 5, hoy: '2026-12-26', desde: '2026-11-01', saldoAnterior: 0, lineas: [
    { fecha: '2026-11-10', concepto: 'Remedios', haber: 75000, cuotas: '3', tipo: 'gasto' },
    { fecha: '2026-12-10', concepto: 'Remedios (devolución)', debe: 25000, tipo: 'gasto' },
    { fecha: '2026-12-11', concepto: 'Pago', debe: 1000, tipo: 'pago_tarjeta' },
  ] });
  assert.deepStrictEqual(r.resumenes.map((x) => [x.mes, x.total]), [['2026-11', 25000], ['2026-12', 0], ['2027-01', 25000]]);
  assert.deepStrictEqual(r.resumenes[1].items.map((i) => [i.cuota, i.monto]), [['2/3', 25000], ['', -25000]]);
  // El pago del resumen sigue cancelando el resumen más viejo.
  assert.strictEqual(r.resumenes[0].pendiente, 24000);
  assert.strictEqual(r.deuda, 75000 - 25000 - 1000);
});

prueba('cuotas: compra de octubre en 6 cuotas, la 3 cae en el resumen de diciembre', () => {
  const r = C.resumenesTarjeta({ cierre: 20, vencimiento: 10, hoy: '2026-12-07', desde: '2026-07-01', saldoAnterior: 0, lineas: [
    { fecha: '2026-10-10', concepto: 'Remedios Mica', haber: 41370.55, cuotas: '3/6', tipo: 'gasto' },
  ] });
  const dic = r.resumenes.find((x) => x.mes === '2026-12');
  assert.deepStrictEqual(dic.items.map((i) => [i.cuota, i.monto]), [['3/6', 6895.09]]);
  assert.strictEqual(r.resumenes[0].mes, '2026-10');
  assert.strictEqual(r.resumenes[0].items[0].monto, 6895.1); // el resto de centavos va en la primera
  assert.strictEqual(r.deuda, 41370.55);
});

prueba('balance por cuota: la compra se saca del mes y se reparte en los resúmenes', () => {
  const d = C.gastosPorCuota([
    { fecha: '2026-10-10', cuotas: '6', gastos: [['5.4.1', 248223.30]], t: { cierre: 27, vencimiento: 10 } },
    { fecha: '2026-11-05', cuotas: '1', gastos: [['5.1.1', 1000]], t: { cierre: 27, vencimiento: 10 } },
  ]);
  assert.strictEqual(Object.keys(d).length, 1); // en 1 cuota no cambia nada
  const x = d['5.4.1'];
  // cierre 27, vence 10 del mes siguiente: la cuota 1 (resumen de octubre) se paga en noviembre
  assert.strictEqual(x['2026-10'], -24822330); // sale entera de octubre
  assert.strictEqual(x['2026-11'], 4137055);
  assert.strictEqual(x['2027-04'], 4137055); // la 6 (resumen de marzo) vence en abril
  assert.strictEqual(x['2027-05'], undefined);
  assert.strictEqual(Object.values(x).reduce((a, b) => a + b, 0), 0); // el total no cambia
});

prueba('ticket: importe del QR como texto con formato local', () => {
  const T = require('../web/ticket.js');
  const qr = (imp) => 'https://www.afip.gob.ar/fe/qr/?p=' + Buffer.from(JSON.stringify({ ver: 1, fecha: '2026-12-06', cuit: 30712345678, ptoVta: 1, tipoCmp: 6, nroCmp: 1, importe: imp, moneda: 'PES', ctz: 1 })).toString('base64');
  assert.strictEqual(T.leerQr(qr(243368.28)).importe, 243368.28);
  assert.strictEqual(T.leerQr(qr('243368.28')).importe, 243368.28);
  assert.strictEqual(T.leerQr(qr('243.368,28')).importe, 243368.28);
  assert.strictEqual(T.leerQr(qr('243,368.28')).importe, 243368.28);
  assert.strictEqual(T.leerQr(qr('243368,28')).importe, 243368.28);
});

prueba('ticket: QR fiscal de ARCA', () => {
  const T = require('../web/ticket.js');
  const qr = (o, base = 'https://www.afip.gob.ar/fe/qr/?p=') => base + Buffer.from(JSON.stringify(o)).toString('base64');
  const d = { ver: 1, fecha: '2026-12-05', cuit: 30712345678, ptoVta: 3, tipoCmp: 6, nroCmp: 12345, importe: 48199.5, moneda: 'PES', ctz: 1, tipoDocRec: 99, nroDocRec: 0, tipoCodAut: 'E', codAut: 70417054367476 };
  const r = T.leerQr(qr(d));
  assert.strictEqual(r.fecha, '2026-12-05');
  assert.strictEqual(r.cuit, '30-71234567-8');
  assert.strictEqual(r.importe, 48199.5);
  assert.strictEqual(r.comprobante, 'Factura B 0003-00012345');
  assert.strictEqual(r.notaCredito, false);
  // Otra moneda: se pasa a pesos con la cotización. Dominio nuevo de ARCA y base64 sin relleno.
  const u = T.leerQr(qr(Object.assign({}, d, { moneda: 'DOL', ctz: 1000, importe: 12.5, tipoCmp: 8 }), 'https://www.arca.gob.ar/fe/qr/?p=').replace(/=+$/, ''));
  assert.strictEqual(u.importe, 12500); assert.strictEqual(u.importeOriginal, 12.5); assert.strictEqual(u.notaCredito, true);
  assert.strictEqual(T.leerQr('https://example.com/?p=abc'), null);
  assert.strictEqual(T.leerQr('7790001234567'), null);
  assert.strictEqual(T.leerQr('https://www.afip.gob.ar/fe/qr/?p=@@@'), null);
});

prueba('factura compartida: el gasto propio es solo la categoría', () => {
  const ls = [{ cuenta: '5.2.1', debe: 5000.5, haber: 0 }, { cuenta: '1.4.1', debe: 5000.5, haber: 0 }, { cuenta: '2.3', debe: 0, haber: 10001 }];
  assert.ok(C.balanceado(ls));
  const m = C.leerLineas('gasto', ls);
  assert.strictEqual(m.categoria, '5.2.1');
  assert.strictEqual(m.monto, 5000.5);
  assert.strictEqual(m.compartido, 5000.5);
  assert.strictEqual(m.cuentaCompartida, '1.4.1');
  assert.strictEqual(m.medio, '2.3');
});

// Arqueo en moneda extranjera (2.72.0): la diferencia se cuenta en la moneda, no en pesos.
{
  const igual = (que, x, y) => { if (JSON.stringify(x) !== JSON.stringify(y)) { console.error('✗ ' + que + '\n  dio      ' + JSON.stringify(x) + '\n  esperaba ' + JSON.stringify(y)); process.exit(1); } };
  const falta = C.lineasArqueoMoneda('1.1.9', 'USD', 100, 145000, 90, 1500);
  igual('faltan US$ 10, al costo de libros', falta, [{ cuenta: C.ARQUEO_FALTANTE, debe: 14500, haber: 0 }, { cuenta: '1.1.9', debe: 0, haber: 14500, moneda: 'USD', montoOrig: 10, cotizacion: 1450 }]);
  igual('sobran US$ 5, a la cotización del día', C.lineasArqueoMoneda('1.1.9', 'USD', 100, 145000, 105, 1500), [{ cuenta: '1.1.9', debe: 7500, haber: 0, moneda: 'USD', montoOrig: 5, cotizacion: 1500 }, { cuenta: C.ARQUEO_SOBRANTE, debe: 0, haber: 7500 }]);
  igual('no queda nada: sale todo el saldo en pesos', C.lineasArqueoMoneda('1.1.9', 'USD', 3, 100, 0, 1500)[1].haber, 100);
  igual('coincide: no hay asiento', C.lineasArqueoMoneda('1.1.9', 'USD', 100, 145000, 100, 1500), []);
  let error = '';
  try { C.lineasArqueoMoneda('1.1.9', 'USD', 0, 0, 10, 0); } catch (e) { error = e.message; }
  igual('sin cotización no inventa', error, 'Falta la cotización de USD');
}
// Posibles repetidos al cargar (2.73.0)
{
  const mov = (id, fecha, concepto, monto, usuario, cat = '5.1.1', medio = '1.1.1') => ({ id, fecha, concepto, tipo: 'gasto', usuario, lineas: [{ cuenta: cat, debe: monto, haber: 0 }, { cuenta: medio, debe: 0, haber: monto }] });
  const hay = [mov('a', '2026-12-10', 'Súper', 5000, 'Ana'), mov('b', '2026-12-10', 'Café', 900, 'Ana')];
  const ver = (que, d, yo, esperado) => { const r = C.posiblesRepetidos(hay, d, yo).map((x) => x.id).join(); if (r !== esperado) { console.error(`✗ repetidos: ${que}: dio "${r}"`); process.exit(1); } };
  ver('mismo día y concepto, otro medio', mov('n', '2026-12-10', 'super', 5000, '', '5.1.1', '1.1.2'), 'Ana', 'a');
  ver('mismo día y cuentas, otro concepto', mov('n', '2026-12-10', 'Coto', 5000), 'Ana', 'a');
  ver('otro día, la misma persona', mov('n', '2026-12-11', 'Café', 900), 'Ana', '');
  ver('otro día, la otra persona', mov('n', '2026-12-12', 'Súper', 5000), 'Beto', 'a');
  ver('más de 3 días', mov('n', '2026-12-14', 'Súper', 5000), 'Beto', '');
  ver('otro importe', mov('n', '2026-12-10', 'Súper', 5000.01), 'Ana', '');
  ver('es el mismo que se edita', mov('a', '2026-12-10', 'Súper', 5000), 'Ana', '');
}
// Venta, entrega o baja de un bien (2.74.0)
{
  const ver = (que, datos, esperado) => {
    const ls = C.lineasBajaBien(Object.assign({ bien: '1.2.1', reg: '', acumulada: 0, destino: '1.1.2', ganancia: '4.5', perdida: '5.8' }, datos));
    const r = ls.map((l) => `${l.cuenta} ${l.debe}/${l.haber}`).join(', ');
    if (r !== esperado || !C.balanceado(ls)) { console.error(`✗ bien: ${que}: dio "${r}"`); process.exit(1); }
  };
  ver('venta con ganancia', { origen: 1000, recibido: 1200.5 }, '1.1.2 1200.5/0, 1.2.1 0/1000, 4.5 0/200.5');
  ver('venta con pérdida', { origen: 1000, recibido: 700 }, '1.1.2 700/0, 5.8 300/0, 1.2.1 0/1000');
  ver('al valor registrado', { origen: 1000, recibido: 1000 }, '1.1.2 1000/0, 1.2.1 0/1000');
  ver('con amortización', { origen: 1000, reg: '1.2.2', acumulada: 400, recibido: 700 }, '1.1.2 700/0, 1.2.2 400/0, 1.2.1 0/1000, 4.5 0/100');
  ver('baja sin recibir nada', { origen: 1000, reg: '1.2.2', acumulada: 400, recibido: 0 }, '1.2.2 400/0, 5.8 600/0, 1.2.1 0/1000');
  ver('baja del todo amortizado', { origen: 1000, reg: '1.2.2', acumulada: 1000, recibido: 0 }, '1.2.2 1000/0, 1.2.1 0/1000');
}
// Corriente y no corriente (2.76.0)
{
  const cuotas = [{ vence: '2027-06-10', monto: 100 }, { vence: '2027-12-31', monto: 100 }, { vence: '2028-01-10', monto: 100 }, { vence: '2028-02-10', monto: 50.5 }];
  const ver = (que, dio, esperado) => { if (dio !== esperado) { console.error(`✗ no corriente: ${que}: dio ${dio}`); process.exit(1); } };
  ver('lo que vence después de 12 meses', C.noCorriente(350.5, cuotas, '2027-12-31'), 150.5);
  ver('nunca más que el saldo', C.noCorriente(120, cuotas, '2027-12-31'), 120);
  ver('todo vence antes', C.noCorriente(350.5, cuotas, '2028-12-31'), 0);
  ver('sin cronograma', C.noCorriente(350.5, [], '2027-12-31'), 0);
  ver('saldo a favor', C.noCorriente(-20, cuotas, '2027-12-31'), 0);
}
// La versión de la app tiene que ser la misma en app.js y en sw.js: de eso depende el botón Actualizar (2.71.0).
{
  const leer = (f) => require('fs').readFileSync(require('path').join(__dirname, '..', 'web', f), 'utf8');
  const deApp = (leer('app.js').match(/const VERSION = '([\d.]+)'/) || [])[1];
  const deSw = (leer('sw.js').match(/VERSION_APP = '([\d.]+)'/) || [])[1];
  if (!deApp || deApp !== deSw) { console.error(`✗ VERSION de app.js (${deApp}) y VERSION_APP de sw.js (${deSw}) no coinciden`); process.exit(1); }
}
console.log(`\n${n} pruebas contables OK`);
