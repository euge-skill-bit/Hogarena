'use strict';

// ───────────────────────── Asientos relacionados y circuito (2.50.0) ─────────────────────────
//
// Pedido de la usuaria (contadora): en el Libro diario, ver de un vistazo qué asientos están vinculados (la factura y su pago,
// un asiento y su anulación) y poder seguir todo el circuito. Solo se usan vínculos EXACTOS que ya guarda la planilla:
//   · factura: `asiento` (el gasto devengado) y `pagado` (el asiento del pago);
//   · anulación: el contraasiento guarda a cuál anula (`anula`) y `estado.anulados` dice quién anuló a quién.
// En la fila gris de cada asiento del Diario va un chip por vínculo ("🔗 Pago · N.º 77"); tocarlo abre el circuito completo.

/** Asientos de otros meses que se fueron trayendo para armar un circuito (mes → líneas). */
const mesesCircuito = new Map();

/** Vínculos directos de un asiento agrupado: [{ id, etiqueta }]. */
function relacionesDe(a) {
  const r = [];
  const fac = facturaDeAsiento(a.id);
  if (fac) {
    if (fac.asiento === a.id && fac.pagado) r.push({ id: fac.pagado, etiqueta: 'Pago' });
    if (fac.pagado === a.id && fac.asiento) r.push({ id: fac.asiento, etiqueta: 'Factura' });
  }
  const anulador = ((app.estado && app.estado.anulados) || {})[a.id];
  if (anulador) r.push({ id: anulador, etiqueta: 'Anulado por' });
  const original = a.lineas && a.lineas[0] && a.lineas[0].anula;
  if (original) r.push({ id: original, etiqueta: 'Anula a' });
  return r;
}

/** Busca un asiento ya cargado (mes que se mira, vista del año o meses traídos antes). Devuelve el asiento agrupado o null. */
function asientoCargado(id) {
  const fuentes = [(app.estado && app.estado.asientos) || [], (app.anio && app.anio.asientos) || [], (app.estado && app.estado.formales) || []];
  mesesCircuito.forEach((ls) => fuentes.push(ls));
  for (const f of fuentes) {
    const ls = f.filter((x) => x.id === id);
    if (ls.length) return C.agrupar(ls)[0];
  }
  return null;
}

/** Chips de la fila gris del Diario. Vacío si el asiento no tiene vínculos. */
function chipsRelacionados(a) {
  if (a.lineas.some((l) => l.pendiente)) return '';
  const rel = relacionesDe(a);
  // Una factura que todavía no se pagó no tiene otro asiento al que apuntar, pero conviene verla "abierta".
  const fac = facturaDeAsiento(a.id);
  const sinPagar = fac && fac.asiento === a.id && !fac.pagado && !a.lineas.some((l) => l.anula) && !((app.estado && app.estado.anulados) || {})[a.id];
  if (!rel.length && !sinPagar) return '';
  return ' ' + (sinPagar ? `<button type="button" class="rel-chip rel-abierto" data-rel="${esc(a.id)}" title="Ver el circuito: la factura todavía no se pagó">🔗 Factura sin pagar</button> ` : '') + rel.map((x) => {
    const o = asientoCargado(x.id);
    const n = o ? `N.º ${nroAsiento(o)}` : 'otro mes';
    return `<button type="button" class="rel-chip" data-rel="${esc(a.id)}" title="Ver el circuito completo de este asiento">🔗 ${x.etiqueta} · ${n}</button>`;
  }).join(' ');
}

const sumarMesCir = (mes, n) => {
  const [y, m] = mes.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/** Trae un asiento que no está cargado, mirando mes por mes desde `base` (alternando hacia los dos lados o en una sola dirección). */
async function traerAsiento(id, base, modo) {
  const meses = [];
  if (modo === 'atras') for (let i = 0; i <= 24; i++) meses.push(sumarMesCir(base, -i));
  else if (modo === 'adelante') for (let i = 0; i <= 24; i++) meses.push(sumarMesCir(base, i));
  else for (let i = 0; i <= 8; i++) { meses.push(sumarMesCir(base, i)); if (i) meses.push(sumarMesCir(base, -i)); }
  for (const m of meses) {
    if (m > sumarMesCir(hoyIso().slice(0, 7), 24)) continue;
    let ls = m === app.mes && app.estado ? app.estado.asientos : mesesCircuito.get(m);
    if (!ls) {
      const j = await llamar('estado', { mes: m });
      ls = j.asientos || [];
      mesesCircuito.set(m, ls);
    }
    if (ls.some((x) => x.id === id)) return asientoCargado(id);
  }
  return null;
}

/** Arma el circuito: el asiento y todos los que se vinculan con él, directa o indirectamente. */
async function armarCircuito(idInicial) {
  const inicial = asientoCargado(idInicial);
  if (!inicial) return [];
  const vistos = new Map([[inicial.id, inicial]]);
  const cola = [inicial];
  while (cola.length) {
    const a = cola.shift();
    for (const r of relacionesDe(a)) {
      if (vistos.has(r.id)) continue;
      let o = asientoCargado(r.id);
      if (!o) {
        const fac = facturaDeAsiento(a.id) || facturaDeAsiento(r.id);
        const base = fac ? String(fac.fecha || fac.vencimiento || a.fecha).slice(0, 7) : a.fecha.slice(0, 7);
        // La factura se anota con el gasto el día 1 del mes del vencimiento; el pago puede ser antes o después.
        const modo = r.etiqueta === 'Anula a' ? 'atras' : r.etiqueta === 'Anulado por' ? 'adelante' : 'ambos';
        o = await traerAsiento(r.id, r.etiqueta === 'Anula a' ? a.fecha.slice(0, 7) : base, modo);
      }
      if (o) { vistos.set(o.id, o); cola.push(o); }
    }
  }
  return [...vistos.values()].sort(compararAsientos);
}

function rolEnCircuito(a, circuito) {
  const fac = facturaDeAsiento(a.id);
  if (fac && fac.asiento === a.id) return 'Factura devengada (el gasto contra "a pagar")';
  if (fac && fac.pagado === a.id) return 'Pago de la factura';
  if (a.lineas[0] && a.lineas[0].anula) return 'Anulación (contraasiento)';
  if (((app.estado && app.estado.anulados) || {})[a.id]) return 'Asiento original, anulado después';
  return TIPOS_MOV[a.tipo] || a.tipo;
}

/** Texto del resultado del circuito: qué quedó, en una línea. */
function resultadoCircuito(circuito) {
  const lineas = [];
  const ids = circuito.map((a) => a.id);
  const fac = ids.map((i) => facturaDeAsiento(i)).find(Boolean);
  if (fac) {
    const monto = Number(fac.monto) || 0;
    const pago = fac.pagado ? circuito.find((a) => a.id === fac.pagado) : null;
    lineas.push(fac.pagado
      ? `✓ Cancelada: la deuda de ${plata(monto)} se canceló con el pago${pago ? ` N.º ${nroAsiento(pago)} del ${fechaCorta(pago.fecha)}` : ''}.`
      : `Pendiente de pago: ${plata(monto)} figuran a pagar (todavía no se pagó).`);
    if (fac.comparte && Number(fac.parte) > 0) {
      lineas.push(`Compartida: ${plata(parteAjena(monto, fac.parte))} (${formato.format(Number(fac.parte)).replace(/,00$/, '')} %) a cobrar en ${nombreCuenta(fac.comparte) || 'la cuenta corriente'}.`);
    }
  }
  const anulado = circuito.find((a) => ((app.estado && app.estado.anulados) || {})[a.id]);
  if (anulado) {
    const contra = circuito.find((a) => a.id === app.estado.anulados[anulado.id]);
    lineas.push(`El asiento N.º ${nroAsiento(anulado)} quedó anulado${contra ? ` por el N.º ${nroAsiento(contra)}` : ''}: entre los dos el efecto es $ 0,00.`);
  }
  return lineas;
}

async function abrirCircuito(id) {
  const cuerpo = $('#cir-cuerpo');
  const a0 = asientoCargado(id);
  $('#cir-titulo').textContent = a0 ? a0.concepto : 'Circuito';
  cuerpo.innerHTML = '<p class="nota">Buscando los asientos relacionados…</p>';
  if (!$('#dlg-circuito').open) $('#dlg-circuito').showModal();
  let circuito = [];
  try { circuito = await armarCircuito(id); } catch (e) { cuerpo.innerHTML = `<p class="aviso aviso-amarillo">No se pudo armar el circuito: ${esc(e.message)}</p>`; return; }
  if (!circuito.length) { cuerpo.innerHTML = '<p class="nota">No se encontraron asientos relacionados.</p>'; return; }
  const pasos = circuito.map((a, i) => {
    const ls = a.lineas.slice().sort((x, y) => (C.centavos(y.debe) > 0) - (C.centavos(x.debe) > 0));
    const filas = ls.map((l) => {
      const enHaber = C.centavos(l.haber) > 0;
      return `<tr><td class="${enHaber ? 'haber-cuenta' : ''}">${enHaber ? 'a ' : ''}${esc(l.cuenta)} ${esc(nombreCuenta(l.cuenta))}</td>
        <td class="num">${C.centavos(l.debe) ? plata(l.debe).slice(2) : ''}</td><td class="num">${C.centavos(l.haber) ? plata(l.haber).slice(2) : ''}</td></tr>`;
    }).join('');
    return `<section class="cir-paso${a.id === id ? ' actual' : ''}">
      <h3><span class="cir-n">${i + 1}</span> ${esc(rolEnCircuito(a, circuito))}</h3>
      <p class="nota">N.º ${esc(nroAsiento(a))} · ${fechaDMA(a.fecha)} · ${esc(a.concepto)}${a.notas ? ' · ' + esc(a.notas) : ''}${a.id === id ? ' · <b>el que estabas mirando</b>' : ''}</p>
      <div class="tabla-caja"><table class="tabla"><thead><tr><th>Cuenta</th><th class="num">Debe</th><th class="num">Haber</th></tr></thead><tbody>${filas}</tbody></table></div></section>`;
  }).join('');
  const res = resultadoCircuito(circuito);
  cuerpo.innerHTML = pasos + (res.length ? `<div class="cir-resultado">${res.map((t) => `<p>${esc(t)}</p>`).join('')}</div>` : '');
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-rel]');
  if (b) abrirCircuito(b.dataset.rel);
});
