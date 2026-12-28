'use strict';

// ───────────────────────── Listas que se filtran al escribir (2.63.0) ─────────────────────────
//
// Pedido de la usuaria: en la grilla de la Planilla, escribir varias letras en Medio de pago y que la lista se vaya filtrando, como en
// una hoja de cálculo. Vale para Rubro, Categoría (o cuenta), Medio de pago y "¿Qué pasó?" de la fila de carga y de la que se edita.
// El <select> de la celda sigue siendo el dato: esto solo abre encima un campo para escribir y una lista, y al elegir le pone el valor
// y dispara su `change`. Así no cambia nada de cómo se lee, valida o guarda la fila. En el celular no se usa (no hay grilla).

const CAMPOS_FILTRABLES = ['rubro', 'sentido', 'categoria', 'medio'];
let listaAbierta = null; // { sel, tr, f, ops, vis, activa }

const esFiltrable = (el) => !!el && el.tagName === 'SELECT' && !el.disabled && CAMPOS_FILTRABLES.includes(el.dataset.f) && !!el.closest('tr.fila-edit');

/** Opciones del <select> con su grupo; los instrumentos (↳) también se encuentran por el nombre de su cuenta. */
function opcionesDe(sel) {
  let cuentaDe = '';
  return [...sel.options].map((o) => {
    const grupo = o.parentElement.tagName === 'OPTGROUP' ? o.parentElement.label : '';
    const inst = /↳/.test(o.textContent);
    const nombre = o.textContent.replace(/↳/, '').trim();
    if (!inst) cuentaDe = nombre;
    return { valor: o.value, nombre, grupo, inst, de: inst ? cuentaDe : '', clave: sinAcentos(nombre), claveDe: inst ? sinAcentos(cuentaDe) : '', claveGrupo: sinAcentos(grupo) };
  });
}

/** Las que tienen todas las palabras en el nombre (o el de su cuenta). Si ninguna, las del grupo que coincide. */
function filtrarOpciones(ops, texto) {
  const palabras = sinAcentos(texto.trim()).split(/\s+/).filter(Boolean);
  if (!palabras.length) return ops;
  const conValor = ops.filter((o) => o.valor);
  const porNombre = conValor.filter((o) => palabras.every((p) => o.clave.includes(p) || o.claveDe.includes(p)));
  return porNombre.length ? porNombre : conValor.filter((o) => palabras.every((p) => `${o.claveGrupo} ${o.clave}`.includes(p)));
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
    return `${titulo}<div class="lf-op${o.inst ? ' lf-inst' : ''}" role="option" id="lf-${i}" data-i="${i}" aria-selected="${i === activa}">${o.inst ? '<span aria-hidden="true">↳ </span>' : ''}${nombreResaltado(o, campo.value)}${suelto ? ` <small>${esc(o.de)}</small>` : ''}${o.valor === sel.value && o.valor ? '<span class="lf-actual" aria-label="elegida ahora"> ✓</span>' : ''}</div>`;
  }).join('') || '<div class="lf-nada">Ninguna coincide. Borrá alguna letra.</div>';
  campo.setAttribute('aria-activedescendant', activa >= 0 ? 'lf-' + activa : '');
  const a = activa >= 0 && document.getElementById('lf-' + activa);
  if (a) a.scrollIntoView({ block: 'nearest' });
  ubicarLista();
}

/** El campo queda justo encima de la celda y la lista debajo (o arriba, si abajo no entra). */
function ubicarLista() {
  const p = panelLista();
  const r = listaAbierta.lugar;
  const cont = p.querySelector('[role=listbox]');
  const ancho = Math.min(Math.max(r.width, 270), window.innerWidth - 16);
  p.style.width = ancho + 'px';
  p.style.left = Math.max(8, Math.min(r.left, window.innerWidth - ancho - 8)) + 'px';
  const abajo = window.innerHeight - r.bottom - 12;
  const arriba = r.top - 12;
  const haciaArriba = abajo < 220 && arriba > abajo;
  cont.style.maxHeight = Math.min(320, haciaArriba ? arriba : abajo) + 'px';
  p.classList.toggle('arriba', haciaArriba);
  p.style.top = haciaArriba ? '' : r.top + 'px';
  p.style.bottom = haciaArriba ? window.innerHeight - r.bottom + 'px' : '';
}

function abrirLista(sel, texto) {
  const p = panelLista();
  const campo = p.querySelector('input');
  const ops = opcionesDe(sel);
  listaAbierta = { sel, f: sel.dataset.f, id: sel.closest('tr').dataset.id || '', ops, vis: ops, activa: -1, lugar: sel.getBoundingClientRect() };
  const actual = sel.selectedOptions[0];
  campo.value = texto || '';
  campo.placeholder = actual && actual.value ? actual.textContent.replace(/↳/, '').trim() : 'Escribí para buscar';
  campo.setAttribute('aria-label', (sel.getAttribute('aria-label') || 'Lista') + ': escribí para filtrar');
  p.hidden = false;
  campo.focus({ preventScroll: true });
  if (texto) {
    listaAbierta.vis = filtrarOpciones(ops, texto);
    listaAbierta.activa = masProbable(listaAbierta.vis, texto);
  } else listaAbierta.activa = ops.findIndex((o) => o.valor === sel.value);
  dibujarLista();
}

/** El <select> de esa celda. Si la grilla se redibujó con la lista abierta (llegaron datos nuevos), busca el que lo reemplaza. */
function celdaDeLista(l) {
  if (l.sel.isConnected) return l.sel;
  const tr = $$('.tabla-mov tr.fila-edit').find((x) => (x.dataset.id || '') === l.id);
  return tr ? tr.querySelector(`select[data-f="${l.f}"]`) : null;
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
  const tabla = $('.tabla-mov');
  tabla.addEventListener('mousedown', (e) => {
    const sel = e.target.closest('select');
    if (e.button !== 0 || !esFiltrable(sel)) return;
    e.preventDefault(); // en lugar de la lista del navegador
    if (listaAbierta && listaAbierta.sel === sel) cerrarLista(true); else abrirLista(sel);
  });
  tabla.addEventListener('keydown', (e) => {
    if (!esFiltrable(e.target) || e.ctrlKey || e.metaKey) return;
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
