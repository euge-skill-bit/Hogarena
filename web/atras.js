'use strict';

// ───────────────────────── Botón Atrás (2.71.0) ─────────────────────────
//
// Pedido de la usuaria: en el celular, Atrás salía de la app. Ahora cada pantalla que se abre queda en el historial del navegador y Atrás
// (el botón o el gesto del celular, el del navegador en la PC) vuelve a la anterior, con su mes, sus filtros y la altura donde se estaba.
//   - Si hay algo abierto encima (un cartel, el formulario, el calendario), Atrás cierra eso y no cambia de pantalla.
//   - Desde la primera pantalla, Atrás sale de la app, como en cualquiera.
// Lo llaman `irA` y `renderMovimientos` (pantallas) y `abrirDetalle` (saltos dentro de la misma pantalla). `history.state` guarda el paso.

let hayPasos = false;   // ¿ya se anotó la primera pantalla?
let volviendo = false;  // se está volviendo a un paso: no anotar otro
let guardado = false;   // el paso actual ya se guardó: no volver a hacerlo con los datos de la pantalla nueva
let ignorarPaso = false; // el movimiento del historial lo hicimos nosotros

const pasoActual = () => ({ hogarena: true, vista: app.vista, sub: app.sub, mes: app.mes, y: Math.round(window.scrollY),
  filtros: Object.assign({}, app.filtros), mayor: app.mayorCuenta || '' });
const mismaPantalla = (a, b) => !!a && !!b && a.vista === b.vista && (a.vista !== 'movimientos' || a.sub === b.sub);

/** Antes de irse: anota en el paso actual cómo quedó (mes, filtros, altura), para volver igual. La pantalla del paso no cambia. */
function guardarPaso() {
  const st = history.state;
  if (guardado || !hayPasos || volviendo || !st || !st.hogarena) return;
  guardado = true;
  const p = pasoActual();
  history.replaceState(Object.assign({}, st, { mes: p.mes, y: p.y, filtros: p.filtros, mayor: p.mayor }), '');
}

/** Después de mostrar una pantalla: si es otra, suma un paso. `siempre`: también si es la misma (un salto a otra tarjeta). */
function anotarPaso(siempre) {
  if (volviendo) return;
  const p = pasoActual();
  if (!hayPasos) { hayPasos = true; history.replaceState(p, ''); return; }
  const otra = siempre || !mismaPantalla(p, history.state);
  if (otra) {
    if (!guardado) history.replaceState(Object.assign({}, history.state, { mes: p.mes, filtros: p.filtros, mayor: p.mayor }), '');
    history.pushState(p, '');
  }
  guardado = false;
}

/** Lo que está abierto encima de la pantalla, del más de arriba al de abajo: cómo se cierra. null si no hay nada. */
function cerrarLoDeArriba() {
  const ayuda = document.getElementById('pop-ayuda');
  if (ayuda && !ayuda.hidden) return () => cerrarAyudaCtx(false);
  const dialogos = $$('dialog[open]');
  if (dialogos.length) {
    const d = dialogos[dialogos.length - 1];
    // Como Esc: respeta los que no se pueden cerrar todavía (pedir el nombre la primera vez).
    return () => { if (d.dispatchEvent(new Event('cancel', { cancelable: true }))) { d.returnValue = ''; d.close(); } };
  }
  if (!$('#menu-cuenta').hidden) return cerrarMenuCuenta;
  if (!$('#selector-meses').hidden) return cerrarSelectorMes;
  if (esCelular() && $('#form-mov').classList.contains('abierto')) return () => { if (app.editando) cancelarEdicion(); else cerrarFormCelular(); };
  return null;
}

function volverAlPaso(st) {
  volviendo = true;
  try {
    app.volverA = null;
    app.anio = null;
    app.filtros = Object.assign({}, st.filtros);
    app.mayorCuenta = st.mayor || app.mayorCuenta;
    app.sub = st.sub;
    if (st.mes !== app.mes) { app.mes = st.mes; desdeCache(st.mes); cargar(); }
    irA(st.vista);
    window.scrollTo(0, st.y || 0);
  } finally { volviendo = false; }
}

window.addEventListener('popstate', (e) => {
  if (ignorarPaso) { ignorarPaso = false; return; }
  const cerrar = cerrarLoDeArriba();
  if (cerrar) {
    cerrar();
    ignorarPaso = true; // Atrás ya movió el historial: se deja como estaba
    history.go(1);
    return;
  }
  if (e.state && e.state.hogarena) volverAlPaso(e.state);
});

if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; // la altura la ponemos nosotros
