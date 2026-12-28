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
    const L = (cuenta, debe, haber) => ({ cuenta: String(cuenta || ''), debe: debe || 0, haber: haber || 0 });
    // Devoluciones: en Gasto e Ingreso el monto puede venir negativo (como figura en el resumen). El asiento se
    // invierte y siempre con montos positivos: nunca hay líneas negativas.
    if ((m.tipo === 'gasto' || m.tipo === 'ingreso') && centavos(m.monto) < 0) {
      const dev = pesos(-centavos(m.monto));
      return m.tipo === 'gasto'
        ? [L(m.medio, dev), L(m.categoria, 0, dev)] // vuelve plata (o baja la deuda de la tarjeta) y baja el gasto
        : [L(m.categoria, dev), L(m.medio, 0, dev)]; // se devuelve un ingreso: baja el ingreso y sale plata
    }
    const monto = pesos(centavos(m.monto));
    if (monto < 0) throw new Error('En este tipo de movimiento el monto va en positivo');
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
      case 'prestamo': {
        // dado: prestamos plata · cobro: nos devuelven · recibido: nos prestan · devolucion: devolvemos
        const imp = pesos(centavos(m.impuestos));
        if (m.sentido === 'devolucion' && imp > 0) {
          // Cuota con intereses: baja la deuda por el capital y los intereses van a gasto; sale el total.
          return [L(m.prestamo, monto), L(m.cuentaImpuestos, imp), L(m.medio, 0, pesos(centavos(monto) + centavos(imp)))];
        }
        if (m.sentido === 'dado' || m.sentido === 'devolucion') return [L(m.prestamo, monto), L(m.medio, 0, monto)];
        return [L(m.medio, monto), L(m.prestamo, 0, monto)];
      }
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
    // Devolución: el gasto quedó al Haber (o el ingreso al Debe). Se lee con monto negativo, como se cargó.
    if (tipo === 'gasto' && d[0] && tipoDe(d[0].cuenta) !== 'gasto' && h[0] && tipoDe(h[0].cuenta) === 'gasto') {
      return Object.assign(m, { monto: -total, categoria: h[0].cuenta, medio: d[0].cuenta, devolucion: true });
    }
    if (tipo === 'ingreso' && d[0] && tipoDe(d[0].cuenta) === 'ingreso') {
      return Object.assign(m, { monto: -total, categoria: d[0].cuenta, medio: h[0] && h[0].cuenta, devolucion: true });
    }
    if (tipo === 'gasto') {
      Object.assign(m, { categoria: d[0] && d[0].cuenta, medio: h[0] && h[0].cuenta });
      // Factura compartida (2.31.0): además de la categoría va al Debe la parte de otra persona (un crédito en su cuenta
      // corriente). El gasto propio es solo la categoría; lo compartido se informa aparte.
      const propias = d.filter((l) => tipoDe(l.cuenta) === 'gasto');
      const ajenas = d.filter((l) => tipoDe(l.cuenta) !== 'gasto');
      if (propias.length && ajenas.length) {
        Object.assign(m, { categoria: propias[0].cuenta, monto: pesos(propias.reduce((s, l) => s + centavos(l.debe), 0)),
          compartido: pesos(ajenas.reduce((s, l) => s + centavos(l.debe), 0)), cuentaCompartida: ajenas[0].cuenta });
      }
    }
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
      const lp = (esPrestamo && d.find((l) => esPrestamo(l.cuenta))) || null;
      const cd = lp ? lp.cuenta : d[0] && d[0].cuenta;
      const ch = h[0] && h[0].cuenta;
      if (esPrestamo && esPrestamo(cd)) {
        Object.assign(m, { prestamo: cd, medio: ch, sentido: tipoDe(cd) === 'activo' ? 'dado' : 'devolucion' });
        const imp = d.filter((l) => l !== lp);
        if (imp.length) {
          Object.assign(m, { monto: pesos(centavos(lp.debe)), impuestos: pesos(imp.reduce((s, l) => s + centavos(l.debe), 0)), cuentaImpuestos: imp[0].cuenta });
        }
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

  /**
   * Arqueo de una cuenta en moneda extranjera (2.72.0): la diferencia se cuenta en la moneda y se lleva a pesos.
   *   - Faltante: sale al costo de libros (saldo en pesos ÷ saldo en la moneda), así lo que queda conserva su costo; si no queda nada, sale todo.
   *   - Sobrante: entra a la cotización del día.
   * saldo y real van en la moneda; libros, en pesos. La diferencia de cambio la sigue haciendo la revaluación.
   */
  function lineasArqueoMoneda(cuenta, moneda, saldo, libros, real, cotizacion) {
    const dif = centavos(real) - centavos(saldo);
    if (!dif) return [];
    const costo = Number(saldo) > 0 && Number(libros) > 0 ? Number(libros) / Number(saldo) : 0;
    const cot = dif < 0 ? costo || Number(cotizacion) || 0 : Number(cotizacion) || costo;
    if (!(cot > 0)) throw new Error(`Falta la cotización de ${moneda}`);
    const orig = pesos(Math.abs(dif));
    const enPesos = dif < 0 && !centavos(real) && costo ? pesos(centavos(libros)) : pesos(Math.round(orig * cot * 100));
    const extra = { moneda, montoOrig: orig, cotizacion: Math.round(cot * 10000) / 10000 };
    if (dif > 0) return [Object.assign({ cuenta, debe: enPesos, haber: 0 }, extra), { cuenta: ARQUEO_SOBRANTE, debe: 0, haber: enPesos }];
    return [{ cuenta: ARQUEO_FALTANTE, debe: enPesos, haber: 0 }, Object.assign({ cuenta, debe: 0, haber: enPesos }, extra)];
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

  /** Sumas del Debe y del Haber de una cuenta (y sus hijas) hasta un mes inclusive, para el balance de sumas y saldos. */
  function sumasHasta(resumen, codigo, mes) {
    let d = 0;
    let h = 0;
    Object.keys(resumen).forEach((c) => {
      if (c !== codigo && !c.startsWith(codigo + '.')) return;
      Object.keys(resumen[c]).forEach((m) => { if (m <= mes) { d += centavos(resumen[c][m][0]); h += centavos(resumen[c][m][1]); } });
    });
    return { debe: pesos(d), haber: pesos(h) };
  }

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
    // Resultados todavía no refundidos de los meses anteriores. Con el ejercicio anterior cerrado, la refundición
    // (clave 'AAAA-12~') deja las cuentas de resultado en cero y lo de antes queda en el patrimonio (3.x).
    const anteriores = pesos(centavos(resultadoHasta(resumen, mes)) - centavos(resultadoMes));
    const iniciales = saldoHasta(resumen, '3.1', mes);
    return {
      activo, pasivo,
      neto: pesos(centavos(activo) - centavos(pasivo)),
      inicial, iniciales, noAsignados: pesos(centavos(inicial) - centavos(iniciales)), anteriores, resultadoMes,
      cuadra: centavos(activo) - centavos(pasivo) === centavos(inicial) + centavos(anteriores) + centavos(resultadoMes),
    };
  }

  /** Parte no corriente de un saldo (2.76.0): lo que vence después de `limite` (12 meses desde la fecha), sin pasar del saldo. `partes` = [{ vence, monto }]. */
  function noCorriente(saldo, partes, limite) {
    const lejos = (partes || []).filter((p) => p.vence && p.vence > limite).reduce((s, p) => s + centavos(p.monto), 0);
    return pesos(Math.max(0, Math.min(centavos(saldo), lejos)));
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
    // Saldo inicial: todo lo anterior al mes, también el cierre del ejercicio anterior (clave 'AAAA-12~'): en enero de
    // un ejercicio cerrado arranca en cero y la apertura aparece como primer movimiento.
    let d0 = 0;
    let h0 = 0;
    Object.keys(resumen).forEach((c) => {
      if (c !== codigo && !c.startsWith(codigo + '.')) return;
      Object.keys(resumen[c]).forEach((m) => { if (m < mes) { d0 += centavos(resumen[c][m][0]); h0 += centavos(resumen[c][m][1]); } });
    });
    const inicial = saldoNatural(codigo, pesos(d0), pesos(h0));
    let saldo = centavos(inicial);
    const orden = (a, b) => (a.nro && b.nro ? a.nro - b.nro : a.numero - b.numero);
    const movs = lineasMes
      .filter((l) => l.cuenta === codigo)
      .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : orden(a, b) || a.linea - b.linea))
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
      if (!porId.has(l.id)) porId.set(l.id, { id: l.id, numero: l.numero, nro: l.nro, fecha: l.fecha, concepto: l.concepto, tipo: l.tipo,
        cuotas: l.cuotas, notas: l.notas, usuario: l.usuario, origen: l.origen, lineas: [] });
      porId.get(l.id).lineas.push(l);
    });
    const r = [...porId.values()];
    r.forEach((a) => a.lineas.sort((x, y) => x.linea - y.linea));
    return r.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : (b.numero || 1e9) - (a.numero || 1e9)));
  }

  /**
   * Movimientos que podrían ser el mismo que se está por cargar (2.73.0). Mismo tipo e importe, y además:
   *   - la misma fecha, con el mismo concepto o las mismas cuentas; o
   *   - hasta 3 días de diferencia, si lo cargó la otra persona (los dos anotan la misma compra).
   * Lo que cargó la misma persona otro día no se avisa: el colectivo o el café se repiten de verdad.
   */
  function posiblesRepetidos(asientos, datos, yo) {
    const limpio = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const total = (x) => x.lineas.reduce((s, l) => s + centavos(l.debe), 0);
    const forma = (x) => x.lineas.map((l) => (centavos(l.debe) ? 'D' : 'H') + l.cuenta).sort().join('|');
    const dias = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
    return asientos.filter((a) => {
      if (a.id === datos.id || a.tipo !== datos.tipo || total(a) !== total(datos)) return false;
      if (limpio(a.concepto) !== limpio(datos.concepto) && forma(a) !== forma(datos)) return false;
      return a.fecha === datos.fecha || (!!a.usuario && !!yo && limpio(a.usuario) !== limpio(yo) && dias(a.fecha, datos.fecha) <= 3);
    });
  }

  // ───────────── Tarjetas: resúmenes, vencimientos y cuotas ─────────────
  // La contabilidad no cambia: la compra va completa en la fecha de compra (el gasto cuenta ese mes).
  // Esto solo calcula en qué resumen cae cada compra (o cada cuota) y cuándo vence, para saber qué hay que pagar.

  const diasDelMes = (mes) => { const [a, m] = mes.split('-').map(Number); return new Date(a, m, 0).getDate(); };

  /** Fecha AAAA-MM-DD del día `dia` de `mes`, recortado al último día (cierre 31 en febrero = 28 o 29). */
  function fechaDia(mes, dia) {
    const d = Math.min(Math.max(1, Number(dia) || diasDelMes(mes)), diasDelMes(mes));
    return `${mes}-${String(d).padStart(2, '0')}`;
  }

  /** Mes del resumen en el que entra una compra: hasta el día de cierre, el de ese mes; después, el siguiente. */
  function mesResumen(fecha, cierre) {
    const mes = fecha.slice(0, 7);
    if (!Number(cierre)) return mes;
    return fecha <= fechaDia(mes, cierre) ? mes : mesSiguiente(mes);
  }

  /** Vencimiento del resumen que cierra en `mes`: si el día de vencimiento es mayor al de cierre, ese mes; si no, el siguiente. */
  function vencimientoResumen(mes, cierre, vence) {
    if (!Number(vence)) return '';
    const cierraDia = Number(cierre) || diasDelMes(mes);
    return fechaDia(Number(vence) > cierraDia ? mes : mesSiguiente(mes), vence);
  }

  /**
   * Fechas de un resumen: las reales si se cargaron (t.fechas[mes] = { cierre, vencimiento } en AAAA-MM-DD);
   * si no, las estimadas con el día fijo de la tarjeta. Devuelve { cierre, vence, cierreEstimado, venceEstimado }.
   */
  function fechasResumen(t, mes) {
    const f = (t.fechas || {})[mes] || {};
    return {
      cierre: f.cierre || fechaDia(mes, t.cierre),
      vence: f.vencimiento || vencimientoResumen(mes, t.cierre, t.vencimiento),
      cierreEstimado: !f.cierre, venceEstimado: !f.vencimiento,
    };
  }

  /**
   * Resumen en el que entra una compra, con las fechas reales de cierre cuando están cargadas:
   * el primer resumen (desde el del mes anterior) que cierra en la fecha de la compra o después.
   */
  function mesResumenDe(fecha, t) {
    if (!Number(t.cierre) && !Object.keys(t.fechas || {}).length) return fecha.slice(0, 7);
    let m = mesAnterior(fecha.slice(0, 7));
    for (let i = 0; i < 4; i++) {
      if (fecha <= fechasResumen(t, m).cierre) return m;
      m = mesSiguiente(m);
    }
    return m;
  }

  /**
   * Cuotas escritas en el movimiento: "6", "1 de 6" o "3/6" → la compra se reparte en 6 resúmenes.
   * (Pendiente de definir con la usuaria si "3/6" tiene que significar otra cosa.)
   * Devuelve { n: en cuántos resúmenes se reparte, etiqueta: '' }.
   */
  /** Saldo inicial de una tarjeta repartido por resumen (2.23.0): la línea lleva en cuotas "resumen AAAA-MM"
   *  (mes de cierre) y va entera a ese resumen. Devuelve el mes o ''. */
  const resumenFijo = (txt) => { const m = String(txt || '').match(/^resumen (\d{4}-\d{2})$/); return m ? m[1] : ''; };

  function cuotasDe(txt) {
    if (resumenFijo(txt)) return { n: 1, etiqueta: '' };
    const s = String(txt || '').trim();
    const m = s.match(/(\d+)\s*(?:de|\/)\s*(\d+)/i) || s.match(/(\d+)/);
    const n = m ? Number(m[2] || m[1]) : 1;
    return { n: Math.min(Math.max(1, n || 1), 60), etiqueta: '' };
  }

  /** En cuántos resúmenes se reparte el movimiento (ver cuotasDe). */
  const cantidadCuotas = (txt) => cuotasDe(txt).n;

  /**
   * Resúmenes de una tarjeta.
   * t = { cierre, vencimiento, lineas: [{ id, fecha, concepto, debe, haber, cuotas }], saldoAnterior, desde, hoy }
   * - Cada línea al Haber es un cargo (compra); si tiene cuotas, se reparte en los resúmenes siguientes.
   * - Cada línea al Debe es un pago (o una devolución) y cancela los resúmenes más viejos primero.
   * - `saldoAnterior`: lo que se debía antes de `desde` (la app lo calcula con el resumen por mes).
   * Devuelve { resumenes: [{ mes, cierre, vence, total, pagado, pendiente, estado, items }], aFavor, deuda }.
   * La suma de lo pendiente es siempre igual a lo que se debe en la tarjeta (si no hay saldo a favor).
   */
  function resumenesTarjeta(t) {
    const hoyF = t.hoy;
    const porMes = {};
    const resumenDe = (mes) => {
      if (!porMes[mes]) {
        const f = fechasResumen(t, mes);
        porMes[mes] = { mes, cierre: f.cierre, vence: f.vence, cierreEstimado: f.cierreEstimado, venceEstimado: f.venceEstimado, total: 0, items: [] };
      }
      return porMes[mes];
    };
    let pagos = 0;
    const anterior = centavos(t.saldoAnterior);
    if (anterior > 0 && t.desde) {
      const r = resumenDe(mesResumenDe(t.desde, t));
      r.total += anterior;
      r.items.push({ fecha: t.desde, concepto: 'Saldo anterior', cuota: '', monto: pesos(anterior) });
    } else if (anterior < 0) pagos += -anterior;
    (t.lineas || []).slice().sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0)).forEach((l) => {
      const credito = centavos(l.debe);
      // Una devolución o reintegro (no un pago del resumen) se descuenta del resumen de su fecha.
      if (credito && l.tipo && l.tipo !== 'pago_tarjeta') {
        const r = resumenDe(mesResumenDe(l.fecha, t));
        r.total -= credito;
        r.items.push({ id: l.id, fecha: l.fecha, concepto: l.concepto, cuota: cuotasDe(l.cuotas).etiqueta, monto: pesos(-credito), devolucion: true });
        return;
      }
      pagos += credito;
      const cargo = centavos(l.haber);
      if (!cargo) return;
      const { n, etiqueta } = cuotasDe(l.cuotas);
      const base = Math.floor(cargo / n);
      let mes = resumenFijo(l.cuotas) || mesResumenDe(l.fecha, t);
      for (let i = 0; i < n; i++) {
        const parte = i === 0 ? cargo - base * (n - 1) : base;
        const r = resumenDe(mes);
        r.total += parte;
        r.items.push({ id: l.id, fecha: l.fecha, concepto: l.concepto, cuota: n > 1 ? `${i + 1}/${n}` : etiqueta, monto: pesos(parte) });
        mes = mesSiguiente(mes);
      }
    });
    const lista = Object.keys(porMes).sort().map((k) => porMes[k]);
    // Si las devoluciones dejaron un resumen en negativo, ese saldo a favor se usa como un pago.
    lista.forEach((r) => { if (r.total < 0) { pagos += -r.total; r.total = 0; } });
    lista.forEach((r) => {
      const pagado = Math.min(pagos, r.total);
      pagos -= pagado;
      const pendiente = r.total - pagado;
      r.estado = !pendiente ? 'pagado'
        : r.vence && hoyF > r.vence ? 'vencido'
          : hoyF > r.cierre ? 'a pagar'
            : mesResumenDe(hoyF, t) === r.mes ? 'abierto' : 'futuro';
      r.total = pesos(r.total);
      r.pagado = pesos(pagado);
      r.pendiente = pesos(pendiente);
    });
    const deuda = pesos(lista.reduce((s, r) => s + centavos(r.pendiente), 0));
    return { resumenes: lista, aFavor: pesos(pagos), deuda };
  }

  /**
   * Vista "por cuota" del Balance (no cambia ningún asiento): cada compra con tarjeta en N cuotas se saca del mes de
   * la compra y se reparte en los N resúmenes, desde el que le toca por la fecha (como resumenesTarjeta); cada cuota
   * cuenta en el mes del vencimiento de su resumen (cuando se paga).
   * compras = [{ fecha, cuotas, gastos: [[cuentaGasto, monto]], t: { cierre, vencimiento, fechas } }].
   * Devuelve { cuentaGasto: { 'AAAA-MM': centavos } } con lo que hay que sumar (o restar) a cada mes.
   */
  function gastosPorCuota(compras) {
    const d = {};
    const sumar = (cuenta, mes, c) => { const x = (d[cuenta] = d[cuenta] || {}); x[mes] = (x[mes] || 0) + c; };
    (compras || []).forEach((k) => {
      const n = cuotasDe(k.cuotas).n;
      if (n < 2) return;
      const mesCompra = k.fecha.slice(0, 7);
      const desde = mesResumenDe(k.fecha, k.t || {});
      (k.gastos || []).forEach(([cuenta, monto]) => {
        const total = centavos(monto);
        if (!total) return;
        sumar(cuenta, mesCompra, -total);
        const base = Math.floor(total / n);
        let mes = desde;
        for (let i = 0; i < n; i++) {
          // Cada cuota cuenta el mes en que se paga: el del vencimiento de su resumen (si no se sabe, el del resumen).
          const vence = (fechasResumen(k.t || {}, mes).vence || '').slice(0, 7);
          sumar(cuenta, /^\d{4}-\d{2}$/.test(vence) ? vence : mes, i === 0 ? total - base * (n - 1) : base);
          mes = mesSiguiente(mes);
        }
      });
    });
    return d;
  }

  // ───────────── Presupuesto contra real ─────────────

  /**
   * Presupuesto contra real de un mes, por rubro (segundo nivel) y sus categorías.
   * cuentas: plan de cuentas; resumen: el del script; montos: { cuenta: monto } del mes; raiz: '5' (gastos) o '4' (ingresos).
   * El presupuesto de un rubro es el suyo si lo tiene; si no, la suma de lo presupuestado en sus categorías.
   * Devuelve { filas: [{ codigo, nombre, presupuesto, real, diferencia, uso, hijas: [...] }], total: {...} }.
   * `diferencia` = presupuesto − real (positiva: queda margen en gastos). `uso` = real / presupuesto (0 si no hay presupuesto).
   */
  function presupuestoVsReal(cuentas, resumen, montos, mes, raiz) {
    const r = raiz || '5';
    const ordenar = (lista) => lista.slice().sort((a, b) => (a.orden || 0) - (b.orden || 0) || a.codigo.localeCompare(b.codigo, 'es', { numeric: true }));
    const fila = (c, presupuesto) => {
      const real = saldoDelMes(resumen, c.codigo, mes);
      return { codigo: c.codigo, nombre: c.nombre, presupuesto: pesos(presupuesto), real,
        diferencia: pesos(presupuesto - centavos(real)), uso: presupuesto ? centavos(real) / presupuesto : 0 };
    };
    const filas = ordenar(cuentas.filter((c) => c.padre === r && c.codigo !== r + '.9')).map((rub) => {
      const hijas = ordenar(cuentas.filter((c) => c.padre === rub.codigo))
        .map((c) => fila(c, centavos(montos[c.codigo])))
        .filter((h) => h.presupuesto || h.real);
      const propio = centavos(montos[rub.codigo]);
      const sumaHijas = hijas.reduce((s, h) => s + centavos(h.presupuesto), 0);
      return Object.assign(fila(rub, propio || sumaHijas), { hijas, propio: !!propio });
    }).filter((f) => f.presupuesto || f.real);
    const p = filas.reduce((s, f) => s + centavos(f.presupuesto), 0);
    const real = filas.reduce((s, f) => s + centavos(f.real), 0);
    // El total de "real" incluye solo rubros (sin las diferencias de arqueo, que no se presupuestan).
    return { filas, total: { presupuesto: pesos(p), real: pesos(real), diferencia: pesos(p - real), uso: p ? real / p : 0 } };
  }

  // ───────────── Moneda extranjera ─────────────
  // La partida doble siempre se hace en pesos. En las líneas de cuentas en otra moneda se guarda además
  // el monto en esa moneda (`montoOrig`) y la cotización usada, para saber cuántos dólares o euros hay.

  /** Pesos = monto en moneda × cotización, redondeado al centavo. */
  const aPesos = (montoOrig, cotizacion) => pesos(Math.round((Number(montoOrig) || 0) * (Number(cotizacion) || 0) * 100));

  /**
   * Marca las líneas de cuentas en moneda extranjera. monedaDe(cuenta) → '' | 'USD' | 'EUR'.
   * Devuelve las mismas líneas con { moneda, montoOrig, cotizacion } en las que correspondan.
   * Si hay cuentas de dos monedas extranjeras distintas en el mismo asiento, avisa (hay que hacerlo en dos pasos).
   */
  function anotarMoneda(lineas, monedaDe, montoOrig, cotizacion) {
    const monedas = [...new Set(lineas.map((l) => monedaDe(l.cuenta)).filter(Boolean))];
    if (monedas.length > 1) throw new Error('No se pueden mezclar dos monedas extranjeras en un mismo movimiento: pasalo primero a pesos.');
    if (!monedas.length) return lineas;
    if (!(Number(montoOrig) > 0) || !(Number(cotizacion) > 0)) throw new Error(`Falta el monto en ${monedas[0]} o la cotización`);
    return lineas.map((l) => (monedaDe(l.cuenta)
      ? Object.assign({}, l, { moneda: monedas[0], montoOrig: pesos(centavos(montoOrig)), cotizacion: Number(cotizacion) })
      : l));
  }

  /**
   * Cotización a usar: tipo = 'oficial' (Banco Nación, por defecto), 'bolsa' (MEP), 'blue' o 'manual'; lado = 'compra' o 'venta'.
   * El euro solo tiene la oficial en la fuente: para el euro se usa esa (o la manual).
   * Devuelve { valor, tipo, fecha } o null si no hay dato.
   */
  function cotizacionDe(cotizaciones, config, moneda, lado) {
    const tipo = (config && config.cotizacion) || 'oficial';
    if (tipo === 'manual') {
      const v = Number(((config && config.manual) || {})[moneda]);
      return v > 0 ? { valor: v, tipo: 'manual', fecha: config.manual.fecha || '' } : null;
    }
    const tabla = (cotizaciones || {})[moneda] || {};
    const c = tabla[tipo] || tabla.oficial;
    if (!c) return null;
    const v = Number(c[lado || 'compra']) || Number(c.venta) || Number(c.compra);
    return v > 0 ? { valor: v, tipo: tabla[tipo] ? tipo : 'oficial', fecha: (cotizaciones && cotizaciones.fecha) || '' } : null;
  }

  /**
   * Revaluación de cuentas en moneda extranjera (diferencia de cambio, contabilidad clásica).
   * cuentas: [{ codigo, saldoMoneda, libros }] con `libros` = saldo natural en pesos registrado hasta la fecha.
   * cot(moneda) → cotización; monedaDe(codigo) → 'USD' | 'EUR'. ganancia / perdida: cuentas de 4.x y 5.x.
   * Activo que vale más (o pasivo que se debe menos) → ganancia; al revés → pérdida.
   * Devuelve { lineas, detalle: [{ codigo, saldoMoneda, libros, valor, diferencia }] } (líneas en pesos, balanceadas).
   */
  function lineasRevaluacion(cuentas, cot, monedaDe, ganancia, perdida) {
    const lineas = [];
    const detalle = [];
    let gan = 0;
    let per = 0;
    cuentas.forEach((c) => {
      const valor = aPesos(c.saldoMoneda, cot(monedaDe(c.codigo)));
      const dif = centavos(valor) - centavos(c.libros);
      detalle.push({ codigo: c.codigo, saldoMoneda: c.saldoMoneda, libros: pesos(centavos(c.libros)), valor, diferencia: pesos(dif) });
      if (!dif) return;
      const activo = tipoDe(c.codigo) === 'activo';
      // En el activo el saldo crece por el Debe; en el pasivo, por el Haber.
      const alDebe = activo ? dif > 0 : dif < 0;
      lineas.push({ cuenta: c.codigo, debe: alDebe ? pesos(Math.abs(dif)) : 0, haber: alDebe ? 0 : pesos(Math.abs(dif)) });
      const esGanancia = activo ? dif > 0 : dif < 0;
      if (esGanancia) gan += Math.abs(dif); else per += Math.abs(dif);
    });
    // Ganancias y pérdidas se compensan: queda una sola línea de resultado (o ninguna si se anulan).
    const neto = gan - per;
    if (neto > 0) lineas.push({ cuenta: ganancia, debe: 0, haber: pesos(neto) });
    if (neto < 0) lineas.push({ cuenta: perdida, debe: pesos(-neto), haber: 0 });
    return { lineas, detalle };
  }

  // ───────────── Inversiones ─────────────
  // Plazos fijos, fondos y acciones son cuentas de activo (uso = inversion). Lo que se pone o se saca va por
  // Transferencia; los intereses cobrados, por Ingreso a la inversión; los cambios de valor de mercado, con un
  // ajuste contra "Resultados de inversiones" (ganancia en 4, pérdida en 5).

  /**
   * Rendimiento de una inversión: { saldo (valor en libros, en pesos), aportes, retiros } →
   * { aportado (aportes − retiros), resultado (saldo − aportado), porcentaje (resultado / aportado, o null) }.
   */
  function rendimientoInversion(x) {
    const aportado = centavos(x.aportes) - centavos(x.retiros);
    const resultado = centavos(x.saldo) - aportado;
    return { aportado: pesos(aportado), resultado: pesos(resultado), porcentaje: aportado > 0 ? resultado / aportado : null };
  }

  /** Ajuste para llevar una inversión de su valor en libros al valor actual: contra ganancia (4.x) o pérdida (5.x). */
  function lineasValuacion(cuenta, libros, valor, ganancia, perdida) {
    const dif = centavos(valor) - centavos(libros);
    if (!dif) return [];
    if (dif > 0) return [{ cuenta, debe: pesos(dif), haber: 0 }, { cuenta: ganancia, debe: 0, haber: pesos(dif) }];
    return [{ cuenta: perdida, debe: pesos(-dif), haber: 0 }, { cuenta, debe: 0, haber: pesos(-dif) }];
  }

  /**
   * Venta, entrega en parte de pago o baja de un bien de uso (2.74.0). Sale el bien por su valor de origen (H) y su amortización acumulada (D);
   * entra lo recibido (D). La diferencia contra el valor residual (origen − amortización) va a resultados: ganancia (4.x, H) o pérdida (5.x, D).
   */
  function lineasBajaBien({ bien, origen, reg, acumulada, destino, recibido, ganancia, perdida }) {
    const o = centavos(origen);
    const a = reg ? Math.max(0, centavos(acumulada)) : 0;
    const r = centavos(recibido);
    const dif = r - (o - a);
    const ls = [];
    if (r) ls.push({ cuenta: destino, debe: pesos(r), haber: 0 });
    if (a) ls.push({ cuenta: reg, debe: pesos(a), haber: 0 });
    if (dif < 0) ls.push({ cuenta: perdida, debe: pesos(-dif), haber: 0 });
    ls.push({ cuenta: bien, debe: 0, haber: pesos(o) });
    if (dif > 0) ls.push({ cuenta: ganancia, debe: 0, haber: pesos(dif) });
    return ls;
  }

  // ───────────── Inflación ─────────────
  // Índice de precios (IPC del INDEC, nivel general nacional) por mes. Los meses sin dato oficial todavía
  // se pueden completar a mano con la inflación mensual en %.

  /**
   * Índices por mes { 'AAAA-MM': índice }: los oficiales y, después del último oficial, los que salen de
   * aplicar en cadena la inflación manual { 'AAAA-MM': porcentaje } (meses seguidos).
   */
  function indicesIPC(oficial, manual) {
    const idx = Object.assign({}, oficial || {});
    const meses = Object.keys(idx).sort();
    let ultimo = meses[meses.length - 1];
    if (!ultimo) return idx;
    for (let m = mesSiguiente(ultimo); manual && manual[m] !== undefined && manual[m] !== ''; m = mesSiguiente(m)) {
      idx[m] = idx[ultimo] * (1 + Number(manual[m]) / 100);
      ultimo = m;
    }
    return idx;
  }

  /** Inflación de un mes contra el anterior (0,025 = 2,5 %), o null si falta algún índice. */
  function inflacionMensual(idx, mes) {
    const a = idx[mes];
    const b = idx[mesAnterior(mes)];
    return a && b ? a / b - 1 : null;
  }

  /** Inflación entre dos meses (de `desde` a `hasta`), o null si falta algún índice. */
  function inflacionEntre(idx, desde, hasta) {
    return idx[desde] && idx[hasta] ? idx[hasta] / idx[desde] - 1 : null;
  }

  /** Monto de `mes` expresado en pesos de `base` (pesos constantes). null si falta algún índice. */
  function enPesosDe(monto, mes, base, idx) {
    if (!idx[mes] || !idx[base]) return null;
    return pesos(Math.round(centavos(monto) * idx[base] / idx[mes]));
  }

  /**
   * Variación real entre dos montos de meses distintos, descontada la inflación del período.
   * (1 + nominal) / (1 + inflación) − 1. null si no hay índices o el monto anterior es 0.
   */
  function variacionReal(actual, mesActual, anterior, mesAnterior_, idx) {
    const nom = variacion(actual, anterior);
    const inf = inflacionEntre(idx, mesAnterior_, mesActual);
    if (nom === null || inf === null) return null;
    return (1 + nom) / (1 + inf) - 1;
  }

  // ───────────── Comparaciones ─────────────

  /** El mismo mes del año anterior: '2026-12' → '2025-12'. */
  function mesAnioAnterior(mes) {
    const [a, m] = mes.split('-');
    return `${Number(a) - 1}-${m}`;
  }

  /** Variación relativa (0,25 = +25 %). null si antes no hubo nada (no se puede comparar). */
  function variacion(actual, anterior) {
    const a = centavos(anterior);
    return a ? (centavos(actual) - a) / a : null;
  }

  /**
   * Este mes contra el mismo mes del año anterior, por rubro de ingreso y de gasto, más los totales.
   * Devuelve { mes, anterior, ingresos: [filas], gastos: [filas], totales: { ingresos, gastos, resultado } };
   * cada fila/total es { codigo, nombre, actual, anterior, variacion }.
   */
  function comparacionAnual(cuentas, resumen, mes) {
    const ant = mesAnioAnterior(mes);
    const ordenar = (lista) => lista.slice().sort((a, b) => (a.orden || 0) - (b.orden || 0) || a.codigo.localeCompare(b.codigo, 'es', { numeric: true }));
    const fila = (codigo, nombre, f) => {
      const actual = f ? f(mes) : saldoDelMes(resumen, codigo, mes);
      const anterior = f ? f(ant) : saldoDelMes(resumen, codigo, ant);
      return { codigo, nombre, actual, anterior, variacion: variacion(actual, anterior) };
    };
    const rubros = (r) => ordenar(cuentas.filter((c) => c.padre === r && c.codigo !== r + '.9'))
      .map((c) => fila(c.codigo, c.nombre)).filter((x) => x.actual || x.anterior);
    return {
      mes, anterior: ant,
      ingresos: rubros('4'), gastos: rubros('5'),
      totales: {
        ingresos: fila('4', 'Ingresos'), gastos: fila('5', 'Gastos'),
        resultado: fila('', 'Resultado', (m) => resultado(resumen, m)),
      },
    };
  }

  /**
   * Gastos fijos contra variables en un mes. Una cuenta de gasto es fija si ella o su rubro tienen fijo = 'si'.
   * Devuelve { fijos, variables, total, detalle: [{ codigo, nombre, monto }] } (detalle = cuentas fijas con gasto).
   */
  function fijosVariables(cuentas, resumen, mes) {
    const porCodigo = {};
    cuentas.forEach((c) => { porCodigo[c.codigo] = c; });
    const esFija = (cod) => {
      for (let x = cod; x && x.includes('.'); x = padreDe(x)) if (porCodigo[x] && porCodigo[x].fijo === 'si') return true;
      return false;
    };
    const hojas = cuentas.filter((c) => tipoDe(c.codigo) === 'gasto' && c.codigo.includes('.') && !cuentas.some((h) => h.padre === c.codigo));
    let fijos = 0;
    let variables = 0;
    const detalle = [];
    const detalleVariables = [];
    hojas.forEach((c) => {
      const v = centavos(saldoDelMes(resumen, c.codigo, mes));
      if (!v) return;
      const fila = { codigo: c.codigo, nombre: c.nombre, monto: pesos(v) };
      if (esFija(c.codigo)) { fijos += v; detalle.push(fila); } else { variables += v; detalleVariables.push(fila); }
    });
    // Lo cargado directamente en un rubro sin categorías también cuenta (ya está en `hojas` si no tiene hijas).
    detalle.sort((a, b) => b.monto - a.monto);
    detalleVariables.sort((a, b) => b.monto - a.monto);
    return { fijos: pesos(fijos), variables: pesos(variables), total: pesos(fijos + variables), detalle, detalleVariables };
  }

  /** Montos de presupuesto de un mes: { cuenta: monto }, a partir de la lista que manda el script. */
  function presupuestoDelMes(lista, mes) {
    const m = {};
    (lista || []).forEach((x) => { if (x.mes === mes && centavos(x.monto)) m[x.cuenta] = pesos(centavos(x.monto)); });
    return m;
  }

  /**
   * Cronograma de un préstamo con solo el total de cada cuota: separa capital e intereses como el sistema francés.
   * Busca la tasa mensual que hace que las cuotas, descontadas, sumen lo prestado; cada cuota paga primero el interés
   * sobre lo que se debe y el resto es capital. La última ajusta los centavos para que el capital sume exacto.
   * Devuelve [{ cuota, monto, capital, interes, saldo }] (saldo = capital que queda después de pagarla).
   */
  function amortizacion(principal, montos) {
    const P = centavos(principal);
    const ms = (montos || []).map(centavos);
    if (!P || !ms.length) return [];
    const vp = (r) => ms.reduce((s, m, i) => s + m / Math.pow(1 + r, i + 1), 0);
    let r = 0;
    if (ms.reduce((s, m) => s + m, 0) > P) {
      let lo = 0;
      let hi = 1;
      while (vp(hi) > P && hi < 64) hi *= 2;
      for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (vp(mid) > P) lo = mid; else hi = mid; }
      r = (lo + hi) / 2;
    }
    let saldo = P;
    return ms.map((m, i) => {
      const ultima = i === ms.length - 1;
      let interes = Math.round(saldo * r);
      let capital = m - interes;
      if (capital > saldo || ultima) { capital = saldo; interes = Math.max(0, m - capital); }
      if (capital < 0) { capital = 0; interes = m; }
      saldo -= capital;
      return { cuota: i + 1, monto: pesos(m), capital: pesos(capital), interes: pesos(interes), saldo: pesos(saldo) };
    });
  }

  /**
   * Próxima cuota a pagar según el capital que ya bajó: la primera cuya amortización acumulada todavía no se cubrió.
   * `pagado` = capital devuelto hasta ahora. Devuelve la fila de `amortizacion` o null si está todo pagado.
   */
  function proximaCuota(tabla, pagado) {
    const p = centavos(pagado);
    let acum = 0;
    for (const q of tabla || []) {
      acum += centavos(q.capital);
      if (acum > p + 50) return q;
    }
    return null;
  }

  const api = {
    TIPOS, CUENTA_INICIAL, ARQUEO_SOBRANTE, ARQUEO_FALTANTE,
    centavos, pesos, tipoDe, rubroDe, padreDe, saldoNatural,
    armarLineas, leerLineas, balanceado, lineasApertura, lineasArqueo, lineasArqueoMoneda, lineasBajaBien, posiblesRepetidos, noCorriente,
    movimientoMes, saldoHasta, saldoDelMes, mesAnterior, mesSiguiente, mesesHasta,
    resultado, resultadoHasta, patrimonio, balance, mayor, agrupar, sumasHasta,
    fechaDia, mesResumen, vencimientoResumen, cantidadCuotas, cuotasDe, resumenFijo, resumenesTarjeta, gastosPorCuota, fechasResumen, mesResumenDe,
    presupuestoVsReal, presupuestoDelMes,
    mesAnioAnterior, variacion, comparacionAnual, fijosVariables,
    aPesos, anotarMoneda, cotizacionDe, lineasRevaluacion, rendimientoInversion, lineasValuacion,
    indicesIPC, inflacionMensual, inflacionEntre, enPesosDe, variacionReal,
    amortizacion, proximaCuota,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.Contable = api;
})(this);
