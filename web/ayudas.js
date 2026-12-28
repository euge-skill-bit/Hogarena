'use strict';

// ───────────────────────── Ayuda contextual: el "?" de cada sección (2.49.0) ─────────────────────────
//
// Pedido de la usuaria: la app es compleja, así que en los lugares que más confunden hay un "?" que abre un cartelito corto
// (y, si hace falta, "Ver más en la Ayuda" lleva al tema del instructivo). Para agregar uno: sumar su texto en AYUDAS_CTX y
// su lugar en UBICACIONES_AYUDA (un selector y dónde insertarlo). Nada más.

/** Textos: título, explicación corta y el tema del instructivo (su id en instructivo.js) al que lleva "Ver más". */
const AYUDAS_CTX = {
  'planilla-modo': {
    t: 'Cargar y ordenar la planilla',
    x: 'En la PC cargás en la primera fila de la lista y editás con doble clic, como en una hoja de cálculo. En las listas, escribí unas letras y se filtran. Si preferís el formulario completo, elegí «Formulario». En el celular siempre se usa el formulario.',
    tema: 'grilla',
  },
  facturas: {
    t: 'Facturas a pagar',
    x: 'Anotá cada factura con su vencimiento: el gasto queda en ese mes y la deuda sigue pendiente hasta que tocás Pagar. Si se repite, ⧉ la anota para el resto del año.',
    tema: 'facturas',
  },
  'cuotas-mes': {
    t: 'Cuotas de este mes',
    x: 'Son las cuotas de tarjeta de los resúmenes que cierran este mes. Es solo informativo: la compra ya se cargó completa en la fecha en que se hizo.',
    tema: 'tarjetas',
  },
  recurrentes: {
    t: 'Para confirmar este mes',
    x: 'Son los movimientos que se repiten todos los meses (los atajos con día). «Cargar» completa el formulario para que lo revises: nunca se guarda solo.',
    tema: 'repiten',
  },
  'factura-compartida': {
    t: 'Factura compartida',
    x: 'Tildala cuando una parte le toca a otra persona. Tu parte queda como gasto y la suya como plata a cobrar en la cuenta corriente con esa persona. Si la paga la otra persona, elegilo en «¿Quién la paga?»: no la pagás vos, y lo que le debés se arregla en Compensaciones.',
  },
  'factura-debito': {
    t: 'Débito automático',
    x: 'Si la factura se paga sola, tildalo y elegí arriba el medio de pago donde se debita. Cuando llega el vencimiento aparece «Confirmar débito»: registra el pago con la fecha del vencimiento, sin pagarla a mano.',
  },
  'factura-varios': {
    t: 'Varios vencimientos',
    x: 'Para lo que se paga más de una vez por mes, por ejemplo las sesiones de psicología. Cada fecha que agregues crea otra factura igual; si el monto cambia, escribilo.',
  },
  reintegro: {
    t: 'Registrar el reintegro',
    x: 'Completa una Transferencia por el saldo, entre la cuenta corriente y la cuenta donde entra o de donde sale la plata, que elegís vos. No se guarda hasta que tocás Agregar. No es ingreso ni gasto: solo deja la cuenta corriente en cero. Hacelo cuando la plata ya se haya movido.',
    tema: 'compartidas',
  },
  flujo: {
    t: '¿Llegamos a fin de mes?',
    x: 'Compara la plata disponible (efectivo, bancos y billeteras) con lo que falta cobrar y lo que falta pagar este mes: facturas, resúmenes de tarjeta, cuotas de préstamos y movimientos que se repiten. Cuenta plata que entra y sale, no el resultado del mes.',
    tema: 'fondos',
  },
  tarjetas: {
    t: 'Tarjetas a pagar',
    x: 'Cada compra entra en el resumen según el día de cierre y se paga en el vencimiento; las compras en cuotas se reparten en los resúmenes siguientes. Con «Registrar pago» se completa el pago del resumen para que lo revises. Cargá las fechas reales de cada resumen para que los vencimientos sean exactos.',
    tema: 'tarjetas',
  },
  prestamos: {
    t: 'Préstamos',
    x: 'Muestra el capital que falta pagar y la próxima cuota. Cargá el cronograma una vez (vencimiento y monto de cada cuota) y la app separa capital e intereses. Si algo quedó mal cargado, «🗂 Movimientos» deja ver, editar o borrar todo y cargarlo de nuevo.',
    tema: 'prestamos',
  },
  balance: {
    t: 'Balance mensual',
    x: 'Ingresos y gastos por rubro y por mes; el resultado es ingresos menos gastos. Tocá un monto para ver sus movimientos. «Por cuota» reparte las compras en cuotas en los meses en que se pagan (no cambia la contabilidad) y «Pesos de cada mes» ajusta por inflación.',
    tema: 'balance',
  },
  presupuesto: {
    t: 'Presupuesto',
    x: 'Fijás cuánto pensás gastar por rubro cada mes y la app lo compara con lo real. «Copiar del mes anterior» ahorra tiempo. Un rubro sin monto propio suma el de sus categorías.',
    tema: 'presupuesto',
  },
  patrimonio: {
    t: 'Estado patrimonial',
    x: 'Activo menos Pasivo es el patrimonio neto: saldos iniciales más los resultados de meses anteriores más el resultado del mes. Tiene que cuadrar con el Balance; si no cuadra, hay algo mal cargado.',
    tema: 'balance',
  },
  cierre: {
    t: 'Arqueo y cierre',
    x: 'El arqueo compara el saldo real de cada cuenta con el que calcula la app y ajusta la diferencia con un asiento nuevo, sin tocar los viejos. Cerrar el mes lo bloquea (se reabre con PIN): las correcciones se hacen en un mes abierto, como ajuste o anulación.',
    tema: 'cierre',
  },
  mayor: {
    t: 'Libro mayor y conciliación',
    x: 'Son los movimientos de una sola cuenta, con el saldo que va quedando. Tildá cada línea que ya viste en el resumen del banco o de la tarjeta: lo que queda sin tildar es lo que falta cargar o está de más. «Importar extracto» lo hace automático.',
    tema: 'conciliacion',
  },
  'plan-cuentas': {
    t: 'Rubros, categorías y cuentas',
    x: 'Es el plan de cuentas, con su código contable. Activo y Pasivo (medios de pago, tarjetas, préstamos, inversiones, bienes), Ingresos y Gastos los armás vos; Patrimonio lo arma la app. Dar de baja una cuenta no borra lo cargado: solo deja de ofrecerse.',
    tema: 'plan',
  },
};

/** Dónde va cada "?": selector, clave de AYUDAS_CTX, dónde insertarlo y (opcional) texto que tiene que tener el elemento. */
const UBICACIONES_AYUDA = [
  { sel: '#modo-carga', clave: 'planilla-modo', donde: 'beforeend' },
  { sel: '#sub-apagar summary', texto: /^Facturas a pagar/, clave: 'facturas', donde: 'beforeend' },
  { sel: '#sub-apagar summary', texto: /^Cuotas de este mes/, clave: 'cuotas-mes', donde: 'beforeend' },
  { sel: '#sub-apagar summary', texto: /^Para confirmar/, clave: 'recurrentes', donde: 'beforeend' },
  { sel: '#venc-campo-comparte .check', clave: 'factura-compartida', donde: 'beforeend' },
  { sel: '#venc-campo-debito', clave: 'factura-debito', donde: 'beforeend' },
  { sel: '#venc-extra > summary', clave: 'factura-varios', donde: 'beforeend' },
  { sel: '#btn-liq-reintegro', clave: 'reintegro', donde: 'afterend' },
  { sel: '#ind-flujo-sec h2', clave: 'flujo', donde: 'beforeend' },
  { sel: '#ind-tarjetas-sec h2', clave: 'tarjetas', donde: 'beforeend' },
  { sel: '#ind-prestamos-sec h2', clave: 'prestamos', donde: 'beforeend' },
  { sel: '.balance-tabla h2', texto: /^Balance mensual/, clave: 'balance', donde: 'beforeend' },
  { sel: '#presupuesto-sec h2', clave: 'presupuesto', donde: 'beforeend' },
  { sel: '.balance-lateral h2', texto: /^Estado patrimonial/, clave: 'patrimonio', donde: 'beforeend' },
  { sel: '.balance-lateral h2', texto: /^Arqueo y cierre/, clave: 'cierre', donde: 'beforeend' },
  { sel: '#mayor-titulo', clave: 'mayor', donde: 'afterend' },
  { sel: '#aj-cuentas .tarjeta-cabeza h2', clave: 'plan-cuentas', donde: 'beforeend' },
];

function ayudaI(clave) {
  const a = AYUDAS_CTX[clave];
  return `<button type="button" class="ayuda-i" data-ayuda="${clave}" aria-label="Ayuda: ${esc(a.t)}" aria-haspopup="dialog" aria-expanded="false">?</button>`;
}

function instalarAyudasContextuales() {
  UBICACIONES_AYUDA.forEach((u) => {
    $$(u.sel).forEach((el) => {
      if (u.texto && !u.texto.test(el.textContent.trim())) return;
      const vecino = u.donde === 'afterend' ? el.nextElementSibling : el.querySelector(`.ayuda-i[data-ayuda="${u.clave}"]`);
      if (vecino && vecino.classList.contains('ayuda-i') && vecino.dataset.ayuda === u.clave) return; // ya está
      el.insertAdjacentHTML(u.donde, ayudaI(u.clave));
    });
  });
}

let ayudaAbierta = null; // el botón "?" cuyo cartelito está a la vista

function cartelAyuda() {
  let p = document.getElementById('pop-ayuda');
  if (!p) {
    p = document.createElement('div');
    p.id = 'pop-ayuda';
    p.className = 'pop-ayuda';
    p.setAttribute('role', 'dialog');
    p.tabIndex = -1;
    p.hidden = true;
    document.body.appendChild(p);
  }
  return p;
}

function cerrarAyudaCtx(devolverFoco) {
  const p = document.getElementById('pop-ayuda');
  if (!p || p.hidden) return;
  p.hidden = true;
  if (ayudaAbierta) {
    ayudaAbierta.setAttribute('aria-expanded', 'false');
    if (devolverFoco) ayudaAbierta.focus();
  }
  ayudaAbierta = null;
}

function abrirAyudaCtx(btn) {
  const a = AYUDAS_CTX[btn.dataset.ayuda];
  if (!a) return;
  if (ayudaAbierta === btn) { cerrarAyudaCtx(true); return; }
  cerrarAyudaCtx(false);
  const p = cartelAyuda();
  // Dentro de un diálogo modal el cartel tiene que ser parte del diálogo, si no queda tapado.
  const dlg = btn.closest('dialog');
  (dlg || document.body).appendChild(p);
  p.setAttribute('aria-label', a.t);
  p.innerHTML = `<strong>${esc(a.t)}</strong><p>${esc(a.x)}</p>`
    + (a.tema && !dlg ? '<button type="button" class="enlace" data-ayuda-mas>Ver más en la Ayuda ›</button>' : '')
    + '<button type="button" class="icono pop-cerrar" data-ayuda-cerrar aria-label="Cerrar la ayuda">×</button>';
  p.dataset.tema = a.tema || '';
  p.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  ayudaAbierta = btn;
  // Posición: debajo del "?" (o arriba si no entra), sin salirse de la pantalla. En el celular es una hoja desde abajo (CSS).
  p.style.top = p.style.left = '';
  if (!esCelular()) {
    const r = btn.getBoundingClientRect();
    const ancho = Math.min(360, window.innerWidth - 16);
    p.style.width = ancho + 'px';
    const alto = p.offsetHeight;
    const abajo = r.bottom + 8 + alto <= window.innerHeight - 8;
    p.style.top = Math.max(8, abajo ? r.bottom + 8 : r.top - 8 - alto) + 'px';
    p.style.left = Math.max(8, Math.min(r.left - 16, window.innerWidth - ancho - 8)) + 'px';
  } else p.style.width = '';
  p.focus({ preventScroll: true });
}

/** "Ver más": abre el instructivo en el tema que corresponde (el id del tema en instructivo.js). */
function verMasEnAyuda(tema) {
  cerrarAyudaCtx(false);
  irA('ayuda');
  irATema(tema);
}

// ───────── Expandir y contraer todo en el instructivo (un solo botón, como en el Mayor) ─────────
function actualizarBotonAyuda() {
  const b = $('#ayuda-todo');
  const algo = $$('.ay-tema').some((d) => !d.hidden && d.open);
  b.setAttribute('aria-expanded', String(algo));
  b.querySelector('.txt').textContent = algo ? 'Contraer todo' : 'Expandir todo';
}

function alternarAyudaTodo() {
  const abrir = !$$('.ay-tema').some((d) => !d.hidden && d.open);
  $$('.ay-tema').forEach((d) => { if (!d.hidden) d.open = abrir; });
  $$('.ay-preg').forEach((d) => { d.open = abrir; });
  actualizarBotonAyuda();
}

function conectarAyudas() {
  instalarAyudasContextuales();
  // Las pantallas que se dibujan después (diálogos, encabezados) se revisan cuando cambia el documento, sin repetir los "?".
  let pendiente = false;
  new MutationObserver(() => {
    if (pendiente) return;
    pendiente = true;
    requestAnimationFrame(() => { pendiente = false; instalarAyudasContextuales(); });
  }).observe(document.body, { childList: true, subtree: true });

  document.addEventListener('click', (e) => {
    const b = e.target.closest('.ayuda-i');
    if (b) { e.preventDefault(); e.stopPropagation(); abrirAyudaCtx(b); return; }
    const p = document.getElementById('pop-ayuda');
    if (!p || p.hidden) return;
    if (e.target.closest('[data-ayuda-cerrar]')) { cerrarAyudaCtx(true); return; }
    if (e.target.closest('[data-ayuda-mas]')) { verMasEnAyuda(p.dataset.tema); return; }
    if (!p.contains(e.target)) cerrarAyudaCtx(false);
  }, true);
  // Esc cierra solo el cartelito (no el diálogo que lo contiene).
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const p = document.getElementById('pop-ayuda');
    if (!p || p.hidden) return;
    e.preventDefault();
    e.stopPropagation();
    cerrarAyudaCtx(true);
  }, true);
  window.addEventListener('resize', () => cerrarAyudaCtx(false));
  window.addEventListener('scroll', () => cerrarAyudaCtx(false), true);

  $('#ayuda-todo').addEventListener('click', alternarAyudaTodo);
  // El texto del botón sigue lo que se abre o cierra a mano (toggle no sube: se escucha en la captura) y la búsqueda.
  $('#ayuda-contenido').addEventListener('toggle', actualizarBotonAyuda, true);
  $('#ayuda-buscar').addEventListener('input', actualizarBotonAyuda);
  actualizarBotonAyuda();
}

document.addEventListener('DOMContentLoaded', conectarAyudas);
