// Dictado por voz: el navegador pasa la voz a texto (Web Speech API, gratis y sin clave) y
// acá se interpreta la frase con reglas simples: monto, tipo, categoría, medio de pago y fecha.
// No usa inteligencia artificial. La app siempre muestra lo entendido para confirmar.

(function (raiz) {
  'use strict';

  const normal = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ñ.,$ ]/g, ' ').replace(/\s+/g, ' ').trim();

  // ───────────── Números en palabras ─────────────

  const UNIDADES = { cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
    diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
    veinte: 20, veintiun: 21, veintiuno: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26,
    veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70,
    ochenta: 80, noventa: 90, cien: 100, ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300,
    cuatrocientos: 400, cuatrocientas: 400, quinientos: 500, quinientas: 500, seiscientos: 600, seiscientas: 600,
    setecientos: 700, setecientas: 700, ochocientos: 800, ochocientas: 800, novecientos: 900, novecientas: 900 };

  /** "2.100" → 2100 · "2,5" → 2.5 · "1.234,50" → 1234.5 */
  function leerCifra(t) {
    let s = t.replace(/\$/g, '');
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
    else if (/^\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, '');
    const n = Number(s);
    return isFinite(n) ? n : null;
  }

  /**
   * Busca el monto en la frase: cifras ("2.100", "2100") y palabras ("dos mil cien", "2 mil", "1 millón").
   * Devuelve { monto, desde, hasta } (posiciones en palabras) o null.
   */
  function leerMonto(palabras) {
    let mejor = null;
    for (let i = 0; i < palabras.length; i++) {
      let total = 0;
      let grupo = 0;
      let j = i;
      let usado = false;
      for (; j < palabras.length; j++) {
        const p = palabras[j];
        const cifra = /^\$?\d[\d.,]*$/.test(p) ? leerCifra(p) : null;
        if (cifra !== null) { grupo += cifra; usado = true; continue; }
        if (p in UNIDADES) { grupo += UNIDADES[p]; usado = true; continue; }
        if (p === 'y' && usado && j + 1 < palabras.length && palabras[j + 1] in UNIDADES) continue;
        if ((p === 'mil' || p === 'lucas' || p === 'luca') && (usado || p === 'mil')) { total += (grupo || 1) * 1000; grupo = 0; usado = true; continue; }
        if ((p === 'millon' || p === 'millones') && usado) { total += (grupo || 1) * 1e6; grupo = 0; continue; }
        if (p === 'con' && usado && j + 1 < palabras.length && /^\d{1,2}$/.test(palabras[j + 1]) && /centavo/.test(palabras[j + 2] || '')) {
          grupo += Number(palabras[j + 1]) / 100; j += 2; continue;
        }
        break;
      }
      if (usado) {
        const monto = Math.round((total + grupo) * 100) / 100;
        // Se descarta el día de una fecha ("el 3") y se prefiere el número más largo.
        const anterior = palabras[i - 1];
        const esDia = anterior === 'el' && monto <= 31 && j - i === 1;
        if (!esDia && monto > 0 && (!mejor || j - i > mejor.hasta - mejor.desde || monto > mejor.monto)) mejor = { monto, desde: i, hasta: j };
        i = j - 1;
      }
    }
    return mejor;
  }

  // ───────────── Fecha ─────────────

  const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];

  function iso(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function leerFecha(texto, hoy) {
    const h = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
    if (/\banteayer\b/.test(texto)) { h.setDate(h.getDate() - 2); return { fecha: iso(h), palabra: 'anteayer' }; }
    if (/\bayer\b/.test(texto)) { h.setDate(h.getDate() - 1); return { fecha: iso(h), palabra: 'ayer' }; }
    if (/\bhoy\b/.test(texto)) return { fecha: iso(h), palabra: 'hoy' };
    for (let i = 0; i < 7; i++) {
      if (new RegExp('\\b(el )?' + DIAS[i] + '\\b').test(texto)) {
        let atras = (h.getDay() - i + 7) % 7 || 7;
        if (atras === 7 && /\beste\b/.test(texto)) atras = 0;
        h.setDate(h.getDate() - atras);
        return { fecha: iso(h), palabra: DIAS[i] };
      }
    }
    const m = texto.match(/\bel (\d{1,2})\b/);
    if (m) {
      const dia = Number(m[1]);
      if (dia >= 1 && dia <= 31) {
        const d = new Date(h.getFullYear(), h.getMonth(), dia);
        if (d > h) d.setMonth(d.getMonth() - 1);
        return { fecha: iso(d), palabra: 'el ' + m[1] };
      }
    }
    return { fecha: iso(h), palabra: '' };
  }

  // ───────────── Cuentas ─────────────

  const VACIAS = new Set(['cta', 'cuenta', 'tarjeta', 't', 'cred', 'credito', 'debito', 'de', 'del', 'la', 'el', 'en', 'con', 'y',
    'los', 'las', 'otros', 'otras', 'gtos', 'gastos', 'pago', 'pagos', 'para']);

  function claves(nombre) {
    const n = normal(nombre).replace(/mercadopago/g, 'mercado pago').replace(/[./]/g, ' ');
    return n.split(' ').filter((p) => p.length > 1 && !VACIAS.has(p));
  }

  /** La cuenta cuyo nombre comparte más palabras con la frase. Desempata la que tiene el nombre de quien dicta. */
  function mejorCuenta(texto, cuentas, quien) {
    const t = ' ' + texto.replace(/mercadopago/g, 'mercado pago').replace(/\bmp\b/g, 'mercado pago') + ' ';
    let mejor = null;
    cuentas.forEach((c) => {
      const ks = claves(c.nombre);
      let puntos = 0;
      const halladas = [];
      ks.forEach((k) => {
        const raizK = k.length > 5 ? k.slice(0, -1) : k;
        const enTexto = t.includes(' ' + k + ' ') || (raizK !== k && t.includes(' ' + raizK));
        // También vale una palabra dicha que sea el comienzo del nombre ("master" por "mastercard").
        const prefijo = !enTexto && k.length > 4 && t.split(' ').find((w) => w.length >= 4 && k.startsWith(w));
        if (enTexto || prefijo) { puntos += k.length > 3 ? 2 : 1; halladas.push(prefijo || k); }
      });
      if (!puntos) return;
      if (quien && normal(c.nombre).includes(normal(quien))) puntos += 0.5;
      if (!mejor || puntos > mejor.puntos) mejor = { cuenta: c, puntos, halladas };
    });
    return mejor;
  }

  // ───────────── Interpretar ─────────────

  /**
   * texto: lo que dijo la persona. ctx = { medios, categoriasGasto, categoriasIngreso, conceptos, quien, hoy }
   * Devuelve { tipo, monto, categoria, medio, fecha, concepto, resaltar: [{ texto, que }] }.
   */
  function interpretar(texto, ctx) {
    const t = normal(texto);
    const palabras = t.split(' ');
    const r = { tipo: 'gasto', monto: 0, categoria: '', medio: '', fecha: '', concepto: '', resaltar: [] };

    if (/\b(cobre|cobramos|me pagaron|nos pagaron|ingreso|ingresaron|sueldo|aguinaldo|deposito|depositaron)\b/.test(t)) r.tipo = 'ingreso';
    if (/\b(resumen|pague la tarjeta|pagamos la tarjeta|pago de la tarjeta)\b/.test(t)) r.tipo = 'pago_tarjeta';

    const m = leerMonto(palabras);
    if (m) {
      r.monto = m.monto;
      r.resaltar.push({ texto: palabras.slice(m.desde, m.hasta).join(' '), que: 'monto' });
    }

    const f = leerFecha(t, ctx.hoy || new Date());
    r.fecha = f.fecha;
    if (f.palabra) r.resaltar.push({ texto: f.palabra, que: 'fecha' });

    // Medio de pago: se busca primero después de "con" / "en" / "por".
    const trasCon = (t.match(/\b(?:con|en|por|desde)\b (.*)$/) || [])[1] || '';
    const medio = mejorCuenta(trasCon, ctx.medios || [], ctx.quien) || mejorCuenta(t, ctx.medios || [], ctx.quien);
    if (medio) {
      r.medio = medio.cuenta.codigo;
      medio.halladas.forEach((k) => r.resaltar.push({ texto: k, que: 'medio' }));
    }

    // Categoría: primero un concepto ya usado, después el nombre de una categoría.
    const sinMedio = medio ? medio.halladas.reduce((s, k) => s.replace(new RegExp('\\b' + k + '\\b', 'g'), ' '), t) : t;
    let mejorConcepto = null;
    (ctx.conceptos || []).forEach((c) => {
      if (r.tipo !== 'gasto' && c.tipo !== r.tipo) return;
      const ks = claves(c.concepto);
      if (!ks.length) return;
      const n = ks.filter((k) => new RegExp('\\b' + k + '\\b').test(sinMedio)).length;
      if (n && n / ks.length >= 0.5 && (!mejorConcepto || n > mejorConcepto.n)) mejorConcepto = { c, n, ks };
    });
    if (mejorConcepto) {
      const c = mejorConcepto.c;
      r.concepto = c.concepto;
      r.tipo = c.tipo === 'ingreso' ? 'ingreso' : r.tipo;
      if (c.tipo === 'gasto') { r.categoria = c.debe[0]; if (!r.medio) r.medio = c.haber[0]; }
      if (c.tipo === 'ingreso') { r.categoria = c.haber[0]; if (!r.medio) r.medio = c.debe[0]; }
      mejorConcepto.ks.forEach((k) => r.resaltar.push({ texto: k, que: 'categoria' }));
    } else {
      const lista = r.tipo === 'ingreso' ? ctx.categoriasIngreso : ctx.categoriasGasto;
      const cat = mejorCuenta(sinMedio, lista || [], '');
      if (cat) {
        r.categoria = cat.cuenta.codigo;
        r.concepto = cat.cuenta.nombre;
        cat.halladas.forEach((k) => r.resaltar.push({ texto: k, que: 'categoria' }));
      }
    }
    if (!r.concepto) r.concepto = texto.trim().replace(/^./, (x) => x.toUpperCase()).slice(0, 60);
    return r;
  }

  const disponible = () => typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition);

  /** Escucha una frase. alParcial(texto) se llama mientras habla; devuelve una promesa con el texto final. */
  function escuchar(alParcial) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new SR();
    rec.lang = 'es-AR';
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    let final = '';
    const promesa = new Promise((ok, mal) => {
      rec.onresult = (e) => {
        let parcial = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (e.results[i].isFinal) final += e.results[i][0].transcript;
          else parcial += e.results[i][0].transcript;
        }
        if (alParcial) alParcial((final + ' ' + parcial).trim());
      };
      rec.onerror = (e) => mal(new Error(e.error === 'not-allowed' ? 'Hay que permitir el micrófono' : 'No se pudo escuchar (' + e.error + ')'));
      rec.onend = () => ok(final.trim());
    });
    rec.start();
    return { promesa, parar: () => rec.stop() };
  }

  const api = { interpretar, leerMonto: (t) => leerMonto(normal(t).split(' ')), leerFecha, normal, disponible, escuchar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.Voz = api;
})(this);
