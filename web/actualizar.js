'use strict';

// ───────────────────────── Botón Actualizar (2.71.0) ─────────────────────────
//
// Pedido de la usuaria: no tener que hacer Ctrl+F5 cuando hay una versión nueva. Al abrir, la app siempre trae la última; lo que faltaba es que
// una pestaña que quedó abierta se entere. Se compara la VERSION de esta página con la VERSION_APP publicada en sw.js (un archivo chico):
// al volver a la app, cada media hora y al tocar el botón. Si hay una nueva, el botón se resalta; al tocarlo se recarga y queda en la misma
// pantalla. Lo que espera para enviarse (cola) y el PIN no se pierden.

const LS_ACTUALIZO = 'hog.actualizo'; // en sessionStorage: la versión de la que se viene
const pasoAlAbrir = history.state; // antes de que la app anote su primera pantalla
let ultimaBusqueda = 0;

/** Versión publicada, o '' si no se pudo saber (sin internet). */
async function versionPublicada() {
  try {
    const r = await fetch('sw.js', { cache: 'no-store' });
    const m = r.ok && (await r.text()).match(/VERSION_APP = '([\d.]+)'/);
    return m ? m[1] : '';
  } catch (e) { return ''; }
}

const esMayor = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};

function marcarActualizacion(v) {
  const b = $('#btn-actualizar');
  const hay = !!v && esMayor(v, VERSION);
  b.classList.toggle('hay', hay);
  b.dataset.nueva = hay ? v : '';
  const t = hay ? `Hay una versión nueva (${v}): tocá para actualizar` : 'Buscar si hay una versión nueva de la app';
  b.title = t;
  b.setAttribute('aria-label', t);
  return hay;
}

async function buscarActualizacion() {
  ultimaBusqueda = Date.now();
  const v = await versionPublicada();
  if (v) marcarActualizacion(v);
  return v;
}

/** ¿Hay algo a medio escribir que se perdería al recargar? */
const aMedioCargar = () => app.filaEdit || app.editando
  || ['#m-concepto', '#m-monto', '#fila-nueva [data-f="concepto"]', '#fila-nueva [data-f="monto"]'].some((s) => { const c = $(s); return c && c.value.trim(); });

async function actualizarApp() {
  const b = $('#btn-actualizar');
  b.disabled = true;
  const v = await buscarActualizacion();
  b.disabled = false;
  if (!v) { toast('No se pudo buscar la actualización: revisá la conexión a internet.', true); return; }
  if (!b.dataset.nueva) { toast(`Ya tenés la última versión (${VERSION}) ✓`); return; }
  if (aMedioCargar()) {
    const si = await pedir({ titulo: 'Actualizar la app', texto: 'Hay un movimiento a medio cargar que todavía no se guardó: al actualizar se pierde lo escrito.', boton: 'Actualizar igual', destructivo: true });
    if (!si) return;
  }
  sessionStorage.setItem(LS_ACTUALIZO, VERSION);
  guardarPaso();
  // Lo guardado para usar sin conexión también se renueva, así no queda nada de la versión vieja.
  try {
    const reg = 'serviceWorker' in navigator && await navigator.serviceWorker.getRegistration();
    if (reg) await reg.update();
    if ('caches' in window) await Promise.all((await caches.keys()).filter((k) => k.startsWith('hogarena-')).map((k) => caches.open(k).then((c) => c.delete('app.js'))));
  } catch (e) { /* sin esto igual se recarga con lo último */ }
  location.reload();
}

document.addEventListener('DOMContentLoaded', () => {
  $('#btn-actualizar').addEventListener('click', actualizarApp);
  marcarActualizacion('');
  const antes = sessionStorage.getItem(LS_ACTUALIZO);
  if (antes) {
    sessionStorage.removeItem(LS_ACTUALIZO);
    if (pasoAlAbrir && pasoAlAbrir.hogarena) { history.replaceState(pasoAlAbrir, ''); volverAlPaso(pasoAlAbrir); }
    toast(esMayor(VERSION, antes) ? `App actualizada a la versión ${VERSION} ✓` : 'Todavía no llegó la versión nueva a este dispositivo: probá de nuevo en un minuto.', !esMayor(VERSION, antes));
  }
  const siHaceFalta = () => { if (document.visibilityState === 'visible' && Date.now() - ultimaBusqueda > 5 * 60000) buscarActualizacion(); };
  setTimeout(buscarActualizacion, 4000);
  setInterval(siHaceFalta, 30 * 60000);
  document.addEventListener('visibilitychange', siHaceFalta);
});
