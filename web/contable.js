// Reglas contables de Hogareña: armar asientos por tipo, saldos, mayor, balance y patrimonio.
// Es lógica pura (sin pantalla): la usa app.js y se prueba con `node dev/probar-contable.js`.
// Convención clásica: gasto y aumento de activo al Debe; ingreso, pasivo y patrimonio al Haber.

(function (raiz) {
  'use strict';

  const TIPOS = { 1: 'activo', 2: 'pasivo', 3: 'patrimonio', 4: 'ingreso', 5: 'gasto' };
  const CUENTA_INICIAL = '3.1';
  const ARQUEO_SOBRANTE = '4.9';
  const ARQUEO_FALTANTE = '5.9';

  const centavos = (n) => Math.round((Number(n) || 0) * 100);
  const pesos = (c) => Math.round(c) / 100;
  const tipoDe = (codigo) => TIPOS[String(codigo).charAt(0)] || '';
  const rubroDe = (codigo) => String(codigo).split('.').slice(0, 2).join('.');

  function padreDe(codigo) {
    const p = String(codigo).split('.');
    p.pop();
    return p.join('.');
  }

  /** Saldo en el sentido natural de la cuenta: activo y gasto suman por el Debe; el resto por el Haber. */
  function saldoNatural(codigo, debe, haber) {
    const t = tipoDe(codigo);
    return t === 'activo' || t === 'gasto' ? pesos(centavos(debe) - centavos(haber)) : pesos(centavos(haber) - centavos(debe));
  }

  // ───────────── Armar asientos ─────────────

  /**
   * Arma las líneas de un asiento a partir de lo que la persona elige en pantalla.
   * m = { tipo, monto, categoria, medio, destino, impuestos, cuentaImpuestos, sentido, prestamo }
   */
  function armarLineas(m) {
    const monto = pesos(centavos(m.monto));
    const L = (cuenta, debe, haber) => ({ cuenta: String(cuenta || ''), debe: debe || 0, haber: haber || 0 });
    switch (m.tipo) {
      case 'gasto':
        return [L(m.categoria, monto), L(m.medio, 0, monto)];
      case 'ingreso':
        return [L(m.medio, monto), L(m.categoria, 0, monto)];
      case 'pago_tarjeta': {
        const imp = pesos(centavos(m.impuestos));
        const ls = [L(m.destino, monto)];
        if (imp > 0) ls.push(L(m.cuentaImpuestos, imp));
        ls.push(L(m.medio, 0, pesos(centavos(monto) + centavos(imp))));
        return ls;
      }
      case 'transferencia':
        return [L(m.destino, monto), L(m.medio, 0, monto)];
      case 'prestamo':
        // dado: prestamos plata · cobro: nos devuelven · recibido: nos prestan · devolucion: devolvemos
        if (m.sentido === 'dado' || m.sentido === 'devolucion') return [L(m.prestamo, monto), L(m.medio, 0, monto)];
        return [L(m.medio, monto), L(m.prestamo, 0, monto)];
      default:
        throw new Error('Tipo de movimiento desconocido: ' + m.tipo);
    }
  }

  /** Lee un asiento guardado y devuelve los datos de pantalla (el camino inverso de armarLineas). */
  function leerLineas(tipo, lineas, esPrestamo) {
    const d = lineas.filter((l) => centavos(l.debe));
    const h = lineas.filter((l) => centavos(l.haber));
    const total = pesos(d.reduce((s, l) => s + centavos(l.debe), 0));
    const m = { tipo, monto: total };
    if (tipo === 'gasto') Object.assign(m, { categoria: d[0] && d[0].cuenta, medio: h[0] && h[0].cuenta });
    else if (tipo === 'ingreso') Object.assign(m, { medio: d[0] && d[0].cuenta, categoria: h[0] && h[0].cuenta });
    else if (tipo === 'transferencia') Object.assign(m, { destino: d[0] && d[0].cuenta, medio: h[0] && h[0].cuenta });
    else if (tipo === 'pago_tarjeta') {
      const tarjeta = d.find((l) => tipoDe(l.cuenta) === 'pasivo') || d[0];
      const imp = d.filter((l) => l !== tarjeta);
      Object.assign(m, {
        destino: tarjeta && tarjeta.cuenta, medio: h[0] && h[0].cuenta, monto: tarjeta ? pesos(centavos(tarjeta.debe)) : 0,
        impuestos: pesos(imp.reduce((s, l) => s + centavos(l.debe), 0)), cuentaImpuestos: imp[0] && imp[0].cuenta,
      });
    } else if (tipo === 'prestamo') {
      const cd = d[0] && d[0].cuenta;
      const ch = h[0] && h[0].cuenta;
      if (esPrestamo && esPrestamo(cd)) {
        Object.assign(m, { prestamo: cd, medio: ch, sentido: tipoDe(cd) === 'activo' ? 'dado' : 'devolucion' });
      } else {
        Object.assign(m, { prestamo: ch, medio: cd, sentido: tipoDe(ch) === 'activo' ? 'cobro' : 'recibido' });
      }
    }
    return m;
  }

  function balanceado(lineas) {
    let d = 0;
    let h = 0;
    lineas.forEach((l) => { d += centavos(l.debe); h += centavos(l.haber); });
    return d === h && d > 0;
  }

  /** Asiento de apertura: activos al Debe, pasivos al Haber y la diferencia contra Saldos iniciales. */
  function lineasApertura(saldos) {
    const ls = [];
    let neto = 0;
    saldos.forEach(({ cuenta, monto }) => {
      const c = centavos(monto);
      if (!c) return;
      const t = tipoDe(cuenta);
      if (t === 'activo') { ls.push({ cuenta, debe: pesos(c), haber: 0 }); neto += c; }
      if (t === 'pasivo') { ls.push({ cuenta, debe: 0, haber: pesos(c) }); neto -= c; }
    });
    if (neto > 0) ls.push({ cuenta: CUENTA_INICIAL, debe: 0, haber: pesos(neto) });
    if (neto < 0) ls.push({ cuenta: CUENTA_INICIAL, debe: pesos(-neto), haber: 0 });
    return ls;
  }

  /** Ajuste por arqueo: lleva el saldo calculado de una cuenta al saldo real. */
  function lineasArqueo(cuenta, calculado, real) {
    const dif = centavos(real) - centavos(calculado);
    if (!dif) return [];
    if (dif > 0) return [{ cuenta, debe: pesos(dif), haber: 0 }, { cuenta: ARQUEO_SOBRANTE, debe: 0, haber: pesos(dif) }];
    return [{ cuenta: ARQUEO_FALTANTE, debe: pesos(-dif), haber: 0 }, { cuenta, debe: 0, haber: pesos(-dif) }];
  }

  // ───────────── Saldos ─────────────

  /** resumen = { cuenta: { 'AAAA-MM': [debe, haber] } } (lo manda el script). */
  function movimientoMes(resumen, cuenta, mes) {
    const x = (resumen[cuenta] || {})[mes];
    return x ? { debe: x[0], haber: x[1] } : { debe: 0, haber: 0 };
  }

  /** Saldo natural de una cuenta (o de todas las que empiezan con ese código) hasta un mes inclusive. */
  function saldoHasta(resumen, codigo, mes, soloMes) {
    let d = 0;
    let h = 0;
    Object.keys(resumen).forEach((c) => {
      if (c !== codigo && !c.startsWith(codigo + '.')) return;
      Object.keys(resumen[c]).forEach((m) => {
        if (soloMes ? m !== mes : m > mes) return;
        d += centavos(resumen[c][m][0]);
        h += centavos(resumen[c][m][1]);
      });
    });
    return saldoNatural(codigo, pesos(d), pesos(h));
  }

  const saldoDelMes = (resumen, codigo, mes) => saldoHasta(resumen, codigo, mes, true);

  function mesAnterior(mes) {
    const [a, m] = mes.split('-').map(Number);
    return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
  }

  function mesSiguiente(mes) {
    const [a, m] = mes.split('-').map(Number);
    return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
  }

  function mesesHasta(mes, n) {
    const r = [mes];
    while (r.length < n) r.unshift(mesAnterior(r[0]));
    return r;
  }

  /** Resultado del mes: ingresos menos gastos. Positivo = ganancia. */
  function resultado(resumen, mes) {
    return pesos(centavos(saldoDelMes(resumen, '4', mes)) - centavos(saldoDelMes(resumen, '5', mes)));
  }

  /** Resultado acumulado de todos los meses hasta `mes` inclusive. */
  function resultadoHasta(resumen, mes) {
    return pesos(centavos(saldoHasta(resumen, '4', mes)) - centavos(saldoHasta(resumen, '5', mes)));
  }

  /**
   * Estado patrimonial al cierre de `mes`. Siempre se cumple:
   * activo − pasivo = inicial + anteriores + resultadoMes.
   */
  function patrimonio(resumen, mes) {
    const activo = saldoHasta(resumen, '1', mes);
    const pasivo = saldoHasta(resumen, '2', mes);
    const inicial = saldoHasta(resumen, '3', mes);
    const resultadoMes = resultado(resumen, mes);
    const anteriores = resultadoHasta(resumen, mesAnterior(mes));
    return {
      activo, pasivo,
      neto: pesos(centavos(activo) - centavos(pasivo)),
      inicial, anteriores, resultadoMes,
      cuadra: centavos(activo) - centavos(pasivo) === centavos(inicial) + centavos(anteriores) + centavos(resultadoMes),
    };
  }

  /**
   * Balance por rubro: filas de ingresos y gastos (cuentas de segundo nivel) con un valor por mes.
   */
  function balance(cuentas, resumen, meses) {
    const rubros = (raizCod) => cuentas.filter((c) => c.padre === raizCod)
      .sort((a, b) => (a.orden || 0) - (b.orden || 0) || a.codigo.localeCompare(b.codigo, 'es', { numeric: true }));
    const fila = (c) => ({ codigo: c.codigo, nombre: c.nombre, valores: meses.map((m) => saldoDelMes(resumen, c.codigo, m)) });
    const ingresos = rubros('4').map(fila).filter((f) => f.valores.some(Boolean) || cuentaActiva(cuentas, f.codigo));
    const gastos = rubros('5').map(fila).filter((f) => f.valores.some(Boolean) || cuentaActiva(cuentas, f.codigo));
    const totalIngresos = meses.map((m) => saldoDelMes(resumen, '4', m));
    const totalGastos = meses.map((m) => saldoDelMes(resumen, '5', m));
    const saldoMensual = meses.map((m) => resultado(resumen, m));
    const acumulado = meses.map((m) => resultadoHasta(resumen, m));
    return { meses, ingresos, gastos, totalIngresos, totalGastos, saldoMensual, acumulado };
  }

  function cuentaActiva(cuentas, codigo) {
    const c = cuentas.find((x) => x.codigo === codigo);
    return c && c.activa !== 'no';
  }

  /** Libro mayor de una cuenta en un mes: saldo inicial, cada línea con saldo corrido y saldo final. */
  function mayor(codigo, lineasMes, resumen, mes) {
    const inicial = saldoHasta(resumen, codigo, mesAnterior(mes));
    let saldo = centavos(inicial);
    const movs = lineasMes
      .filter((l) => l.cuenta === codigo)
      .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.numero - b.numero || a.linea - b.linea))
      .map((l) => {
        saldo += centavos(saldoNatural(codigo, l.debe, l.haber));
        return Object.assign({}, l, { saldo: pesos(saldo) });
      });
    const debe = pesos(movs.reduce((s, l) => s + centavos(l.debe), 0));
    const haber = pesos(movs.reduce((s, l) => s + centavos(l.haber), 0));
    return { inicial, movs, debe, haber, final: pesos(saldo) };
  }

  /** Agrupa líneas en asientos (por id), ordenados por fecha y número. */
  function agrupar(lineas) {
    const porId = new Map();
    lineas.forEach((l) => {
      if (!porId.has(l.id)) porId.set(l.id, { id: l.id, numero: l.numero, fecha: l.fecha, concepto: l.concepto, tipo: l.tipo,
        cuotas: l.cuotas, notas: l.notas, usuario: l.usuario, origen: l.origen, lineas: [] });
      porId.get(l.id).lineas.push(l);
    });
    const r = [...porId.values()];
    r.forEach((a) => a.lineas.sort((x, y) => x.linea - y.linea));
    return r.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : (b.numero || 1e9) - (a.numero || 1e9)));
  }

  const api = {
    TIPOS, CUENTA_INICIAL, ARQUEO_SOBRANTE, ARQUEO_FALTANTE,
    centavos, pesos, tipoDe, rubroDe, padreDe, saldoNatural,
    armarLineas, leerLineas, balanceado, lineasApertura, lineasArqueo,
    movimientoMes, saldoHasta, saldoDelMes, mesAnterior, mesSiguiente, mesesHasta,
    resultado, resultadoHasta, patrimonio, balance, mayor, agrupar,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.Contable = api;
})(this);
