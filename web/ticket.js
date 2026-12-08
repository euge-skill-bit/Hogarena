// Tickets con el QR fiscal de ARCA (ex AFIP).
// - Ticket.leerQr(texto): interpreta el QR (lógica pura, se prueba con `node dev/probar-contable.js`).
// - Ticket.escanear(): abre la cámara y devuelve el texto del QR (o null si se canceló).
// El lector sigue el patrón de Provista: lector nativo del navegador (BarcodeDetector) y, si no está
// o no encuentra nada, la librería html5-qrcode como respaldo (se carga sola la primera vez).
//
// El QR de ARCA es una dirección https://www.afip.gob.ar/fe/qr/?p=<JSON en base64> con:
// ver, fecha (AAAA-MM-DD), cuit (emisor), ptoVta, tipoCmp, nroCmp, importe, moneda, ctz (cotización),
// tipoDocRec, nroDocRec, tipoCodAut, codAut. No trae el nombre del comercio: solo su CUIT.

(function (raiz) {
  'use strict';

  /** Nombres de los tipos de comprobante más comunes en tickets. */
  const TIPOS_CMP = {
    1: 'Factura A', 2: 'Nota de débito A', 3: 'Nota de crédito A', 6: 'Factura B', 7: 'Nota de débito B', 8: 'Nota de crédito B',
    11: 'Factura C', 12: 'Nota de débito C', 13: 'Nota de crédito C', 51: 'Factura M', 81: 'Tique factura A', 82: 'Tique factura B',
    83: 'Tique', 111: 'Tique factura C', 201: 'Factura de crédito A', 206: 'Factura de crédito B', 211: 'Factura de crédito C',
  };
  const NOTAS_CREDITO = [3, 8, 13, 53, 113];

  function base64(texto) {
    let s = String(texto).replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '');
    while (s.length % 4) s += '=';
    if (typeof atob === 'function') {
      const bin = atob(s);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return new TextDecoder('utf-8').decode(bytes);
    }
    return Buffer.from(s, 'base64').toString('utf8');
  }

  /** CUIT con guiones: 30712345678 → 30-71234567-8. */
  function formatoCuit(c) {
    const s = String(c || '').replace(/\D/g, '');
    return s.length === 11 ? `${s.slice(0, 2)}-${s.slice(2, 10)}-${s.slice(10)}` : s;
  }

  /**
   * Interpreta el texto leído de un QR. Devuelve null si no es un QR fiscal de ARCA.
   * { fecha, cuit, comprobante: 'Factura B 0003-00012345', tipoCmp, importe, importeOriginal, moneda, cotizacion, notaCredito }
   * `importe` está siempre en pesos (si el ticket es en otra moneda, se multiplica por la cotización).
   */
  /**
   * El importe del QR tiene que venir como número JSON (243368.28), pero algunos sistemas lo mandan como texto y con
   * formato local ("243.368,28" o "243,368.28"). Se acepta cualquiera de las formas; el último separador es el decimal.
   */
  function numero(v) {
    if (typeof v === 'number') return v;
    let s = String(v === undefined || v === null ? '' : v).replace(/[^\d,.-]/g, '');
    const ultimo = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
    if (ultimo >= 0 && s.length - ultimo - 1 !== 3) {
      s = s.slice(0, ultimo).replace(/[.,]/g, '') + '.' + s.slice(ultimo + 1);
    } else if (ultimo >= 0 && (s.match(/[.,]/g) || []).length > 1) {
      s = s.replace(/[.,]/g, ''); // solo separadores de miles
    } else s = s.replace(',', '.');
    return Number(s);
  }

  function leerQr(texto) {
    const t = String(texto || '').trim();
    const m = t.match(/^https?:\/\/(?:www\.)?(?:afip|arca)\.gob\.ar\/fe\/qr\/?\?(?:.*&)?p=([^&#]+)/i);
    if (!m) return null;
    let d;
    try {
      d = JSON.parse(base64(decodeURIComponent(m[1])));
    } catch (e) {
      return null;
    }
    if (!d || typeof d !== 'object' || !d.fecha || d.importe === undefined) return null;
    const fecha = String(d.fecha).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return null;
    const original = Math.round(numero(d.importe) * 100) / 100;
    if (!isFinite(original) || original <= 0) return null;
    const moneda = String(d.moneda || 'PES').toUpperCase();
    const ctz = Number(d.ctz) || 1;
    const importe = moneda === 'PES' ? original : Math.round(original * ctz * 100) / 100;
    const tipo = Number(d.tipoCmp) || 0;
    const nro = d.ptoVta || d.nroCmp
      ? `${String(Number(d.ptoVta) || 0).padStart(4, '0')}-${String(Number(d.nroCmp) || 0).padStart(8, '0')}` : '';
    return {
      fecha,
      cuit: formatoCuit(d.cuit),
      tipoCmp: tipo,
      comprobante: [TIPOS_CMP[tipo] || (tipo ? `Comprobante ${tipo}` : ''), nro].filter(Boolean).join(' '),
      importe,
      importeOriginal: original,
      moneda,
      cotizacion: ctz,
      notaCredito: NOTAS_CREDITO.includes(tipo),
    };
  }

  // ───────────── Cámara (solo en el navegador) ─────────────

  const RESPALDO_URL = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';
  const LS_CAMARA = 'hog.camara';
  const LS_LECTOR = 'hog.lector';
  const SEGUNDOS_AYUDA = 8;
  // Si el lector del navegador no encuentra nada en este tiempo, se pasa solo al alternativo.
  const SEGUNDOS_CAMBIO_AUTO = 6;

  let resolver = null;
  let stream = null;
  let track = null;
  let timer = null;
  let respaldo = null;
  let motor = '';
  let camaras = [];
  let camaraActual = null;
  let linterna = false;
  let inicio = 0;
  let cambioAutoHecho = false;
  let cambiando = false;
  let nativoOk = false;

  const $ = (id) => document.getElementById(id);
  const leerLS = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const guardarLS = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* sin almacenamiento */ } };

  async function nativoDisponible() {
    if (!('BarcodeDetector' in window)) return false;
    try { return (await BarcodeDetector.getSupportedFormats()).includes('qr_code'); } catch (e) { return false; }
  }

  async function cargarRespaldo() {
    if (window.Html5Qrcode) return;
    await new Promise((ok, mal) => {
      const s = document.createElement('script');
      s.src = RESPALDO_URL;
      s.onload = ok;
      s.onerror = () => mal(new Error('No se pudo cargar el lector (¿sin internet?)'));
      document.head.appendChild(s);
    });
  }

  /** Abre la cámara y devuelve el texto del QR leído, o null si se cerró. */
  async function escanear() {
    if (resolver) return null;
    $('camara').hidden = false;
    $('camara-msg').textContent = 'Apuntá al código QR del ticket';
    $('camara-diag').textContent = '';
    $('cam-linterna').hidden = true;
    $('cam-cambiar').hidden = true;
    cambioAutoHecho = false;
    const promesa = new Promise((r) => { resolver = r; });
    try {
      nativoOk = await nativoDisponible();
      motor = nativoOk && leerLS(LS_LECTOR) !== 'respaldo' ? 'nativo' : 'respaldo';
      await iniciar(leerLS(LS_CAMARA));
    } catch (err) {
      $('camara-msg').textContent = err && err.name === 'NotAllowedError'
        ? 'No hay permiso para usar la cámara. Podés sacarle una foto al QR con "Desde una foto".'
        : 'No se pudo abrir la cámara. Podés usar "Desde una foto".';
      $('camara-diag').textContent = err && err.name ? `${err.name}: ${err.message || ''}` : String(err || '');
    }
    return promesa;
  }

  async function iniciar(deviceId) {
    inicio = Date.now();
    try {
      if (motor === 'nativo') await iniciarNativo(deviceId); else await iniciarRespaldo(deviceId);
    } catch (err) {
      // La cámara guardada puede haber dejado de existir: se reintenta con la trasera.
      if (!deviceId) throw err;
      if (motor === 'nativo') await iniciarNativo(null); else await iniciarRespaldo(null);
    }
    try {
      camaras = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    } catch (e) { camaras = []; }
    $('cam-cambiar').hidden = camaras.length < 2;
  }

  async function iniciarNativo(deviceId) {
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    const video = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    if (deviceId) video.deviceId = { exact: deviceId }; else video.facingMode = { ideal: 'environment' };
    stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    track = stream.getVideoTracks()[0];
    camaraActual = (track.getSettings && track.getSettings().deviceId) || deviceId;
    try {
      const cap = (track.getCapabilities && track.getCapabilities()) || {};
      if (cap.focusMode && cap.focusMode.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
      $('cam-linterna').hidden = !cap.torch;
    } catch (e) { /* no todos los teléfonos lo permiten */ }
    const el = $('video');
    el.srcObject = stream;
    await el.play();
    let ocupado = false;
    timer = setInterval(async () => {
      ayuda();
      if (ocupado || el.readyState < 2) return;
      ocupado = true;
      try {
        const codigos = await detector.detect(el);
        if (codigos.length) terminar(codigos[0].rawValue);
      } catch (e) { /* cuadro sin leer */ }
      ocupado = false;
    }, 200);
  }

  async function iniciarRespaldo(deviceId) {
    $('camara-msg').textContent = 'Cargando lector…';
    await cargarRespaldo();
    $('camara-msg').textContent = 'Apuntá al código QR del ticket';
    // Tiene que estar visible antes de arrancar: la librería mide su tamaño al iniciar.
    $('lector-respaldo').hidden = false;
    respaldo = new Html5Qrcode('lector-respaldo', { formatsToSupport: [window.Html5QrcodeSupportedFormats.QR_CODE], verbose: false });
    const video = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'environment' };
    await respaldo.start(video, { fps: 12, qrbox: (w, h) => { const l = Math.max(80, Math.floor(Math.min(w, h) * 0.7)); return { width: l, height: l }; } },
      (texto) => terminar(texto), () => {});
    try { camaraActual = (respaldo.getRunningTrackSettings() || {}).deviceId || deviceId; } catch (e) { camaraActual = deviceId; }
    timer = setInterval(ayuda, 500);
  }

  function ayuda() {
    if (!resolver) return;
    const seg = Math.floor((Date.now() - inicio) / 1000);
    $('camara-diag').textContent = motor === 'nativo' ? 'Lector del navegador' : 'Lector alternativo';
    if (motor === 'nativo' && !cambioAutoHecho && seg >= SEGUNDOS_CAMBIO_AUTO) {
      cambioAutoHecho = true;
      cambiarLector('Probando con el lector alternativo…');
      return;
    }
    if (seg >= SEGUNDOS_AYUDA) {
      $('camara-msg').textContent = '¿No lo lee? Acercá o alejá el ticket (15–25 cm), buscá más luz y que el QR entre entero en el cuadro.';
    }
  }

  async function cambiarLector(mensaje) {
    if (!nativoOk || cambiando || !resolver) return;
    cambiando = true;
    const cam = camaraActual;
    await apagar();
    motor = motor === 'nativo' ? 'respaldo' : 'nativo';
    $('camara-msg').textContent = mensaje || 'Apuntá al código QR del ticket';
    try { if (resolver) await iniciar(cam); } catch (err) { $('camara-msg').textContent = 'No se pudo cambiar de lector: ' + (err.message || err); }
    cambiando = false;
  }

  async function cambiarCamara() {
    if (camaras.length < 2) return;
    const i = camaras.findIndex((c) => c.deviceId === camaraActual);
    const sig = camaras[(i + 1) % camaras.length];
    await apagar();
    guardarLS(LS_CAMARA, sig.deviceId);
    try { await iniciar(sig.deviceId); } catch (err) { $('camara-msg').textContent = 'Esa cámara no se pudo abrir. Probá con otra.'; }
  }

  async function alternarLinterna() {
    if (!track) return;
    linterna = !linterna;
    try { await track.applyConstraints({ advanced: [{ torch: linterna }] }); } catch (e) { linterna = false; }
  }

  /** Lee el QR de una foto (la cámara del teléfono o una imagen guardada en la PC). */
  async function desdeFoto(archivo) {
    if (!archivo) return;
    $('camara-msg').textContent = 'Buscando el QR en la foto…';
    try {
      if (await nativoDisponible()) {
        const img = await createImageBitmap(archivo);
        const cods = await new BarcodeDetector({ formats: ['qr_code'] }).detect(img);
        if (cods.length) { terminar(cods[0].rawValue); return; }
      }
      await cargarRespaldo();
      const lector = new Html5Qrcode('lector-foto', { formatsToSupport: [window.Html5QrcodeSupportedFormats.QR_CODE], verbose: false });
      const texto = await lector.scanFile(archivo, false);
      try { lector.clear(); } catch (e) { /* nada */ }
      terminar(texto);
    } catch (e) {
      $('camara-msg').textContent = 'No se encontró un QR en la foto. Probá con otra más nítida, con el QR entero y derecho.';
    }
  }

  async function apagar() {
    clearInterval(timer);
    timer = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    track = null;
    $('video').srcObject = null;
    if (respaldo) {
      const r = respaldo;
      respaldo = null;
      try { await r.stop(); } catch (e) { /* ya estaba parada */ }
      try { r.clear(); } catch (e) { /* nada */ }
    }
    $('lector-respaldo').hidden = true;
  }

  function terminar(valor) {
    if (!resolver) return;
    const r = resolver;
    resolver = null;
    apagar();
    $('camara').hidden = true;
    if (valor) guardarLS(LS_LECTOR, motor);
    if (valor && navigator.vibrate) navigator.vibrate(80);
    r(valor ? String(valor).trim() : null);
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
      $('cam-cerrar').addEventListener('click', () => terminar(null));
      $('cam-cambiar').addEventListener('click', cambiarCamara);
      $('cam-linterna').addEventListener('click', alternarLinterna);
      $('cam-foto').addEventListener('change', (e) => { desdeFoto(e.target.files[0]); e.target.value = ''; });
    });
  }

  const api = { leerQr, formatoCuit, escanear, TIPOS_CMP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.Ticket = api;
})(this);
