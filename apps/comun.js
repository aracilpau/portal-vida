/* Piezas comunes de las apps del portal: fechas y guardado.
   En el PC cada app guarda un JSON en el servidor (datos/<app>.json), que lo sincroniza
   con la nube. En el móvil se guarda en el navegador y se sincroniza con la nube desde aquí. */
const Vida = (() => {
  const pad = n => String(n).padStart(2, "0");
  const clave = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fecha = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
  const hoy = () => clave(new Date());
  const sumar = (k, n) => { const d = fecha(k); d.setDate(d.getDate() + n); return clave(d); };
  const dias = (a, b) => Math.round((fecha(b) - fecha(a)) / 86400000);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const bonita = (k, o = { weekday: "long", day: "numeric", month: "long" }) => fecha(k).toLocaleDateString("es-ES", o);
  const relativa = k => { const n = dias(k, hoy()); return n === 0 ? "Hoy" : n === 1 ? "Ayer" : n === -1 ? "Mañana" : bonita(k); };

  const url = new URL("../api/data/", document.currentScript?.src || location.href).href;
  const APPS_DATOS = ["mente", "recetas", "entreno", "vida", "agenda"]; // agenda: la escribe solo el PC
  /* Dos maneras de guardar:
     - PC (portal con server.py): se habla con el servidor, que ya sincroniza con la nube.
     - Móvil (sin servidor): se guarda en el navegador y se sincroniza directamente con la
       nube (el repositorio privado de GitHub), con la clave que pegaste al conectar. */
  let servidor = null;
  /* base[app]: lo que esta página tiene cargado. En el PC se manda al guardar para que el
     servidor junte nuestros cambios con los que hayan llegado de fuera. */
  const base = {};

  // ---------- Nube (móvil) ----------
  const DUENO = /\.github\.io$/.test(location.hostname) ? location.hostname.split(".")[0] : "aracilpau";
  const REPO = `${DUENO}/portal-vida-datos`;
  const leerLS = (k, def) => { try { const v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch { return def; } };
  const escribirLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const token = () => localStorage.getItem("vida-token") || "";
  let estadoNube = { ok: null, cuando: null, error: null }; // lo enseña la pantalla de inicio

  const FALTA = Symbol("falta");
  const esObj = x => x && typeof x === "object" && !Array.isArray(x);
  function igual(a, b) {
    if (a === b) return true;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => igual(x, b[i]));
    if (esObj(a) && esObj(b)) { const ka = Object.keys(a), kb = Object.keys(b); return ka.length === kb.length && ka.every(k => k in b && igual(a[k], b[k])); }
    return false;
  }
  /* La misma regla que nube.py: lo que solo cambió un lado se queda; si los dos cambiaron
     lo mismo, gana «mio». Se baja dentro de los objetos (días, comida/cena…). */
  function fusionar(b, mio, suyo) {
    if (igual(mio, suyo)) return mio;
    if (igual(mio, b)) return suyo;
    if (igual(suyo, b)) return mio;
    if (esObj(mio) && esObj(suyo)) {
      const bb = esObj(b) ? b : {}, out = {};
      for (const k of [...Object.keys(mio), ...Object.keys(suyo).filter(k => !(k in mio))]) {
        const v = fusionar(k in bb ? bb[k] : FALTA, k in mio ? mio[k] : FALTA, k in suyo ? suyo[k] : FALTA);
        if (v !== FALTA) out[k] = v;
      }
      return out;
    }
    return mio;
  }
  const deB64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), c => c.charCodeAt(0)));
  const aB64 = s => { let bin = ""; new TextEncoder().encode(s).forEach(x => bin += String.fromCharCode(x)); return btoa(bin); };

  async function gh(metodo, nombre, cuerpo) {
    const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${nombre}`, {
      method: metodo, cache: "no-store",
      headers: { Authorization: `Bearer ${token()}`, Accept: "application/vnd.github+json" },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    if (r.status === 401 || r.status === 403) { estadoNube = { ok: false, cuando: new Date(), error: "clave" }; throw new Error("clave"); }
    return r;
  }
  async function sincronizarUna(app) {
    if (!token()) throw new Error("sin clave");
    for (let i = 0; i < 3; i++) {
      const r = await gh("GET", app + ".json");
      let nube = {}, sha;
      if (r.ok) { const j = await r.json(); nube = JSON.parse(deB64(j.content)); sha = j.sha; }
      else if (r.status !== 404) throw new Error("nube " + r.status);
      const local = leerLS("vida-" + app, {}), b = leerLS("vida-base-" + app, {});
      const junto = fusionar(b, local, nube);
      if (!igual(junto, local)) {
        if (!igual(leerLS("vida-" + app, {}), local)) continue; // se guardó algo entretanto: otra vuelta
        escribirLS("vida-" + app, junto);
      }
      if (!igual(junto, nube)) {
        const p = await gh("PUT", app + ".json", { message: "Móvil: " + app, content: aB64(JSON.stringify(junto, null, 2)), ...(sha ? { sha } : {}) });
        if (p.status === 409 || p.status === 422) continue; // el PC subió algo a la vez: otra vuelta
        if (!p.ok) throw new Error("nube " + p.status);
      }
      escribirLS("vida-base-" + app, junto);
      estadoNube = { ok: true, cuando: new Date(), error: null };
      return;
    }
  }
  const cadenas = {};
  function sincronizar(app) {
    const p = (cadenas[app] || Promise.resolve()).catch(() => {}).then(() => sincronizarUna(app));
    cadenas[app] = p;
    p.catch(e => { if (e.message !== "clave") estadoNube = { ok: false, cuando: new Date(), error: navigator.onLine ? "red" : "sin conexión" }; });
    return p;
  }
  const conTiempo = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("tiempo")), ms))]);
  /* Comprueba una clave nueva antes de guardarla. */
  async function conectar(clave) {
    clave = clave.trim();
    const r = await fetch(`https://api.github.com/repos/${REPO}/contents/`, { cache: "no-store", headers: { Authorization: `Bearer ${clave}`, Accept: "application/vnd.github+json" } });
    if (!r.ok) throw new Error(r.status === 404 || r.status === 401 || r.status === 403 ? "La clave no vale o no tiene acceso a " + REPO : "GitHub ha respondido " + r.status);
    localStorage.setItem("vida-token", clave);
    estadoNube = { ok: null, cuando: null, error: null };
  }
  function desconectar() { localStorage.removeItem("vida-token"); }

  // ---------- Cargar y guardar ----------
  async function probarServidor(ruta) {
    const r = await fetch(ruta, { cache: "no-store" });
    if (!r.ok || !(r.headers.get("content-type") || "").includes("json")) throw 0;
    servidor = true;
    return r.json();
  }
  async function cargar(app) {
    pedirPersistencia();
    try {
      const d = await probarServidor(url + app);
      base[app] = JSON.stringify(d);
      escribirLS("vida-" + app, d);
      return { datos: d, servidor: true, nube: false };
    } catch {
      servidor = false;
      if (token()) { try { await conTiempo(sincronizar(app), 8000); } catch {} }
      const d = leerLS("vida-" + app, {});
      base[app] = JSON.stringify(d);
      return { datos: d, servidor: false, nube: !!token() };
    }
  }
  let cola = Promise.resolve();
  const temporizador = {};
  function guardar(app, datos, alFallar) {
    escribirLS("vida-" + app, datos);
    const nuevo = JSON.stringify(datos);
    if (servidor === false) { // móvil: se sube a la nube enseguida (sin red se queda aquí y se sube luego)
      base[app] = nuevo;
      clearTimeout(temporizador[app]);
      if (token()) temporizador[app] = setTimeout(() => sincronizar(app).catch(() => {}), 700);
      return Promise.resolve();
    }
    const cuerpo = `{"base":${base[app] ?? "{}"},"datos":${nuevo}}`;
    base[app] = nuevo;
    cola = cola.then(async () => {
      const r = await fetch(url + app, { method: "PUT", headers: { "Content-Type": "application/json" }, body: cuerpo });
      if (!r.ok) throw 0;
      // Si el servidor ha juntado cosas nuevas de fuera, mirarCambios() lo verá y recargará.
    }).catch(() => alFallar && alFallar());
    return cola;
  }
  async function cargarTodo() {
    try {
      const d = await probarServidor(url.replace(/\/$/, ""));
      for (const a in d) base[a] = JSON.stringify(d[a]);
      return d;
    } catch {
      servidor = false;
      if (token()) { try { await conTiempo(Promise.all(APPS_DATOS.map(sincronizar)), 8000); } catch {} }
      const o = {};
      for (const a of APPS_DATOS) { o[a] = leerLS("vida-" + a, {}); base[a] = JSON.stringify(o[a]); }
      return o;
    }
  }
  const modo = () => servidor ? "servidor" : token() ? "nube" : "sin-nube";

  /* Si mientras tanto han llegado cambios de fuera, se recarga la página para enseñarlos.
     Se mira al volver a la pestaña o a la app y cada minuto, nunca mientras escribes. */
  async function mirarCambios() {
    if (document.hidden || !Object.keys(base).length || servidor === null) return;
    const el = document.activeElement;
    if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
    try {
      let d;
      if (servidor) {
        await cola;
        const r = await fetch(url.replace(/\/$/, ""), { cache: "no-store" });
        if (!r.ok) return;
        d = await r.json();
      } else {
        if (!token()) return;
        await Promise.all(Object.keys(base).map(sincronizar));
        d = Object.fromEntries(Object.keys(base).map(a => [a, leerLS("vida-" + a, {})]));
      }
      if (Object.keys(base).some(a => !igual(d[a] ?? {}, JSON.parse(base[a])))) location.reload();
    } catch {}
  }
  document.addEventListener("visibilitychange", mirarCambios);
  addEventListener("online", mirarCambios);
  setInterval(mirarCambios, 60000);

  // Pide al navegador que no borre los datos aunque falte espacio (importante en el móvil)
  let pedida = false;
  function pedirPersistencia() { if (pedida) return; pedida = true; try { navigator.storage?.persist?.(); } catch {} }

  let t;
  function aviso(texto) {
    let el = document.querySelector(".aviso-flotante");
    if (!el) { el = document.createElement("div"); el.className = "aviso-flotante"; el.setAttribute("role", "status"); document.body.append(el); }
    el.textContent = texto; el.hidden = false;
    clearTimeout(t); t = setTimeout(() => (el.hidden = true), 2000);
  }

  /* Qué se hizo un día, a partir de los datos de todas las apps.
     Lo usan el calendario global y el widget de la pantalla de inicio. */
  const ENTRENOS = { pierna: "Pierna", amrap: "AMRAP", series: "Series", escalada: "Escalada", tenis: "Tenis", padel: "Pádel", otro: "Otro" };
  function resumenDia(todo, k) {
    const comidas = todo.recetas?.comidas?.[k] || {};
    const mente = todo.mente?.progress?.days?.[k] || {};
    const entrenos = todo.entreno?.dias?.[k] || [];
    return {
      comida: comidas.comida || null,
      cena: comidas.cena || null,
      meditacion: !!mente.med,
      mente: Object.keys(mente).filter(x => mente[x]),
      entrenos,
    };
  }
  const nombreEntreno = e => e.tipo === "otro" ? (e.texto || "Otro") : e.tipo === "series" && e.detalle ? `Series · ${e.detalle}` : ENTRENOS[e.tipo] || e.tipo;

  /* Horas de una categoría del calendario (Organizador) en un día, a partir de agenda.json. */
  const indices = new WeakMap();
  function horas(todo, k, categoria) {
    const ag = todo.agenda;
    if (!ag?.bloques) return 0;
    let ix = indices.get(ag);
    if (!ix) {
      // Si dos bloques de la misma categoría se solapan (lo planificado y lo que apuntó
      // el timer), el tiempo común cuenta una sola vez.
      const min = t => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
      const tramos = {};
      for (const [dia, ini, fin, cat] of ag.bloques) ((tramos[dia] ??= {})[cat] ??= []).push([min(ini), min(fin)]);
      ix = {};
      for (const dia in tramos) for (const cat in tramos[dia]) {
        let total = 0, fin = -1;
        for (const [a, b] of tramos[dia][cat].sort((x, y) => x[0] - y[0])) {
          if (b > fin) { total += b - Math.max(a, fin); fin = b; }
        }
        (ix[dia] ??= {})[cat] = total / 60;
      }
      indices.set(ag, ix);
    }
    return ix[k]?.[categoria] || 0;
  }
  const fmtHoras = h => (Math.round(h * 10) / 10).toLocaleString("es-ES") + " h";

  /* Retos de «Mi vida»: un cuadrito por día del año, coloreado si ese día se cumplió.
     hecho(todo, k) decide; detalle(todo, k) explica (opcional); manual: se puede marcar a mano. */
  const RETOS = [
    { id: "entreno", nombre: "Entrenar", color: "#34C759",
      hecho: (t, k) => (t.entreno?.dias?.[k] || []).length > 0,
      detalle: (t, k) => (t.entreno?.dias?.[k] || []).map(nombreEntreno).join(", ") },
    { id: "meditar", nombre: "Meditar", color: "#5856D6",
      hecho: (t, k) => !!t.mente?.progress?.days?.[k]?.med },
    { id: "noche", nombre: "Examen de la noche", color: "#AF52DE",
      hecho: (t, k) => !!t.mente?.progress?.days?.[k]?.night },
    // Proyectos personales: bloques de la categoría «Proyectos» del Organizador (o a mano)
    { id: "proyectos", nombre: "3 h de proyectos personales", color: "#EAB308", manual: true,
      automatico: (t, k) => horas(t, k, "Proyectos") >= 3,
      hecho: (t, k) => horas(t, k, "Proyectos") >= 3 || !!t.vida?.manual?.proyectos?.[k],
      detalle: (t, k) => { const h = horas(t, k, "Proyectos"); return h ? fmtHoras(h) + " en el calendario" : "Pon bloques de «Proyectos» en el calendario o márcalo a mano"; } },
    // Inglés: bloques de la categoría «Inglés» del Organizador (o a mano)
    { id: "ingles", nombre: "1 h de inglés", color: "#30B0C7", manual: true,
      automatico: (t, k) => horas(t, k, "Inglés") >= 1,
      hecho: (t, k) => horas(t, k, "Inglés") >= 1 || !!t.vida?.manual?.ingles?.[k],
      detalle: (t, k) => { const h = horas(t, k, "Inglés"); return h ? fmtHoras(h) + " en el calendario" : "Pon bloques de «Inglés» en el calendario o márcalo a mano"; } },
  ];

  /* Mente Despierta: en qué día del plan estás.
     - Cada día marcado (cualquier tarea) mantiene viva la racha.
     - Si pasan más de HUECO días seguidos sin marcar nada, vuelves al día 1.
     - Al llegar al día TOPE te quedas en el nivel más alto para siempre: ya no se reinicia. */
  const MENTE_TOPE = 22, MENTE_HUECO = 2;
  const marcado = d => !!d && Object.values(d).some(Boolean);
  function tramoMente(progress, k = hoy()) {
    const days = progress?.days || {};
    const marcas = Object.keys(days).filter(d => d <= k && marcado(days[d])).sort();
    let inicio = null, ultimo = null, tope = false, reinicio = false;
    // ¿Llegó al día TOPE antes de romperse? Sigue viva hasta ultimo + HUECO + 1.
    const llego = () => dias(inicio, sumar(ultimo, MENTE_HUECO + 1)) >= MENTE_TOPE - 1;
    for (const d of marcas) {
      if (inicio === null) inicio = d;
      else if (!tope && dias(ultimo, d) - 1 > MENTE_HUECO) { if (llego()) tope = true; else inicio = d; }
      ultimo = d;
      if (!tope && dias(inicio, d) >= MENTE_TOPE - 1) tope = true;
    }
    if (inicio === null) inicio = k;
    else if (!tope && dias(ultimo, k) - 1 > MENTE_HUECO) { if (llego()) tope = true; else { inicio = k; reinicio = true; } }
    if (!tope && dias(inicio, k) >= MENTE_TOPE - 1) tope = true;
    const dia = dias(inicio, k) + 1;
    const semana = tope ? 4 : Math.min(4, Math.floor((dia - 1) / 7) + 1);
    // Días que aún puedes saltarte sin perder la racha (si hoy no marcas nada)
    const sinMarcar = marcado(days[k]) ? 0 : ultimo ? dias(ultimo, k) : 0;
    const margen = tope || !ultimo || reinicio ? null : Math.max(0, MENTE_HUECO + 1 - sinMarcar);
    return { inicio, dia, semana, tope, reinicio, ultimo, margen, hecho: marcado(days[k]) };
  }

  return { RETOS, horas, fmtHoras, modo, conectar, desconectar, estadoNube: () => estadoNube, REPO, MENTE_TOPE, MENTE_HUECO, tramoMente, pad, clave, fecha, hoy, sumar, dias, esc, bonita, relativa, cargar, guardar, cargarTodo, aviso, resumenDia, nombreEntreno, ENTRENOS };
})();
