// MegaMusic: vanilla, sin paso de build. Dos partes: izquierda se elige, derecha se descarga.

// $, escapa y duracion vienen de comun.js.

const estado = {
  destino: "",
  itunes: "",          // carpeta que Musica vigila
  itunesSugerida: "",  // donde crearla si aun no existe
  ultimaUrl: "",       // para poder reintentar pidiendo el mix entero
  avisoMix: false,
  avisoSpotify: false,
  sinVideo: 0,
  modo: "listas",      // donde se busca cuando se escribe texto
  fuente: "listas",    // de donde salio lo que hay en el panel: listas o discos
  listas: [],          // resultados de buscar listas o discos
  canciones: [],       // canciones de la lista abierta
  puestasCanciones: new Set(),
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
  estado.itunes = s.itunes_dir || "";
  estado.itunesSugerida = s.itunes_sugerida || "";
  pintaCarpetas();
  s.items.forEach(guarda);
  pintaCola();
}

const corto = ruta => ruta.replace(/^\/Users\/[^/]+/, "~");

function pintaCarpetas() {
  $("destino").textContent = "📁 " + corto(estado.destino);
  const b = $("carpeta-itunes");
  b.textContent = estado.itunes ? "🎵 " + corto(estado.itunes) : "🎵 Elegir carpeta de Música";
  b.classList.toggle("sin-configurar", !estado.itunes);
}

// Los ajustes se recuerdan entre sesiones: el destino ya no se pierde al cerrar.
const guardaAjustes = cambios =>
  fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" },
                           body: JSON.stringify(cambios) });

$("destino").onclick = async () => {
  const r = await (await fetch("/api/choose-folder", { method: "POST" })).json();
  if (!r.path) return;
  estado.destino = r.path;
  pintaCarpetas();
  await guardaAjustes({ dest: r.path });
};

$("carpeta-itunes").onclick = async () => {
  if (!estado.itunes) {
    // La sugerencia se pide aqui y no al cargar: calcularla mira el disco de la
    // biblioteca, y hacerlo al arrancar disparaba el permiso de macOS cada vez.
    const s = await (await fetch("/api/itunes/sugerencia")).json();
    if (s.detectada) {                       // ya existia, solo habia que mirar
      await guardaAjustes({ itunes_dir: s.detectada });
      estado.itunes = s.detectada;
      pintaCarpetas();
      return;
    }
    if (s.path && confirm(`Música todavía no ha creado su carpeta de importación automática.\n\n` +
                          `¿La creo en ${corto(s.path)}?\n\n` +
                          `(Cancela si prefieres elegir otra carpeta a mano.)`)) {
      const r = await fetch("/api/itunes/crear", { method: "POST" });
      const d = await r.json();
      if (!r.ok) { alert(d.detail); return; }
      estado.itunes = d.itunes_dir;
      pintaCarpetas();
      return;
    }
  }
  const r = await (await fetch("/api/choose-folder", { method: "POST" })).json();
  if (!r.path) return;
  estado.itunes = r.path;
  pintaCarpetas();
  await guardaAjustes({ itunes_dir: r.path });
};

// Reiniciar de verdad: vaciar la cola y volver a la pantalla inicial. Recargar
// a secas no servia, porque la cola vive en el servidor y volvia entera.
// Sin confirmacion: no borra ficheros, solo vacia la lista. Lo unico que
// sobrevive es la descarga en curso, que no se puede cortar limpiamente.
$("recargar").onclick = async () => {
  await fetch("/api/items/limpiar?todo=true", { method: "POST" });
  location.reload();
};

// -- izquierda: buscar y elegir -------------------------------------------

async function busca(url, todo = false) {
  $("url").disabled = true;
  $("error-busqueda").hidden = true;
  $("buscando").hidden = false;
  $("buscando-texto").textContent = "Buscando…";
  try {
    const r = await fetch("/api/resolve", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, todo }),
    });
    const datos = await r.json();
    if (!r.ok) {
      $("error-busqueda").textContent = datos.detail || "No pude leer esa URL.";
      $("error-busqueda").hidden = false;
      return;
    }
    estado.ultimaUrl = url;
    estado.avisoMix = datos.aviso === "mix";
    estado.avisoSpotify = datos.aviso === "spotify";
    estado.sinVideo = datos.sin_video || 0;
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
  } catch (error) {
    // Un fallo aqui dejaba la pantalla muda y parecia que no habia pasado nada.
    $("error-busqueda").textContent = "No pude conectar con el servidor: " + error.message;
    $("error-busqueda").hidden = false;
  } finally {
    $("buscando").hidden = true;
    $("url").disabled = false;
    $("url").focus();
  }
}

$("buscador").onsubmit = e => {
  e.preventDefault();
  const texto = $("url").value.trim();
  if (!texto) return;
  // Una URL siempre se resuelve, este el modo que este: es inequivoca.
  if (PARECE_URL.test(texto)) return busca(texto);
  if (estado.modo === "youtube") return buscaYoutube(texto);
  buscaCatalogo(texto, estado.modo);   // listas o discos
};

document.querySelector(".modos").onclick = e => {
  const boton = e.target.closest("[data-modo]");
  if (!boton) return;
  estado.modo = boton.dataset.modo;
  document.querySelectorAll(".modo").forEach(b =>
    b.classList.toggle("activo", b === boton));
  $("url").placeholder = {
    youtube: "Busca en YouTube («camela directo») o pega una URL",
    discos: "Busca un disco («camela rebobinando») o pega una URL",
    listas: "Busca listas («verano 2026») o pega una URL",
  }[estado.modo];
  $("url").focus();
};

async function buscaYoutube(consulta) {
  $("url").disabled = true;
  $("error-busqueda").hidden = true;
  $("buscando").hidden = false;
  $("buscando-texto").textContent = `Buscando «${consulta}» en YouTube…`;
  $("listas").hidden = true;
  try {
    const r = await fetch(`/api/youtube?q=${encodeURIComponent(consulta)}`);
    const d = await r.json();
    if (!r.ok) {
      $("error-busqueda").textContent = d.detail || "No pude buscar.";
      $("error-busqueda").hidden = false;
      return;
    }
    // Mismo formato que lo resuelto de una URL: se reaprovecha el panel.
    estado.hallazgos = d.videos;
    estado.puestos.clear();
    estado.avisoMix = estado.avisoSpotify = false;
    $("fuente").textContent = `YouTube: «${consulta}»`;
    $("cuenta-fuente").textContent = `${d.videos.length} resultados`;
    $("hallazgos").hidden = false;
    pintaHallazgos();
  } catch (error) {
    $("error-busqueda").textContent = "No pude conectar con el servidor: " + error.message;
    $("error-busqueda").hidden = false;
  } finally {
    $("buscando").hidden = true;
    $("url").disabled = false;
  }
}

// -- buscador de listas ---------------------------------------------------

async function buscaCatalogo(consulta, tipo) {
  $("url").disabled = true;
  $("error-busqueda").hidden = true;
  $("buscando").hidden = false;
  $("buscando-texto").textContent =
    `Buscando ${tipo === "discos" ? "discos" : "listas"} de «${consulta}»…`;
  $("hallazgos").hidden = true;
  try {
    const r = await fetch(`/api/${tipo}?q=${encodeURIComponent(consulta)}`);
    const d = await r.json();
    if (!r.ok) {
      $("error-busqueda").textContent = d.detail || "No pude buscar.";
      $("error-busqueda").hidden = false;
      return;
    }
    estado.listas = d.listas;
    estado.fuente = tipo;
    estado.canciones = [];
    $("listas-titulo").textContent =
      `${tipo === "discos" ? "Discos" : "Listas"} de «${consulta}»`;
    $("listas-cuenta").textContent = `${d.listas.length}`;
    $("listas").hidden = false;
    pintaListas();
  } catch (error) {
    $("error-busqueda").textContent = "No pude conectar con el servidor: " + error.message;
    $("error-busqueda").hidden = false;
  } finally {
    $("buscando").hidden = true;
    $("url").disabled = false;
  }
}

function pintaListas() {
  $("listas-contenido").innerHTML = estado.listas.length
    ? estado.listas.map((l, i) => `
        <div class="lista" data-lista="${i}">
          ${l.portada ? `<img src="${escapa(l.portada)}" alt="" loading="lazy">`
                      : `<span class="img"></span>`}
          <div class="datos">
            <div class="nombre">${escapa(l.titulo)}</div>
            <div class="autor">${escapa(l.autor)}</div>
          </div>
          <span class="temas">${l.temas} temas</span>
        </div>`).join("")
    : `<div class="vacio">Ninguna lista con ese nombre.</div>`;
}

$("listas-cerrar").onclick = () => {
  if (estado.canciones.length) {   // si hay una lista abierta, volver atras
    estado.canciones = [];
    $("listas-titulo").textContent = $("listas-titulo").dataset.anterior || "Listas";
    $("listas-cuenta").textContent = estado.listas.length;
    pintaListas();
    return;
  }
  $("listas").hidden = true;
  estado.listas = [];
};

$("listas-contenido").onclick = async e => {
  const fila = e.target.closest("[data-lista]");
  if (fila) return abreLista(estado.listas[Number(fila.dataset.lista)]);

  const boton = e.target.closest("[data-cancion]");
  if (!boton) return;
  const indice = Number(boton.dataset.cancion);
  boton.disabled = true;
  boton.textContent = "Buscando…";
  try {
    const r = await fetch("/api/listas/encolar", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tags: estado.canciones[indice] }),
    });
    const d = await r.json();
    if (!r.ok) { boton.textContent = "no encontrada"; boton.title = d.detail || ""; return; }
    estado.puestasCanciones.add(indice);
    pintaCanciones();
  } catch (error) {
    boton.disabled = false;
    boton.textContent = "Descargar";
  }
};

async function abreLista(lista) {
  $("listas-titulo").dataset.anterior = $("listas-titulo").textContent;
  $("buscando").hidden = false;
  $("buscando-texto").textContent = `Abriendo «${lista.titulo}»…`;
  try {
    const r = await fetch(`/api/${estado.fuente}/${lista.id}`);
    const d = await r.json();
    if (!r.ok) { alert(d.detail); return; }
    estado.canciones = d.canciones;
    estado.puestasCanciones.clear();
    $("listas-titulo").textContent = d.titulo;
    $("listas-cuenta").textContent = `${d.canciones.length} temas`;
    pintaCanciones();
  } finally {
    $("buscando").hidden = true;
  }
}

function pintaCanciones() {
  $("listas-contenido").innerHTML = estado.canciones.map((c, i) => {
    const puesta = estado.puestasCanciones.has(i);
    return `<div class="cancion ${puesta ? "puesta" : ""}">
      <span class="num">${c.track_no || i + 1}</span>
      <div class="datos">
        <div class="tema">${escapa(c.title)}</div>
        <div class="quien">${escapa(c.artist)}${c.album ? " · " + escapa(c.album) : ""}</div>
      </div>
      <span class="dur">${duracion(c.duration)}</span>
      ${puesta ? `<span class="dur">✓ en cola</span>`
               : `<button class="secundario" data-cancion="${i}">Descargar</button>`}
    </div>`;
  }).join("");
}

function pintaHallazgos() {
  // Los mixes se generan al vuelo y sin tu sesion: ni coinciden con los que ves
  // en el navegador ni salen dos veces iguales. Mejor decirlo que sorprender.
  const cabeceraSpotify = estado.avisoSpotify
    ? `<div class="aviso-lista">Datos tomados de Spotify; el audio se baja de YouTube.
       Debajo de cada tema verás qué vídeo ha encontrado.
       ${estado.sinVideo ? `<br><strong>${estado.sinVideo}</strong> sin candidato aceptable:
         esos no se pueden descargar.` : ""}</div>`
    : "";
  const cabecera = cabeceraSpotify || estado.avisoMix
    ? `<div class="aviso-lista">Es un mix automático: YouTube lo genera al momento, así que
       no coincide con el que ves en tu navegador ni sale igual dos veces.
       Te muestro los primeros ${estado.hallazgos.length}.
       <a href="#" id="ver-mix">Ver más</a>.
       <br>Si quieres un tema concreto, pega su URL; y para algo estable, una lista
       normal o un álbum.</div>`
    : "";
  $("lista-hallazgos").innerHTML = cabecera + estado.hallazgos.map((t, i) => {
    const puesto = estado.puestos.has(i);
    const clase = !t.available ? "caida" : puesto ? "puesta" : "";
    const boton = !t.available
      ? `<span class="dur">sin vídeo</span>`
      : puesto
        ? `<span class="dur">✓ en cola</span>`
        : `<span class="dur">${duracion(t.duration)}</span>
           <button class="secundario" data-bajar="${i}">Descargar</button>`;
    // Con Spotify importa ver que ha encontrado: la nota avisa de los dudosos.
    const hallado = t.encontrado
      ? `<div class="encontrado ${t.encontrado.nota < 6 ? "dudoso" : ""}">
           ${t.encontrado.nota < 6 ? "⚠ " : "↳ "}${escapa(t.encontrado.titulo)}
           <span class="canal">· ${escapa(t.encontrado.canal)}
           · ${duracion(t.encontrado.duracion)}</span></div>`
      : (estado.avisoSpotify ? `<div class="encontrado dudoso">⚠ no he encontrado este tema</div>` : "");
    return `<div class="hallazgo-bloque">
      <div class="hallazgo ${clase}">
        <span class="num">${t.position}</span>
        <span class="nombre" title="${escapa(t.title)}">${escapa(t.title)}</span>
        ${boton}</div>
      ${hallado}</div>`;
  }).join("");

  const quedan = estado.hallazgos.filter((t, i) => t.available && !estado.puestos.has(i)).length;
  $("todo").disabled = !quedan;
  $("todo").textContent = quedan ? `Descargar todo (${quedan})` : "Todo en cola";
}

$("lista-hallazgos").onclick = e => {
  if (e.target.id === "ver-mix") {
    e.preventDefault();
    estado.avisoMix = false;
    busca(estado.ultimaUrl, true);
    return;
  }
  const boton = e.target.closest("[data-bajar]");
  if (boton) encola([Number(boton.dataset.bajar)]);
};

$("todo").onclick = () => {
  const indices = estado.hallazgos.map((t, i) => i)
    .filter(i => estado.hallazgos[i].available && !estado.puestos.has(i));
  // Las descargas van de una en una: 200 temas son horas. Mejor preguntar.
  if (indices.length > 25) {
    const minutos = Math.round(indices.length * 25 / 60);
    if (!confirm(`Vas a encolar ${indices.length} temas.\n\n` +
                 `Se descargan de uno en uno, así que tardará alrededor de ${minutos} minutos.\n\n` +
                 `¿Sigo?`)) return;
  }
  encola(indices);
};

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
             position: t.position, playlist_count: t.playlist_count,
             duration: t.duration, tags: t.tags || null };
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

  // El check de la cabecera solo manda sobre lo que ya esta descargado.
  const listos = items.filter(i => i.status === "done" && i.path);
  const marca = $("marca-todos");
  marca.disabled = !listos.length;
  marca.checked = listos.length > 0 && listos.every(i => estado.marcados.has(i.id));
  marca.indeterminate = !marca.checked && listos.some(i => estado.marcados.has(i.id));

  $("limpiar").hidden = !items.some(i => i.status !== "active" && i.status !== "pending");
  $("items").innerHTML = items.map(pintaFila).join("");
  if (estado.abierta) {
    const fila = document.querySelector(`[data-id="${estado.abierta}"]`);
    if (fila) abreTags(estado.abierta, fila);
  }
  pintaMasivo();
}

/* Repinta UNA fila, dejando las demas intactas.
 *
 * Reemplazar la lista entera en cada evento del socket se tragaba clics: si el
 * DOM se regeneraba entre el mousedown y el mouseup, el navegador no llegaba a
 * disparar el click y la casilla se quedaba marcada sin que el usuario lo
 * supiera. Con descargas en marcha eso pasaba varias veces por segundo. */
function refrescaFila(item) {
  const fila = $("items").querySelector(`[data-id="${item.id}"]`);
  if (!fila) { pintaCola(); return; }          // es nueva: toca lista completa
  if (fila.querySelector(".tags")) return;     // con el editor abierto, ni tocarla

  const nueva = document.createElement("div");
  nueva.innerHTML = pintaFila(item);
  fila.replaceWith(nueva.firstElementChild);
  cabeceraCola();
}

/* Lo de la cabecera si depende del conjunto, asi que se recalcula siempre. */
function cabeceraCola() {
  const items = [...estado.items.values()];
  const listos = items.filter(i => i.status === "done" && i.path);
  const marca = $("marca-todos");
  marca.disabled = !listos.length;
  marca.checked = listos.length > 0 && listos.every(i => estado.marcados.has(i.id));
  marca.indeterminate = !marca.checked && listos.some(i => estado.marcados.has(i.id));
  $("cuenta-cola").textContent = items.length
    ? `${items.filter(i => i.status === "done").length}/${items.length}` : "";
  $("limpiar").hidden = !items.some(i => i.status !== "active" && i.status !== "pending");
  pintaMasivo();
}

const ESTADOS = {
  pending: "en espera", active: "", done: "✓", error: "error", cancelled: "cancelado",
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
      ${item.status === "active" ? "" : `<button class="quitar" data-quitar="${item.id}"
              title="Quitar de la lista. El fichero se queda donde está.">✕</button>`}
    </div>
  </div>`;
}

// Borra de verdad: los MP3 a la papelera y la lista vacia. Lo que se esta
// descargando se queda, porque su fichero aun no esta terminado.
$("limpiar").onclick = async () => {
  const ids = [...estado.items.values()]
    .filter(i => i.status !== "active").map(i => i.id);
  if (!ids.length) return;
  const conFichero = [...estado.items.values()]
    .filter(i => i.status !== "active" && i.path).length;
  if (!confirm(`¿Borrar ${ids.length} tema(s) de la lista?\n\n` +
               (conFichero ? `${conFichero} MP3 irán a la papelera, de donde puedes recuperarlos.`
                           : "Ninguno tiene fichero que borrar."))) return;
  const r = await fetch("/api/items/borrar", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
  const d = await r.json();
  const fallos = d.results.length - d.borrados;
  if (fallos) alert(`${d.borrados} borrados, ${fallos} no se pudieron borrar.`);
};

$("items").onclick = async e => {
  const quitar = e.target.closest("[data-quitar]");
  if (quitar) {
    e.stopPropagation();
    const id = quitar.dataset.quitar;
    estado.marcados.delete(id);
    if (estado.abierta === id) estado.abierta = null;
    await fetch("/api/items/quitar", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [id] }),
    });
    return;
  }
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
  const respuesta = await fetch(`/api/tags?path=${encodeURIComponent(item.path)}`);
  const caja = document.createElement("div");
  caja.className = "tags";
  if (!respuesta.ok) {
    // Lo han movido o borrado por fuera: mejor decirlo que abrir un editor inutil.
    caja.innerHTML = `<div class="fallo">El fichero ya no está en ${escapa(item.path)}.
      Lo habrás movido o borrado desde el Finder.</div>`;
    fila.append(caja);
    return;
  }
  const tags = await respuesta.json();
  caja.innerHTML = `
    <div class="campos">
      ${CAMPOS.map(([clave, etiqueta, ancho]) => `
        <div class="campo ${ancho ? "ancho" : ""}">
          <label>${etiqueta}</label>
          <input data-tag="${clave}" value="${escapa(tags[clave] ?? "")}">
        </div>`).join("")}
    </div>
    <audio class="escucha" controls preload="none"
           src="/api/audio?path=${encodeURIComponent(item.path)}"></audio>
    <div class="pie-tags">
      <span class="ruta" title="${escapa(item.path)}">${escapa(item.path)}</span>
      <span class="guardado" data-ok hidden></span>
      <button class="secundario" data-finder>Ver en el Finder</button>
      <button class="secundario peligro" data-borrar
              title="Manda el MP3 a la papelera y lo quita de la lista">Borrar de disco</button>
      <button class="secundario" data-itunes>Mover a Música</button>
      <button class="principal" data-guardar>Actualizar tags</button>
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
    avisa(caja, datos.problems.length
      ? `guardado, ${datos.problems.length} campo(s) rechazado(s)` : "tags actualizados");
    // Refresca titulo y subtitulo sin cerrar el editor.
    const cab = fila.querySelector(".titulo");
    if (cab && nuevos.title) cab.textContent = nuevos.title;
  };

  caja.querySelector("[data-borrar]").onclick = async () => {
    const nombre = item.tags.title || item.title;
    if (!confirm(`¿Mandar «${nombre}» a la papelera?\n\nSe quita de la lista y el MP3 va a la papelera, de donde puedes recuperarlo.`)) return;
    const r = await fetch("/api/items/borrar", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [item.id] }),
    });
    const d = await r.json();
    if (!d.borrados) { avisa(caja, d.results?.[0]?.error || "no se pudo borrar"); return; }
    // El socket avisa del borrado y la fila desaparece sola.
  };

  caja.querySelector("[data-finder]").onclick = async () => {
    const r = await fetch("/api/revelar", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: item.path }),
    });
    if (!r.ok) avisa(caja, "ese fichero ya no está ahí");
  };

  caja.querySelector("[data-itunes]").onclick = async e => {
    if (!estado.itunes) { alert("Configura antes la carpeta de Música, arriba a la izquierda."); return; }
    e.target.disabled = true;
    const r = await fetch("/api/itunes/mover", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: item.path }),
    });
    const datos = await r.json();
    if (!r.ok) { alert(datos.detail); e.target.disabled = false; return; }
    // El fichero ya no esta donde estaba: la fila tiene que reflejarlo.
    item.path = datos.path;
    item.notes = [...item.notes, "movido a la carpeta de Música"];
    e.target.textContent = "En Música ✓";
    caja.querySelector(".ruta").textContent = datos.path;
    caja.querySelector(".escucha").src = `/api/audio?path=${encodeURIComponent(datos.path)}`;
    avisa(caja, "");
  };
}

function avisa(caja, texto) {
  const ok = caja.querySelector("[data-ok]");
  if (!texto) { ok.hidden = true; return; }
  ok.textContent = texto;
  ok.hidden = false;
  setTimeout(() => { ok.hidden = true; }, 2500);
}

// -- edicion de varios a la vez -------------------------------------------

function pintaMasivo() {
  const n = estado.marcados.size;
  $("masivo").hidden = n < 2;
  $("cuenta-sel").textContent = `${n} temas seleccionados`;
}

$("marca-todos").onclick = e => {
  const listos = [...estado.items.values()].filter(i => i.status === "done" && i.path);
  // Si habia una seleccion parcial, el gesto natural es limpiarla, no ampliarla.
  const habiaParcial = listos.some(i => estado.marcados.has(i.id))
    && !listos.every(i => estado.marcados.has(i.id));
  if (habiaParcial || !e.target.checked) estado.marcados.clear();
  else listos.forEach(i => estado.marcados.add(i.id));
  pintaCola();
};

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

$("borrar-todos").onclick = async () => {
  const ids = [...estado.marcados];
  if (!ids.length) return;
  if (!confirm(`¿Mandar ${ids.length} tema(s) a la papelera?\n\n` +
               `Se quitan de la lista y los MP3 van a la papelera, de donde puedes recuperarlos.`)) return;
  const r = await fetch("/api/items/borrar", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
  const d = await r.json();
  const fallos = d.results.length - d.borrados;
  $("aviso-masivo").textContent =
    `${d.borrados} a la papelera` + (fallos ? `, ${fallos} sin borrar` : "");
  setTimeout(() => { $("aviso-masivo").textContent = ""; }, 4000);
  estado.marcados.clear();
};

$("mover-todos").onclick = async e => {
  if (!estado.itunes) { alert("Configura antes la carpeta de Música, arriba a la izquierda."); return; }
  const marcados = [...estado.marcados]
    .map(id => estado.items.get(id)).filter(i => i && i.path);
  if (!marcados.length) return;

  // Mover toca la biblioteca de Musica y no se deshace solo: mejor confirmar
  // con la cuenta delante, que es justo lo que se presta a equivocarse.
  const lista = marcados.slice(0, 5).map(i => `· ${i.tags.title || i.title}`).join("\n");
  const resto = marcados.length > 5 ? `\n… y ${marcados.length - 5} más` : "";
  if (!confirm(`Vas a mover ${marcados.length} tema(s) a la carpeta de Música:\n\n` +
               lista + resto)) return;

  e.target.disabled = true;
  const r = await fetch("/api/itunes/mover-varios", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ paths: marcados.map(i => i.path) }),
  });
  const datos = await r.json();
  e.target.disabled = false;
  if (!r.ok) { alert(datos.detail); return; }

  // Los que se movieron cambian de sitio; los que no, lo dicen en su fila.
  const porRuta = new Map(datos.results.map(x => [x.path, x]));
  marcados.forEach(item => {
    const res = porRuta.get(item.path);
    if (!res) return;
    if (res.ok) {
      item.path = res.final;
      item.notes = [...item.notes, "movido a la carpeta de Música"];
    } else {
      item.notes = [...item.notes, `no se pudo mover: ${res.error}`];
    }
  });
  const fallos = datos.results.length - datos.moved;
  $("aviso-masivo").textContent =
    `${datos.moved} movido(s) a Música` + (fallos ? `, ${fallos} sin mover` : "");
  setTimeout(() => { $("aviso-masivo").textContent = ""; }, 4000);
  estado.marcados.clear();
  pintaCola();
};

// -- el socket ------------------------------------------------------------

function conecta() {
  const ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onmessage = e => {
    const msg = JSON.parse(e.data);
    // Live tambien sigue la cola: de ahi sabe cuando una cancion llega a Musica.
    document.dispatchEvent(new CustomEvent("cola-descargas", { detail: msg }));
    if (msg.kind === "state") { estado.items.clear(); msg.items.forEach(guarda); }
    else if (msg.kind === "added") msg.items.forEach(guarda);
    else if (msg.kind === "update") {
      // Camino rapido: una fila cambia, la lista no se reconstruye.
      guarda(msg.item);
      refrescaFila(msg.item);
      return;
    }
    else if (msg.kind === "resolviendo") {
      // Sin cifra de temas: no se sabe hasta el final. La pagina si es exacta.
      $("buscando-texto").textContent = msg.paginas > 1
        ? `Buscando… es una lista larga, va por la página ${msg.paginas}`
        : "Buscando…";
      return;
    }
    else if (msg.kind === "emparejando") {
      $("buscando-texto").textContent =
        `Buscando en YouTube… ${msg.hechas} de ${msg.total}`;
      return;
    }
    else if (["resuelto", "listas", "tele"].includes(msg.kind)) return;
    else if (msg.kind === "removed") msg.ids.forEach(id => {
      estado.items.delete(id);
      estado.marcados.delete(id);
      if (estado.abierta === id) estado.abierta = null;
    });
    pintaCola();
  };
  // El servidor se reinicia al empaquetar; la pagina debe volver sola.
  ws.onclose = () => setTimeout(conecta, 1000);
}

cargar();
conecta();

/* En el Mac, Inicio y Fin intentan desplazar la pagina y el cursor no se mueve.
 * Aqui llevan a las puntas de lo escrito; con mayusculas, seleccionando. */
document.addEventListener("keydown", e => {
  const c = e.target;
  if (e.key !== "Home" && e.key !== "End") return;
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
  if (!c.matches?.("input:not([type=range], [type=checkbox])")) return;
  e.preventDefault();
  const punta = e.key === "Home" ? 0 : c.value.length;
  const fijo = !e.shiftKey ? punta : c.selectionDirection === "backward" ? c.selectionEnd : c.selectionStart;
  c.setSelectionRange(Math.min(punta, fijo), Math.max(punta, fijo), punta < fijo ? "backward" : "forward");
  c.scrollLeft = punta ? c.scrollWidth : 0;
});
