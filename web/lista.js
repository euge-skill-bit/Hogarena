'use strict';

// ───────────────────────── Listas que se filtran al escribir (2.63.0) ─────────────────────────
//
// Pedido de la usuaria: escribir varias letras en una lista y que se vaya filtrando, como en una hoja de cálculo. Empezó en la grilla de
// la Planilla y desde 2.64.0 vale para todas las listas (<select>) de la app en la PC: filtros, formularios, diálogos y Ajustes, también
// las que se agreguen. No hay que hacer nada para sumar una; para dejar una afuera, ponerle `data-lista-comun`.
// El <select> sigue siendo el dato: esto solo abre encima un campo para escribir y una lista, y al elegir le pone el valor y dispara
// `input` y `change`, como si se hubiera elegido a mano. Con el dedo se usa la lista del teléfono, que es más cómoda.

let listaAbierta = null; // { sel, senas, ops, vis, activa, lugar }
let ultimoPuntero = 'mouse';

const esFiltrable = (el) => !!el && el.tagName === 'SELECT' && !el.disabled && !el.multiple && !('listaComun' in el.dataset) && !esCelular() && ultimoPuntero !== 'touch';

/** "Elegí…", "Todos los rubros": no son una opción de verdad, así que al escribir no compiten con las demás. */
const esVacia = (valor, clave) => !valor && /^(eleg|tod[oa]s|— ?eleg)/.test(clave);

/** Opciones del <select> con su grupo; los instrumentos (↳) también se encuentran por el nombre de su cuenta. */
function opcionesDe(sel) {
  let cuentaDe = '';
  return [...sel.options].filter((o) => !o.disabled && !o.hidden).map((o) => {
    const grupo = o.parentElement.tagName === 'OPTGROUP' ? o.parentElement.label : '';
    const inst = /↳/.test(o.textContent);
    const nombre = o.textContent.replace(/↳/, '').trim();
    if (!inst) cuentaDe = nombre;
    return { valor: o.value, vacia: esVacia(o.value, sinAcentos(nombre)), nombre, grupo, inst, de: inst ? cuentaDe : '', clave: sinAcentos(nombre), claveDe: inst ? sinAcentos(cuentaDe) : '', claveGrupo: sinAcentos(grupo) };
  });
}

/** Las que tienen todas las palabras en el nombre (o el de su cuenta). Si ninguna, las del grupo que coincide. */
function filtrarOpciones(ops, texto) {
  const palabras = sinAcentos(texto.trim()).split(/\s+/).filter(Boolean);
  if (!palabras.length) return ops;
  const reales = ops.filter((o) => !o.vacia);
  const tienen = (xs, texto) => xs.filter((o) => palabras.every((p) => texto(o).includes(p)));
  const porNombre = tienen(reales, (o) => `${o.clave} ${o.claveDe}`);
  if (porNombre.length) return porNombre;
  const porGrupo = tienen(reales, (o) => `${o.claveGrupo} ${o.clave}`);
  return porGrupo.length ? porGrupo : tienen(ops, (o) => o.clave); // "todos" encuentra "Todos los rubros"
}

/** La más probable queda marcada: primero la que empieza igual, después la que tiene una palabra que empieza así. */
function masProbable(vis, texto) {
  const t = sinAcentos(texto.trim());
  if (!t) return -1;
  const i = vis.findIndex((o) => o.clave.startsWith(t));
  if (i >= 0) return i;
  const j = vis.findIndex((o) => ` ${o.clave}`.includes(` ${t}`));
  if (j >= 0) return j;
  const k = vis.findIndex((o) => o.clave.includes(t));
  return k >= 0 ? k : vis.length ? 0 : -1;
}

/** Nombre con lo escrito resaltado. */
function nombreResaltado(o, texto) {
  const p = sinAcentos(texto.trim()).split(/\s+/).filter(Boolean)[0];
  const i = p && o.clave.length === o.nombre.length ? o.clave.indexOf(p) : -1;
  return i < 0 ? esc(o.nombre) : `${esc(o.nombre.slice(0, i))}<mark>${esc(o.nombre.slice(i, i + p.length))}</mark>${esc(o.nombre.slice(i + p.length))}`;
}

function panelLista() {
  let p = document.getElementById('lista-filtro');
  if (p) return p;
  p = document.createElement('div');
  p.id = 'lista-filtro';
  p.className = 'lista-filtro';
  p.hidden = true;
  p.innerHTML = '<input type="text" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="lista-filtro-ops"><div id="lista-filtro-ops" role="listbox"></div>';
  document.body.appendChild(p);
  const campo = p.querySelector('input');
  campo.addEventListener('input', () => {
    listaAbierta.vis = filtrarOpciones(listaAbierta.ops, campo.value);
    listaAbierta.activa = masProbable(listaAbierta.vis, campo.value);
    dibujarLista();
  });
  campo.addEventListener('keydown', teclaLista);
  campo.addEventListener('blur', () => cerrarLista(false));
  const ops = p.querySelector('[role=listbox]');
  ops.addEventListener('mousedown', (e) => e.preventDefault()); // que el campo no pierda el foco antes de elegir
  ops.addEventListener('click', (e) => { const o = e.target.closest('[data-i]'); if (o) elegirDeLista(Number(o.dataset.i)); });
  return p;
}

function dibujarLista() {
  const p = panelLista();
  const campo = p.querySelector('input');
  const cont = p.querySelector('[role=listbox]');
  const { vis, activa, sel } = listaAbierta;
  let grupo = null;
  cont.innerHTML = vis.map((o, i) => {
    const titulo = o.grupo !== grupo && o.grupo ? `<div class="lf-grupo" role="presentation">${esc(o.grupo)}</div>` : '';
    grupo = o.grupo;
    // Un instrumento que quedó sin su cuenta a la vista dice de cuál es.
    const suelto = o.inst && !vis.some((x) => !x.inst && x.nombre === o.de);
    return `${titulo}<div class="lf-op${o.inst ? ' lf-inst' : ''}" role="option" id="lf-${i}" data-i="${i}" aria-selected="${i === activa}">${o.inst ? '<span aria-hidden="true">↳ </span>' : ''}${nombreResaltado(o, campo.value)}${suelto ? ` <small>${esc(o.de)}</small>` : ''}${o.valor === sel.value && !o.vacia ? '<span class="lf-actual" aria-label="elegida ahora"> ✓</span>' : ''}</div>`;
  }).join('') || '<div class="lf-nada">Ninguna coincide. Borrá alguna letra.</div>';
  campo.setAttribute('aria-activedescendant', activa >= 0 ? 'lf-' + activa : '');
  const a = activa >= 0 && document.getElementById('lf-' + activa);
  if (a) a.scrollIntoView({ block: 'nearest' });
  ubicarLista();
}

/** El campo queda justo encima de la lista cerrada y las opciones debajo (o arriba, si abajo no entran). */
function ubicarLista() {
  const p = panelLista();
  const r = listaAbierta.lugar;
  const cont = p.querySelector('[role=listbox]');
  const ancho = Math.min(Math.max(r.width, listaAbierta.ops.length > 6 ? 270 : 200), window.innerWidth - 16);
  const izq = Math.max(8, Math.min(r.left, window.innerWidth - ancho - 8));
  p.style.width = ancho + 'px';
  p.querySelector('input').style.height = r.height + 'px';
  const abajo = window.innerHeight - r.bottom - 12;
  const arriba = r.top - 12;
  const haciaArriba = abajo < 220 && arriba > abajo;
  cont.style.maxHeight = Math.min(320, haciaArriba ? arriba : abajo) + 'px';
  p.classList.toggle('arriba', haciaArriba);
  const alto = haciaArriba ? r.bottom - p.offsetHeight : r.top;
  p.style.left = izq + 'px';
  p.style.top = alto + 'px';
  // Dentro de un diálogo, "fixed" puede medirse desde el diálogo y no desde la pantalla: se corrige la diferencia.
  const q = p.getBoundingClientRect();
  if (Math.abs(q.left - izq) > 1) p.style.left = izq - (q.left - izq) + 'px';
  if (Math.abs(q.top - alto) > 1) p.style.top = alto - (q.top - alto) + 'px';
}

/** Con qué volver a encontrar una lista si la pantalla se redibuja mientras está abierta. */
function senasDe(sel) {
  const datos = Object.keys(sel.dataset).map((k) => `[data-${k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}="${CSS.escape(sel.dataset[k])}"]`).join('');
  const fila = sel.closest('tr.fila-edit');
  return { css: sel.id ? '#' + sel.id : datos ? 'select' + datos : '', fila: fila ? fila.dataset.id || '' : null };
}

function abrirLista(sel, texto) {
  const p = panelLista();
  const campo = p.querySelector('input');
  // En un diálogo modal tiene que ser parte del diálogo: si no, queda tapado y no recibe el teclado.
  (sel.closest('dialog') || document.body).appendChild(p);
  const ops = opcionesDe(sel);
  listaAbierta = { sel, senas: senasDe(sel), ops, vis: ops, activa: -1, lugar: sel.getBoundingClientRect() };
  const actual = sel.selectedOptions[0];
  const rotulo = sel.getAttribute('aria-label') || (sel.labels && sel.labels[0] ? [...sel.labels[0].childNodes].filter((n) => n !== sel).map((n) => n.textContent).join(' ').replace(/\s+/g, ' ').trim() : '');
  campo.value = texto || '';
  campo.placeholder = actual && !esVacia(actual.value, sinAcentos(actual.textContent)) ? actual.textContent.replace(/↳/, '').trim() : 'Escribí para buscar';
  campo.setAttribute('aria-label', (rotulo || 'Lista') + ': escribí para filtrar');
  campo.style.fontSize = getComputedStyle(sel).fontSize;
  p.hidden = false;
  campo.focus({ preventScroll: true });
  if (texto) {
    listaAbierta.vis = filtrarOpciones(ops, texto);
    listaAbierta.activa = masProbable(listaAbierta.vis, texto);
  } else listaAbierta.activa = ops.findIndex((o) => o.valor === sel.value);
  dibujarLista();
}

/** La lista original o, si la pantalla se redibujó con ella abierta (llegaron datos nuevos), la que la reemplaza. */
function celdaDeLista(l) {
  if (l.sel.isConnected) return l.sel;
  if (!l.senas.css) return null;
  if (l.senas.fila === null) { const xs = $$(l.senas.css); return xs.length === 1 ? xs[0] : null; }
  const tr = $$('.tabla-mov tr.fila-edit').find((x) => (x.dataset.id || '') === l.senas.fila);
  return tr ? tr.querySelector(l.senas.css) : null;
}

function cerrarLista(volver) {
  const l = listaAbierta;
  if (!l) return null;
  listaAbierta = null; // antes de mover el foco: el blur del campo vuelve a pasar por acá
  const sel = celdaDeLista(l);
  if (volver && sel) sel.focus({ preventScroll: true });
  panelLista().hidden = true;
  return sel;
}

function elegirDeLista(i) {
  const o = listaAbierta && listaAbierta.vis[i];
  if (!o) return;
  const sel = cerrarLista(true);
  if (!sel || sel.value === o.valor) return;
  sel.value = o.valor;
  sel.dispatchEvent(new Event('input', { bubbles: true }));
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}

function teclaLista(e) {
  e.stopPropagation(); // que Esc o Enter no lleguen a la fila ni a los atajos de la pantalla
  const l = listaAbierta;
  if (!l) return;
  const mover = (n) => { e.preventDefault(); if (l.vis.length) { l.activa = Math.max(0, Math.min(l.vis.length - 1, n)); dibujarLista(); } };
  if (e.key === 'ArrowDown') mover(l.activa + 1);
  else if (e.key === 'ArrowUp') mover(l.activa < 0 ? l.vis.length - 1 : l.activa - 1);
  else if (e.key === 'PageDown') mover(l.activa + 8);
  else if (e.key === 'PageUp') mover(l.activa - 8);
  else if (e.key === 'Escape') { e.preventDefault(); cerrarLista(true); }
  else if (e.key === 'Enter') { e.preventDefault(); if (l.activa >= 0) elegirDeLista(l.activa); }
  // Tab elige lo marcado y sigue a la columna de al lado (el foco ya volvió a la celda cuando el navegador lo mueve).
  else if (e.key === 'Tab') { if (l.activa >= 0) elegirDeLista(l.activa); else cerrarLista(true); }
}

function conectarListas() {
  document.addEventListener('pointerdown', (e) => { ultimoPuntero = e.pointerType || 'mouse'; }, true);
  document.addEventListener('mousedown', (e) => {
    const sel = e.target.closest && e.target.closest('select');
    if (e.button !== 0 || !esFiltrable(sel)) return;
    e.preventDefault(); // en lugar de la lista del navegador
    abrirLista(sel);
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName !== 'SELECT' || e.ctrlKey || e.metaKey) return;
    ultimoPuntero = 'teclado';
    if (!esFiltrable(e.target)) return;
    const letra = e.key.length === 1 && e.key !== ' ' && !e.altKey;
    if (!letra && !['ArrowDown', 'ArrowUp', ' ', 'Enter', 'F4'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    abrirLista(e.target, letra ? e.key : '');
  }, true);
  window.addEventListener('resize', () => cerrarLista(false));
  window.addEventListener('scroll', (e) => { if (listaAbierta && !panelLista().contains(e.target)) cerrarLista(true); }, true);
}

document.addEventListener('DOMContentLoaded', conectarListas);
