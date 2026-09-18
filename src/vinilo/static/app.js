// Vinilo: vanilla, sin paso de build. Dos partes: izquierda se elige, derecha se descarga.

const $ = id => document.getElementById(id);

const estado = {
  destino: "",
  hallazgos: [],      // lo que ha devuelto el ultimo resolve
  puestos: new Set(), // hallazgos ya enviados a la cola, para no repetirlos
  items: new Map(),   // id -> item de la cola
  abierta: null,      // fila con los tags desplegados
  marcados: new Set(),// filas marcadas para edicion multiple
};

const CAMPOS = [
  ["title", "Título", true], ["artist", "Artista"], ["album_artist", "Artista del álbum"],
  ["album", "Álbum"], ["genre", "Género"], ["year", "Año"],
  ["track_no", "Pista"], ["disc_no", "Disco"], ["composer", "Compositor"],
];

const escapa = s => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const duracion = s => {
  if (!s && s !== 0) return "";
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, "0")}`;
};

const tamano = n => !n ? "" :
  n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.round(n / 1024) + " KB";

const miniatura = item =>
  item.status === "done" && item.path
    ? `/api/artwork?path=${encodeURIComponent(item.path)}`
    : item.video_id ? `https://i.ytimg.com/vi/${item.video_id}/default.jpg` : "";

// -- arranque -------------------------------------------------------------

async function cargar() {
  const s = await (await fetch("/api/state")).json();
  estado.destino = s.dest;
  pintaDestino();
  s.items.forEach(guarda);
  pintaCola();
}

function pintaDestino() {
  $("destino").textContent = "📁 " + estado.destino.replace(/^\/Users\/[^/]+/, "~");
}

$("destino").onclick = async () => {
  const r = await (await fetch("/api/choose-folder", { method: "POST" })).json();
  if (r.path) { estado.destino = r.path; pintaDestino(); }
};

// -- izquierda: buscar y elegir -------------------------------------------

$("buscador").onsubmit = async e => {
  e.preventDefault();
  const url = $("url").value.trim();
  if (!url) return;
  $("url").disabled = true;
  try {
    const r = await fetch("/api/resolve", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const datos = await r.json();
    if (!r.ok) { alert(datos.detail); return; }
    estado.hallazgos = datos.tracks;
    estado.puestos.clear();
    $("fuente").textContent = datos.source || "Resultado";
    const caidos = datos.tracks.filter(t => !t.available).length;
    $("cuenta-fuente").textContent =
      `${datos.tracks.length} tema${datos.tracks.length === 1 ? "" : "s"}` +
      (caidos ? ` · ${caidos} no disponible${caidos === 1 ? "" : "s"}` : "");
    $("hallazgos").hidden = false;
    pintaHallazgos();
    $("url").value = "";
  } finally {
    $("url").disabled = false;
    $("url").focus();
  }
};

function pintaHallazgos() {
  $("lista-hallazgos").innerHTML = estado.hallazgos.map((t, i) => {
    const puesto = estado.puestos.has(i);
    const clase = !t.available ? "caida" : puesto ? "puesta" : "";
    const boton = !t.available
      ? `<span class="dur">no disponible</span>`
      : puesto
        ? `<span class="dur">✓ en cola</span>`
        : `<span class="dur">${duracion(t.duration)}</span>
           <button class="secundario" data-bajar="${i}">Descargar</button>`;
    return `<div class="hallazgo ${clase}">
      <span class="num">${t.position}</span>
      <span class="nombre" title="${escapa(t.title)}">${escapa(t.title)}</span>
      ${boton}</div>`;
  }).join("");

  const quedan = estado.hallazgos.filter((t, i) => t.available && !estado.puestos.has(i)).length;
  $("todo").disabled = !quedan;
  $("todo").textContent = quedan ? `Descargar todo (${quedan})` : "Todo en cola";
}

$("lista-hallazgos").onclick = e => {
  const boton = e.target.closest("[data-bajar]");
  if (boton) encola([Number(boton.dataset.bajar)]);
};

$("todo").onclick = () => encola(
  estado.hallazgos.map((t, i) => i).filter(i =>
    estado.hallazgos[i].available && !estado.puestos.has(i)));

$("descartar").onclick = () => {
  $("hallazgos").hidden = true;
  estado.hallazgos = [];
  estado.puestos.clear();
};

async function encola(indices) {
  if (!indices.length) return;
  const tracks = indices.map(i => {
    const t = estado.hallazgos[i];
    return { url: t.url, title: t.title, video_id: t.video_id,
             position: t.position, playlist_count: t.playlist_count, duration: t.duration };
  });
  const r = await fetch("/api/add", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tracks, dest: estado.destino }),
  });
  if (!r.ok) { alert((await r.json()).detail); return; }
  indices.forEach(i => estado.puestos.add(i));
  pintaHallazgos();
}

// -- derecha: la cola -----------------------------------------------------

function guarda(item) { estado.items.set(item.id, item); }

function pintaCola() {
  const items = [...estado.items.values()];
  $("vacio").hidden = items.length > 0;
  $("cuenta-cola").textContent = items.length
    ? `${items.filter(i => i.status === "done").length}/${items.length}` : "";

  $("items").innerHTML = items.map(pintaFila).join("");
  if (estado.abierta) {
    const fila = document.querySelector(`[data-id="${estado.abierta}"]`);
    if (fila) abreTags(estado.abierta, fila);
  }
  pintaMasivo();
}

const ESTADOS = {
  pending: "en espera", active: "", done: "listo", error: "error", cancelled: "cancelado",
};

function pintaFila(item) {
  const listo = item.status === "done" && item.path;
  const pct = Math.round(item.progress * 100);
  const vel = item.speed ? ` · ${tamano(item.speed)}/s` : "";
  const mini = miniatura(item);
  const sub = listo && item.tags.artist
    ? `${escapa(item.tags.artist)}${item.tags.album ? " · " + escapa(item.tags.album) : ""}`
    : item.status === "active" ? `${pct}% · ${tamano(item.downloaded)}/${tamano(item.size)}${vel}` : "";

  return `<div class="fila ${estado.abierta === item.id ? "abierta" : ""}" data-id="${item.id}">
    <div class="cabecera-fila">
      <input type="checkbox" ${listo ? "" : "disabled"}
             ${estado.marcados.has(item.id) ? "checked" : ""} data-marca="${item.id}">
      ${mini ? `<img class="caratula" src="${mini}" alt="" loading="lazy"
                    onerror="this.style.visibility='hidden'">`
             : `<span class="caratula"></span>`}
      <div class="datos">
        <div class="titulo">${escapa(listo && item.tags.title ? item.tags.title : item.title)}</div>
        ${sub ? `<div class="sub">${sub}</div>` : ""}
        ${item.status === "active"
          ? `<div class="barra"><i style="width:${pct}%"></i></div>` : ""}
        ${item.error ? `<div class="fallo">${escapa(item.error)}</div>` : ""}
        ${item.notes.map(n => `<div class="nota">aviso: ${escapa(n)}</div>`).join("")}
      </div>
      <div class="estado ${item.status}">${item.status === "active" ? escapa(item.stage) : ESTADOS[item.status]}</div>
    </div>
  </div>`;
}

$("items").onclick = async e => {
  const marca = e.target.closest("[data-marca]");
  if (marca) {
    const id = marca.dataset.marca;
    marca.checked ? estado.marcados.add(id) : estado.marcados.delete(id);
    pintaMasivo();
    return;
  }
  const fila = e.target.closest(".fila");
  if (!fila || e.target.closest(".tags")) return;
  const item = estado.items.get(fila.dataset.id);
  if (!item || item.status !== "done" || !item.path) return;

  if (estado.abierta === item.id) {          // segundo clic: cerrar
    estado.abierta = null;
    fila.classList.remove("abierta");
    fila.querySelector(".tags")?.remove();
  } else {
    document.querySelector(".tags")?.remove();
    document.querySelector(".fila.abierta")?.classList.remove("abierta");
    estado.abierta = item.id;
    fila.classList.add("abierta");
    await abreTags(item.id, fila);
  }
};

async function abreTags(id, fila) {
  if (fila.querySelector(".tags")) return;
  const item = estado.items.get(id);
  // La verdad son los tags del fichero, no los que creimos escribir.
  const tags = await (await fetch(`/api/tags?path=${encodeURIComponent(item.path)}`)).json();
  const caja = document.createElement("div");
  caja.className = "tags";
  caja.innerHTML = `
    <div class="campos">
      ${CAMPOS.map(([clave, etiqueta, ancho]) => `
        <div class="campo ${ancho ? "ancho" : ""}">
          <label>${etiqueta}</label>
          <input data-tag="${clave}" value="${escapa(tags[clave] ?? "")}">
        </div>`).join("")}
    </div>
    <div class="pie-tags">
      <span class="ruta" title="${escapa(item.path)}">${escapa(item.path)}</span>
      <span class="guardado" data-ok hidden>guardado</span>
      <button class="principal" data-guardar>Guardar</button>
    </div>`;
  fila.append(caja);

  caja.querySelector("[data-guardar]").onclick = async () => {
    const nuevos = {};
    caja.querySelectorAll("[data-tag]").forEach(i => { nuevos[i.dataset.tag] = i.value.trim(); });
    const r = await fetch("/api/tags", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: item.path, tags: nuevos }),
    });
    const datos = await r.json();
    if (!r.ok) { alert(datos.detail); return; }
    item.tags = { ...item.tags, ...nuevos };
    const ok = caja.querySelector("[data-ok]");
    ok.textContent = datos.problems.length ? `guardado, ${datos.problems.length} campo(s) rechazado(s)` : "guardado";
    ok.hidden = false;
    setTimeout(() => { ok.hidden = true; }, 2500);
    // Refresca titulo y subtitulo sin cerrar el editor.
    const cab = fila.querySelector(".titulo");
    if (cab && nuevos.title) cab.textContent = nuevos.title;
  };
}

// -- edicion de varios a la vez -------------------------------------------

function pintaMasivo() {
  const n = estado.marcados.size;
  $("masivo").hidden = n < 2;
  $("cuenta-sel").textContent = `${n} temas seleccionados`;
}

$("quitar-sel").onclick = () => { estado.marcados.clear(); pintaCola(); };

$("aplicar").onclick = async () => {
  const tags = {};
  ["artist", "album_artist", "album", "genre", "year"].forEach(c => {
    const v = $("m-" + c).value.trim();
    if (v) tags[c] = v;
  });
  if (!Object.keys(tags).length) return;
  const paths = [...estado.marcados].map(id => estado.items.get(id)?.path).filter(Boolean);
  const r = await fetch("/api/tags/bulk", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ paths, tags }),
  });
  const datos = await r.json();
  estado.marcados.forEach(id => {
    const item = estado.items.get(id);
    if (item) item.tags = { ...item.tags, ...tags };
  });
  $("aviso-masivo").textContent = `${datos.changed} de ${paths.length} actualizados`;
  setTimeout(() => { $("aviso-masivo").textContent = ""; }, 3000);
  pintaCola();
};

// -- el socket ------------------------------------------------------------

function conecta() {
  const ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onmessage = e => {
    const msg = JSON.parse(e.data);
    if (msg.kind === "state") { estado.items.clear(); msg.items.forEach(guarda); }
    else if (msg.kind === "added") msg.items.forEach(guarda);
    else if (msg.kind === "update") guarda(msg.item);
    pintaCola();
  };
  // El servidor se reinicia al empaquetar; la pagina debe volver sola.
  ws.onclose = () => setTimeout(conecta, 1000);
}

cargar();
conecta();
