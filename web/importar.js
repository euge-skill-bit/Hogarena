/* Hogareña: importar el extracto del banco o el resumen de la tarjeta (2.20.0, script v16).
 * Lee un CSV o un Excel (.xlsx) en el navegador, sin librerías: el .xlsx es un zip que se abre con
 * DecompressionStream. Cada renglón se compara con lo ya cargado en la cuenta: si ya está, se concilia;
 * si no, se propone la cuenta (por lo aprendido y por los conceptos ya usados) y se carga con origen "importado",
 * ya conciliado. Nada se guarda hasta tocar "Importar", y cada movimiento se puede deshacer después como cualquier otro.
 * Usa las globales de app.js. */

const LS_IMPORTAR = 'hog.importar';
const MAX_IMPORTAR = 400;
const imp = { cuenta: '', filas: [], tabla: [], lineas: [] };

// ─── Lectura de archivos ───

async function leerZip(buf) {
  const v = new DataView(buf);
  let fin = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 70000); i--) if (v.getUint32(i, true) === 0x06054b50) { fin = i; break; }
  if (fin < 0) throw new Error('El archivo no es un Excel (.xlsx) válido');
  const n = v.getUint16(fin + 10, true);
  let p = v.getUint32(fin + 16, true);
  const archivos = {};
  const dec = new TextDecoder();
  for (let k = 0; k < n; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const metodo = v.getUint16(p + 10, true);
    const tam = v.getUint32(p + 20, true);
    const ln = v.getUint16(p + 28, true);
    const le = v.getUint16(p + 30, true);
    const lc = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const nombre = dec.decode(new Uint8Array(buf, p + 46, ln));
    archivos[nombre] = { metodo, tam, local };
    p += 46 + ln + le + lc;
  }
  return async (nombre) => {
    const a = archivos[nombre];
    if (!a) return null;
    const ini = a.local + 30 + v.getUint16(a.local + 26, true) + v.getUint16(a.local + 28, true);
    const datos = new Uint8Array(buf, ini, a.tam);
    if (a.metodo === 0) return dec.decode(datos);
    const flujo = new Blob([datos]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return dec.decode(await new Response(flujo).arrayBuffer());
  };
}

async function leerXlsx(buf) {
  if (typeof DecompressionStream === 'undefined') throw new Error('Este navegador no abre archivos de Excel: guardalo como CSV y probá de nuevo');
  const abrir = await leerZip(buf);
  const xml = (t) => new DOMParser().parseFromString(t, 'application/xml');
  const ss = await abrir('xl/sharedStrings.xml');
  const compartidos = ss ? [...xml(ss).getElementsByTagName('si')].map((si) => [...si.getElementsByTagName('t')].map((t) => t.textContent).join('')) : [];
  // La primera hoja según el libro; si no se encuentra, sheet1.
  let ruta = 'xl/worksheets/sheet1.xml';
  const wb = await abrir('xl/workbook.xml');
  const rels = await abrir('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const hoja = xml(wb).getElementsByTagName('sheet')[0];
    const rid = hoja && (hoja.getAttribute('r:id') || hoja.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'));
    const rel = [...xml(rels).getElementsByTagName('Relationship')].find((r) => r.getAttribute('Id') === rid);
    if (rel) { const t = rel.getAttribute('Target'); ruta = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, ''); }
  }
  const txt = await abrir(ruta);
  if (!txt) throw new Error('No se encontró la hoja en el Excel');
  const col = (r) => { let n = 0; for (const ch of r.replace(/\d+/g, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  return [...xml(txt).getElementsByTagName('row')].map((row) => {
    const out = [];
    [...row.getElementsByTagName('c')].forEach((c) => {
      const t = c.getAttribute('t');
      const vEl = c.getElementsByTagName('v')[0];
      let val = '';
      if (t === 's') val = compartidos[Number(vEl && vEl.textContent)] || '';
      else if (t === 'inlineStr') val = [...c.getElementsByTagName('t')].map((x) => x.textContent).join('');
      else if (vEl) val = t === 'str' || t === 'b' || t === 'e' ? vEl.textContent : Number(vEl.textContent);
      out[col(c.getAttribute('r') || 'A')] = val;
    });
    return Array.from(out, (x) => (x === undefined ? '' : x));
  });
}

function leerCsv(texto) {
  const lineas = texto.replace(/^﻿/, '').split(/\r?\n/).slice(0, 12);
  const cuenta = (ch) => lineas.reduce((s, l) => s + l.split(ch).length - 1, 0);
  const sep = cuenta('\t') > cuenta(';') && cuenta('\t') > cuenta(',') ? '\t' : cuenta(';') >= cuenta(',') ? ';' : ',';
  const filas = [];
  let fila = [];
  let campo = '';
  let comillas = false;
  const t = texto.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (comillas) {
      if (ch === '"' && t[i + 1] === '"') { campo += '"'; i++; } else if (ch === '"') comillas = false; else campo += ch;
    } else if (ch === '"') comillas = true;
    else if (ch === sep) { fila.push(campo); campo = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      fila.push(campo); filas.push(fila); fila = []; campo = '';
    } else campo += ch;
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila); }
  return filas.map((f) => f.map((x) => x.trim()));
}

async function leerArchivo(file) {
  const buf = await file.arrayBuffer();
  const u = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  if (u[0] === 0x50 && u[1] === 0x4b) return leerXlsx(buf);
  if (u[0] === 0xd0 && u[1] === 0xcf) throw new Error('Es un Excel viejo (.xls): abrilo y guardalo como .xlsx o CSV, y probá de nuevo');
  let texto = new TextDecoder('utf-8').decode(buf);
  if (texto.includes('�')) texto = new TextDecoder('windows-1252').decode(buf);
  return leerCsv(texto);
}

// ─── Interpretación de fechas e importes ───

function leerFechaImp(v) {
  if (typeof v === 'number' || /^\d{5}(\.\d+)?$/.test(String(v).trim())) {
    const n = Number(v);
    if (n > 20000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000).toISOString().slice(0, 10);
    return '';
  }
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/);
  if (m) {
    const a = m[3].length === 2 ? '20' + m[3] : m[3];
    if (Number(m[2]) > 12) return '';
    return `${a}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return '';
}

function leerImporte(v) {
  if (typeof v === 'number') return Math.round(v * 100) / 100;
  let s = String(v || '').trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/-\s*$/.test(s)) { neg = true; s = s.replace(/-\s*$/, ''); }
  s = s.replace(/[^\d,.-]/g, '');
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }
  if (!/\d/.test(s)) return null;
  const c = s.lastIndexOf(',');
  const p = s.lastIndexOf('.');
  if (c >= 0 && p >= 0) s = c > p ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (c >= 0) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  if (!isFinite(n)) return null;
  return Math.round((neg ? -n : n) * 100) / 100;
}

// ─── Columnas ───

const COLS_IMP = [
  ['fecha', /fecha/],
  ['concepto', /concepto|descrip|detalle|movimiento|referencia|establecimiento|comercio/],
  ['importe', /importe|monto|valor|pesos|\$/],
  ['debito', /debito|debe|egreso|cargo/],
  ['credito', /credito|haber|ingreso|abono/],
];

function detectarColumnas(filas) {
  let cab = -1;
  for (let i = 0; i < Math.min(25, filas.length); i++) {
    if (filas[i].some((x) => /^fecha/.test(sinAcentos(String(x)).trim()))) { cab = i; break; }
  }
  const mapa = { fecha: -1, concepto: -1, importe: -1, debito: -1, credito: -1 };
  if (cab >= 0) {
    filas[cab].forEach((x, j) => {
      const t = sinAcentos(String(x)).trim();
      if (!t || /saldo/.test(t)) return;
      const k = COLS_IMP.find(([key, re]) => mapa[key] < 0 && re.test(t) && !(key === 'importe' && /dolar|u\$s|usd/.test(t)));
      if (k) mapa[k[0]] = j;
    });
    if (mapa.debito >= 0 && mapa.credito >= 0 && mapa.importe >= 0) mapa.importe = -1;
  } else {
    // Sin encabezado: la primera columna con fechas, la más larga de texto y la última con números.
    const muestra = filas.slice(0, 30);
    const ancho = Math.max(...muestra.map((f) => f.length));
    for (let j = 0; j < ancho; j++) {
      const vals = muestra.map((f) => f[j]).filter((x) => x !== '' && x !== undefined);
      if (!vals.length) continue;
      if (mapa.fecha < 0 && vals.filter((x) => leerFechaImp(x)).length > vals.length / 2) mapa.fecha = j;
      else if (vals.filter((x) => leerImporte(x) !== null).length > vals.length / 2) mapa.importe = j;
      else if (mapa.concepto < 0) mapa.concepto = j;
    }
  }
  return { cab, mapa };
}

// ─── Propuesta de cuenta ───

const claveImp = (t) => sinAcentos(String(t || '')).replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length >= 3).slice(0, 2).join(' ');

/** Cuentas que puede tener la contrapartida: gastos para lo que sale, ingresos para lo que entra, y cuentas propias. */
function contrapartidas(sale) {
  const propias = medios().concat(inversiones(), bienes(), creditos(), deudas(), tarjetas(), prestamos()).filter((c) => c.codigo !== imp.cuenta);
  return (sale ? categoriasGasto() : categoriasIngreso()).concat(propias);
}

function sugerirCuenta(concepto, sale) {
  const validas = new Set(contrapartidas(sale).map((c) => c.codigo));
  const aprendido = leerLS(LS_IMPORTAR, {})[claveImp(concepto)];
  if (aprendido && validas.has(aprendido)) return aprendido;
  const t = sinAcentos(concepto);
  let mejor = null;
  ((app.estado && app.estado.conceptos) || []).forEach((c) => {
    const k = sinAcentos(c.concepto).trim();
    if (k.length < 4 || !t.includes(k)) return;
    const cta = c.tipo === 'gasto' ? c.debe[0] : c.tipo === 'ingreso' ? c.haber[0] : sale ? c.debe[0] : c.haber[0];
    if (cta && validas.has(cta) && (!mejor || k.length > mejor.k)) mejor = { k: k.length, cta };
  });
  if (mejor) return mejor.cta;
  // Si no, una cuenta cuyo nombre aparece en el concepto ("PANADERIA LA ESPIGA" → Panadería).
  const porNombre = contrapartidas(sale).filter((c) => sinAcentos(c.nombre).length >= 4 && t.includes(sinAcentos(c.nombre)))
    .sort((a, b) => b.nombre.length - a.nombre.length)[0];
  return porNombre ? porNombre.codigo : '';
}

// ─── Armado de la tabla ───

function armarTabla() {
  const mapa = {};
  ['fecha', 'concepto', 'importe', 'debito', 'credito'].forEach((k) => { mapa[k] = Number($('#imp-col-' + k).value); });
  const invertir = $('#imp-invertir').checked;
  const desde = Math.max(0, (Number($('#imp-desde').value) || 1) - 1);
  const tabla = [];
  imp.filas.slice(desde).forEach((f, i) => {
    const fecha = mapa.fecha >= 0 ? leerFechaImp(f[mapa.fecha]) : '';
    let monto = null;
    if (mapa.importe >= 0) monto = leerImporte(f[mapa.importe]);
    else if (mapa.debito >= 0 || mapa.credito >= 0) {
      const d = mapa.debito >= 0 ? leerImporte(f[mapa.debito]) : null;
      const c = mapa.credito >= 0 ? leerImporte(f[mapa.credito]) : null;
      if (d !== null || c !== null) monto = Math.round(((c ? Math.abs(c) : 0) - (d ? Math.abs(d) : 0)) * 100) / 100;
    }
    if (!fecha || monto === null || !C.centavos(monto)) return;
    if (invertir) monto = -monto;
    const concepto = String(mapa.concepto >= 0 ? f[mapa.concepto] : '').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Movimiento importado';
    tabla.push({ n: desde + i, fecha, concepto, monto });
  });
  return tabla.slice(0, MAX_IMPORTAR);
}

/** Busca para cada renglón una línea ya cargada en la cuenta: mismo lado, mismo monto y hasta 4 días de diferencia. */
function emparejar(tabla) {
  const usadas = new Set();
  const dias = (a, b) => Math.abs((new Date(a + 'T00:00') - new Date(b + 'T00:00')) / 86400000);
  tabla.forEach((r) => {
    const lado = r.monto < 0 ? 'haber' : 'debe';
    const v = C.centavos(Math.abs(r.monto));
    const cands = imp.lineas.filter((l) => !usadas.has(l.id + '|' + l.linea) && C.centavos(l[lado]) === v && dias(l.fecha, r.fecha) <= 4)
      .sort((a, b) => dias(a.fecha, r.fecha) - dias(b.fecha, r.fecha) || (a.conciliado === 'si') - (b.conciliado === 'si'));
    r.par = cands[0] || null;
    if (r.par) usadas.add(r.par.id + '|' + r.par.linea);
    r.cerrado = mesCerrado(r.fecha.slice(0, 7));
    r.estado = r.par ? (r.par.conciliado === 'si' ? 'ya' : 'conciliar') : r.cerrado ? 'cerrado' : 'nuevo';
    if (r.estado === 'nuevo' && r.cuenta === undefined) r.cuenta = sugerirCuenta(r.concepto, r.monto < 0);
    r.incluir = r.estado === 'conciliar' || (r.estado === 'nuevo' && !!r.cuenta);
  });
  return tabla;
}

async function prepararImportacion() {
  const tabla = armarTabla();
  $('#imp-resumen').textContent = tabla.length ? '' : 'No se encontraron renglones con fecha e importe: revisá las columnas.';
  if (!tabla.length) { imp.tabla = []; renderTablaImp(); return; }
  const fechas = tabla.map((r) => r.fecha).sort();
  const desde = fechas[0].slice(0, 7);
  const hasta = fechas[fechas.length - 1].slice(0, 7);
  const clave = imp.cuenta + desde + hasta;
  if (imp.claveLineas !== clave) {
    $('#imp-resumen').textContent = 'Buscando lo ya cargado…';
    try {
      const ls = await lineasDeMeses(desde, hasta, () => {});
      imp.lineas = ls.filter((l) => l.cuenta === imp.cuenta);
      imp.claveLineas = clave;
    } catch (e) { $('#imp-resumen').textContent = e.message; return; }
  }
  // Conserva lo que ya se eligió a mano en una pasada anterior.
  const previo = new Map(imp.tabla.map((r) => [r.n, r]));
  tabla.forEach((r) => { const p = previo.get(r.n); if (p && p.fecha === r.fecha && p.monto === r.monto && p.cuenta !== undefined) r.cuenta = p.cuenta; });
  imp.tabla = emparejar(tabla);
  renderTablaImp();
}

function renderTablaImp() {
  const t = imp.tabla;
  const cuenta = (r) => {
    if (r.estado === 'ya') return `<span class="nota">Ya cargado y conciliado: ${esc(r.par.concepto)}</span>`;
    if (r.estado === 'conciliar') return `<span class="nota">Ya cargado (${fechaCorta(r.par.fecha)}, ${esc(r.par.concepto)}): se concilia</span>`;
    if (r.estado === 'cerrado') return '<span class="nota">Mes cerrado: no se carga</span>';
    return `<select data-imp-cuenta="${r.n}" aria-label="Cuenta de ${esc(r.concepto)}">${opcionesAgrupadas(contrapartidas(r.monto < 0), r.cuenta || '', r.monto < 0 ? 'Elegí el gasto o la cuenta…' : 'Elegí el ingreso o la cuenta…')}</select>`;
  };
  $('#imp-filas').innerHTML = t.map((r) => `<tr class="imp-${r.estado}">
    <td><input type="checkbox" data-imp-incluir="${r.n}" ${r.incluir ? 'checked' : ''} ${r.estado === 'ya' || r.estado === 'cerrado' ? 'disabled' : ''} aria-label="Incluir"></td>
    <td>${fechaCorta(r.fecha)}</td><td>${esc(r.concepto)}</td>
    <td class="num ${r.monto < 0 ? 'm-gasto' : 'm-ingreso'}">${r.monto < 0 ? '−' : '+'} ${plata(Math.abs(r.monto))}</td><td>${cuenta(r)}</td></tr>`).join('');
  const nuevos = t.filter((r) => r.incluir && r.estado === 'nuevo').length;
  const conc = t.filter((r) => r.incluir && r.estado === 'conciliar').length;
  const ya = t.filter((r) => r.estado === 'ya').length;
  const sin = t.filter((r) => r.estado === 'nuevo' && !r.cuenta).length;
  if (t.length) {
    $('#imp-resumen').textContent = `${t.length} renglones: ${nuevos} para cargar, ${conc} ya ${conc === 1 ? 'cargado' : 'cargados'} para conciliar${ya ? `, ${ya} ya conciliados` : ''}${sin ? `, ${sin} sin cuenta (elegila para cargarlos)` : ''}.`
      + (imp.filas.length > MAX_IMPORTAR ? ` Se toman los primeros ${MAX_IMPORTAR}.` : '');
  }
  $('#imp-ok').disabled = !(nuevos + conc);
  $('#imp-ok').textContent = nuevos + conc ? `Importar ${nuevos + conc}` : 'Importar';
}

// ─── Diálogo ───

function abrirImportar() {
  const c = cuenta(app.mayorCuenta);
  if (!c) return;
  if (((app.estado && app.estado.version) || 0) < 16) { toast('Para importar extractos hay que pegar el script nuevo de la planilla (versión 16).', true); return; }
  if (c.moneda) { toast('Por ahora se importan solo cuentas en pesos.', true); return; }
  imp.cuenta = c.codigo;
  imp.filas = [];
  imp.tabla = [];
  imp.claveLineas = '';
  $('#imp-titulo').textContent = 'Importar a ' + c.nombre;
  $('#imp-archivo').value = '';
  $('#imp-config').hidden = true;
  $('#imp-tabla').hidden = true;
  $('#imp-resumen').textContent = '';
  $('#imp-invertir').checked = c.uso === 'tarjeta';
  $('#imp-lbl-invertir').textContent = c.uso === 'tarjeta' ? 'Las compras vienen en positivo (como en el resumen)' : 'Los gastos vienen en positivo';
  $('#imp-ok').disabled = true;
  $('#imp-ok').textContent = 'Importar';
  $('#dlg-importar').showModal();
}

async function archivoElegido() {
  const f = $('#imp-archivo').files[0];
  if (!f) return;
  try {
    imp.filas = (await leerArchivo(f)).filter((x) => x.some((v) => String(v).trim() !== ''));
  } catch (e) { toast(e.message, true); return; }
  if (!imp.filas.length) { toast('El archivo está vacío', true); return; }
  const { cab, mapa } = detectarColumnas(imp.filas);
  const ancho = Math.max(...imp.filas.slice(0, 40).map((x) => x.length));
  const nombres = Array.from({ length: ancho }, (_, j) => (cab >= 0 && String(imp.filas[cab][j] || '').trim()) || `Columna ${j + 1}`);
  ['fecha', 'concepto', 'importe', 'debito', 'credito'].forEach((k) => {
    $('#imp-col-' + k).innerHTML = '<option value="-1">—</option>' + nombres.map((n, j) => `<option value="${j}"${mapa[k] === j ? ' selected' : ''}>${esc(n)}</option>`).join('');
  });
  $('#imp-desde').value = cab + 2;
  $('#imp-config').hidden = false;
  $('#imp-tabla').hidden = false;
  await prepararImportacion();
}

async function importar(e) {
  e.preventDefault();
  const A = imp.cuenta;
  const filas = imp.tabla.filter((r) => r.incluir && (r.estado === 'conciliar' || (r.estado === 'nuevo' && r.cuenta)));
  if (!filas.length) return;
  const si = await pedir({ titulo: 'Importar', texto: `Se van a cargar ${filas.filter((r) => r.estado === 'nuevo').length} movimientos nuevos (ya conciliados) y conciliar ${filas.filter((r) => r.estado === 'conciliar').length} que ya estaban. ¿Seguimos?`, boton: 'Importar' });
  if (!si) return;
  $('#imp-ok').disabled = true;
  const aprendido = leerLS(LS_IMPORTAR, {});
  let hechos = 0;
  const errores = [];
  for (const r of filas) {
    $('#imp-resumen').textContent = `Importando ${++hechos} de ${filas.length}…`;
    try {
      if (r.estado === 'conciliar') { await api('conciliar', { id: r.par.id, linea: r.par.linea, valor: true }); continue; }
      const X = r.cuenta;
      const tx = C.tipoDe(X);
      const v = Math.abs(r.monto);
      const sale = r.monto < 0;
      let m;
      if (tx === 'gasto') m = { tipo: 'gasto', categoria: X, medio: A, monto: sale ? v : -v };
      else if (tx === 'ingreso') m = { tipo: 'ingreso', categoria: X, medio: A, monto: sale ? -v : v };
      else if (sale && (cuenta(X) || {}).uso === 'tarjeta' && (cuenta(A) || {}).uso === 'medio') m = { tipo: 'pago_tarjeta', destino: X, medio: A, monto: v, impuestos: 0 };
      else m = sale ? { tipo: 'transferencia', destino: X, medio: A, monto: v } : { tipo: 'transferencia', destino: A, medio: X, monto: v };
      const lineas = C.armarLineas(m).map((l) => (l.cuenta === A ? Object.assign(l, { conciliado: 'si' }) : l));
      await api('asientoGuardar', { id: nuevoId(), fecha: r.fecha, concepto: r.concepto, tipo: m.tipo, cuotas: '', notas: 'Importado del extracto', origen: 'importado', vencimiento: '', lineas });
      const k = claveImp(r.concepto);
      if (k) aprendido[k] = X;
    } catch (err) { errores.push(`${fechaCorta(r.fecha)} ${r.concepto}: ${err.message}`); }
  }
  guardarLS(LS_IMPORTAR, aprendido);
  $('#dlg-importar').close();
  await cargar();
  if (errores.length) toast(`Importado con ${errores.length} errores: ${errores.slice(0, 2).join(' · ')}`, true);
  else toast(`Importado ✓ (${filas.length})`);
}

document.addEventListener('DOMContentLoaded', () => {
  $('#btn-importar').addEventListener('click', abrirImportar);
  $('#imp-archivo').addEventListener('change', archivoElegido);
  $('#imp-config').addEventListener('change', prepararImportacion);
  $('#imp-filas').addEventListener('change', (e) => {
    const s = e.target.closest('[data-imp-cuenta]');
    const c = e.target.closest('[data-imp-incluir]');
    if (s) { const r = imp.tabla.find((x) => x.n === Number(s.dataset.impCuenta)); r.cuenta = s.value; r.incluir = !!s.value; renderTablaImp(); }
    if (c) { const r = imp.tabla.find((x) => x.n === Number(c.dataset.impIncluir)); r.incluir = c.checked; renderTablaImp(); }
  });
  $('#form-importar').addEventListener('submit', importar);
});
