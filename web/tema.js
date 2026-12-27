'use strict';

// Aspecto de la app (2.57.0, pedido de la usuaria): según el sistema, claro u oscuro. Se elige en Ajustes › Aspecto y queda
// en este dispositivo (`hog.tema`: 'claro', 'oscuro' o nada = sistema). Va en el <head>, antes de los estilos, para que
// la app abra directamente con el aspecto elegido, sin parpadeo. Los colores oscuros están en styles.css bajo
// :root[data-tema="oscuro"].
const Tema = (() => {
  const CLAVE = 'hog.tema';
  const sistema = window.matchMedia('(prefers-color-scheme: dark)');

  function elegido() {
    let t = '';
    try { t = localStorage.getItem(CLAVE); } catch (e) { /* sin almacenamiento: según el sistema */ }
    return t === 'claro' || t === 'oscuro' ? t : 'sistema';
  }

  function aplicar() {
    const t = elegido();
    const oscuro = t === 'oscuro' || (t === 'sistema' && sistema.matches);
    document.documentElement.dataset.tema = oscuro ? 'oscuro' : 'claro';
    // Color de la barra del navegador en el celular.
    const barra = document.querySelector('meta[name="theme-color"]');
    if (barra) barra.content = oscuro ? '#0E1116' : '#0F6B5C';
    document.querySelectorAll('[data-elegir-tema]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.elegirTema === t)));
  }

  function elegir(t) {
    try { if (t === 'sistema') localStorage.removeItem(CLAVE); else localStorage.setItem(CLAVE, t); } catch (e) { /* no se recuerda */ }
    aplicar();
  }

  aplicar();
  sistema.addEventListener('change', aplicar); // el sistema pasa a oscuro de noche: la app lo sigue
  window.addEventListener('storage', (e) => { if (e.key === CLAVE) aplicar(); }); // otra pestaña abierta
  document.addEventListener('DOMContentLoaded', aplicar);
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-elegir-tema]');
    if (b) elegir(b.dataset.elegirTema);
  });
  return { elegido, elegir };
})();
