'use strict';

// ───────────────────────── Del resumen al detalle (2.69.0) ─────────────────────────
//
// Pedido de la usuaria: que lo que resume (cuadros, avisos, saldos) lleve al tocarlo a su detalle, en vez de repetir información.
// Cualquier elemento con `data-abrir="destino"` funciona solo, con clic o Enter (se escucha en `document`):
//   cuenta:X      ingresos y gastos → la Planilla filtrada por ese rubro o categoría; activo y pasivo → su Mayor
//   ingresos      la Planilla filtrada por Ingreso          tarjetas · facturas[:AAAA-MM] · cuotas[:AAAA-MM] · repetidos   Movimientos › A pagar
//   factura:ID    esa factura, resaltada, en A pagar     asiento:ID      ese movimiento, resaltado, en la Planilla
//   compensaciones                                          prestamos[:X]   Indicadores › Préstamos, abierto
//   disponible · flujo · rubros · grafico   en Indicadores   balance · presupuesto · saldos   en Balance
//   cierres       Ajustes › Cierres de mes              mes:AAAA-MM     ese mes en Indicadores, en Gastos por rubro (el gráfico)
// Al cambiar de pestaña queda arriba "‹ Volver a…", que vuelve al mismo lugar. `abre(destino)` arma los atributos.

/** Atributos de algo que lleva a su detalle. En los <button> no hace falta el rol. */
const abre = (destino, boton) => (destino ? ` data-abrir="${esc(destino)}"${boton ? '' : ' role="link" tabindex="0"'}` : '');

/** Lleva la tarjeta arriba y la resalta un momento, para que se vea adónde se llegó. */
function mostrarTarjeta(el) {
  if (!el) return;
  if (el.tagName === 'DETAILS') el.open = true;
  el.scrollIntoView({ block: 'start' });
  el.classList.remove('recien');
  void el.offsetWidth; // reinicia la animación si se toca dos veces
  el.classList.add('recien');
}

/** Va al detalle y lo deja en el historial: si es otra tarjeta de la misma pantalla, Atrás vuelve a donde se tocó. */
function abrirDetalle(destino) {
  $$('dialog[open]').forEach((d) => { d.returnValue = ''; d.close(); }); // si se tocó dentro de un cartel, se cierra
  guardarPaso();
  const antes = pasoActual();
  irAlDetalle(destino);
  if (mismaPantalla(antes, pasoActual())) anotarPaso(true);
}

/** Trae a la vista la fila a la que se llegó (queda resaltada hasta cambiar de pantalla). */
const mostrarFila = (sel) => { const tr = $(sel); if (tr) tr.scrollIntoView({ block: 'center' }); };

function irAlDetalle(destino) {
  app.filaVer = '';
  const [que, dato = ''] = destino.split(':');
  const desde = { vista: app.vista, sub: app.sub, mes: app.mes, y: window.scrollY };
  const otraVista = (vista, texto) => { if (desde.vista !== vista) { app.volverA = Object.assign(desde, { texto }); irA(vista); } };
  const enIndicadores = (sel) => { otraVista('indicadores', nombreMes(app.mes)); mostrarTarjeta($(sel)); };
  /** Va a una vista de Movimientos y deja el "Volver". */
  const enMovimientos = (sub, texto) => {
    app.anio = null;
    app.sub = sub;
    if (desde.vista !== 'movimientos' || (desde.sub === 'compensaciones' && sub !== 'compensaciones')) app.volverA = Object.assign(desde, { texto });
    irA('movimientos');
  };
  const sinFiltros = () => { app.filtros = { buscar: '', tipo: '', rubro: '', categoria: '', medio: '', quien: '' }; };

  if (que === 'cuenta') {
    const c = cuenta(dato);
    if (!c) return;
    const tipo = C.tipoDe(dato);
    if (tipo === 'gasto' || tipo === 'ingreso') {
      const rubro = rubroCod(dato);
      sinFiltros();
      app.filtros.rubro = rubro;
      if (dato !== rubro) app.filtros.categoria = dato;
      enMovimientos('planilla');
    } else {
      app.mayorCuenta = dato;
      if (app.mayorAbiertos) app.mayorAbiertos.add(dato.charAt(0));
      enMovimientos('mayor', `Mayor de ${c.nombre}, ${nombreMes(app.mes)}`);
    }
  } else if (que === 'factura') {
    const v = ((app.estado && app.estado.vencimientos) || []).find((x) => x.id === dato);
    if (!v) return;
    entrarAPagar();
    Object.assign(app.vencF, { mes: mesFactura(v), estado: '' });
    app.vencVer = v.id;
    enMovimientos('apagar', `${v.concepto}, en Facturas a pagar`);
    mostrarFila('#venc-lista tr.fila-origen');
  } else if (que === 'asiento') {
    const a = asientoPorId(dato);
    if (!a) return;
    sinFiltros();
    app.filaVer = a.id;
    enMovimientos('planilla', `${a.concepto}, en la Planilla`);
    mostrarFila('#lista-mov tr.fila-origen');
  } else if (que === 'ingresos') {
    sinFiltros();
    app.filtros.tipo = 'ingreso';
    enMovimientos('planilla');
  } else if (['tarjetas', 'facturas', 'cuotas', 'repetidos'].includes(que)) {
    if (que === 'cuotas' && dato > app.mes) cambiarMes(dato); // una cuota que vence el mes que viene se ve en ese mes
    entrarAPagar();
    if (que === 'facturas' && dato && app.vencF) app.vencF.mes = dato;
    enMovimientos('apagar', 'A pagar');
    mostrarTarjeta($({ tarjetas: '#tarjetas-sec', facturas: '#venc-sec', cuotas: '#cuotas-prest-sec', repetidos: '#recurrentes-mes' }[que]));
  } else if (que === 'compensaciones') enMovimientos('compensaciones', 'Compensaciones');
  else if (que === 'prestamos') {
    otraVista('indicadores', 'Préstamos');
    $$('#ind-prestamos .prest-tarjeta').forEach((d) => { if (!dato || d.dataset.prest === dato) d.open = true; });
    mostrarTarjeta($('#ind-prestamos-sec'));
  } else if ((que === 'disponible' || que === 'flujo') && !$('#ind-flujo-sec').hidden) {
    if (que === 'disponible') { const g = $('#ind-flujo [data-flujo="disponible"]'); if (g) g.open = true; }
    enIndicadores('#ind-flujo-sec');
  } else if (que === 'rubros') enIndicadores('#ind-rubros-sec');
  else if (que === 'mes') { if (dato !== app.mes) cambiarMes(dato); enIndicadores('#ind-rubros-sec'); }
  else if (que === 'grafico') enIndicadores('#ind-grafico-sec');
  else if (que === 'cierres') { otraVista('ajustes', 'Cierres de mes'); mostrarTarjeta($('#aj-cierres')); }
  else { // balance, presupuesto, saldos (y Disponible en un mes que no es el actual)
    otraVista('balance', `Balance de ${nombreMes(app.mes)}`);
    if (que === 'presupuesto') mostrarTarjeta($('#presupuesto-sec'));
    if (que === 'saldos' || que === 'disponible') mostrarTarjeta($('#saldos-sec'));
  }
}

/** "‹ Volver a…": la misma pantalla, el mismo mes y la misma altura de donde se salió. */
function volverDelDetalle() {
  const d = app.volverA;
  // Es lo mismo que Atrás: así el historial no se llena de idas y vueltas.
  if (d && hayPasos && history.length > 1 && !mismaPantalla(history.state, d)) { history.back(); return; }
  app.volverA = null;
  app.filtros = { buscar: '', tipo: '', rubro: '', categoria: '', medio: '', quien: '' };
  if (!d) { renderMovimientos(); return; }
  if (d.mes !== app.mes) { app.mes = d.mes; desdeCache(d.mes); cargar(); }
  app.sub = d.sub || 'planilla';
  irA(d.vista);
  window.scrollTo(0, d.y || 0);
}

function renderVolver() {
  const d = app.volverA;
  const ver = !!d && !mismaPantalla(d, { vista: app.vista, sub: app.sub });
  $('#volver-balance').hidden = !ver;
  if (!ver) return;
  $('#btn-volver-balance').textContent = `‹ Volver a ${{ balance: 'Balance', indicadores: 'Indicadores', ajustes: 'Ajustes', movimientos: d.sub === 'compensaciones' ? 'Compensaciones' : '' }[d.vista] || 'donde estabas'}`;
  $('#volver-balance-txt').textContent = d.texto || `Mostrando ${chipsTexto().join(' · ')} de ${nombreMes(app.mes)}`;
}

document.addEventListener('DOMContentLoaded', () => {
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-abrir]');
    if (!el) return;
    // Un botón, enlace o desplegable de adentro hace lo suyo; y si se está seleccionando texto, no se va a otro lado.
    const interno = e.target.closest('button, a, input, select, label, summary');
    if (interno && interno !== el && el.contains(interno)) return;
    if (String(window.getSelection())) return;
    abrirDetalle(el.dataset.abrir);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches || !e.target.matches('[data-abrir]:not(button)')) return;
    e.preventDefault();
    abrirDetalle(e.target.dataset.abrir);
  });
  $('#btn-volver-balance').addEventListener('click', volverDelDetalle);
  // Al elegir otra pestaña a mano, el "Volver" ya no tiene sentido.
  $$('[data-vista], #v-movimientos [data-sub]').forEach((b) => b.addEventListener('click', () => { app.volverA = null; app.filaVer = ''; renderVolver(); }));
});
