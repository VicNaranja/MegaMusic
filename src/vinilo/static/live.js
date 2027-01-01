// Modo Live: pulsar una cancion y que suene, sin descargarla.
//
// Convive con la pantalla de descargas en la misma pagina, asi que la musica
// sigue al cambiar de una a otra. Usa $, escapa y duracion de app.js.
(() => {
  const audio = $("live-audio");

  const ICONOS = {
    suena: "M8 5v14l11-7z",
    pausa: "M6 5h4v14H6zM14 5h4v14h-4z",
    volumen: "M3 9v6h4l5 5V4L7 9zM16.5 12A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4z",
    mudo: "M3 9v6h4l5 5V4L7 9zM21 9.4 19.6 8 17 10.6 14.4 8 13 9.4l2.6 2.6L13 14.6l1.4 1.4 2.6-2.6 2.6 2.6 1.4-1.4-2.6-2.6z",
  };
  const icono = nombre => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONOS[nombre]}"/></svg>`;

  // Si fallan tantas seguidas no es cosa de la cancion, sino de la conexion:
  // seguir saltando se comeria la cola entera en segundos.
  const FALLOS_SEGUIDOS = 3;

  // La cola es una sola lista. Antes de `actual` esta lo que ya ha sonado y
  // despues lo que viene: avanzar es mover el indice, sin pasar nada de sitio.
  let cola = [];
  let actual = -1;
  let acabada = false;    // la ultima llego al final y no habia mas
  let cargando = false;
  let turno = 0;          // cambia con cada cancion; lo que llega tarde se ignora
  let fallos = 0;
  let siguienteId = 1;
  let arrastrando = false;

  // Lo que se ve en el centro. Al abrir un disco, `anterior` guarda los resultados.
  let modo = "canciones";
  let vista = null;
  let anterior = null;
  let busqueda = 0;

  // -- las canciones -------------------------------------------------------

  const deCatalogo = c => ({
    clave: "d" + c.deezer_id, titulo: c.title, artista: c.artist, album: c.album,
    duracion: c.duration, portada: c.thumbnail, video_id: "", tags: c,
  });

  const deYoutube = v => v.tags ? { ...deCatalogo(v.tags), video_id: v.video_id, sinVideo: !v.available }
    : {
      clave: "y" + v.video_id, titulo: v.title,
      artista: (v.uploader || "").replace(/ - Topic$/, ""), album: "",
      duracion: v.duration, video_id: v.video_id,
      portada: v.video_id ? `https://i.ytimg.com/vi/${v.video_id}/mqdefault.jpg` : "",
      // Sin duracion es una emision en directo o un video caido.
      sinVideo: !v.duration,
    };

  /* Las caratulas de catalogo vienen a 1000 px; en una fila de 40 sobran. */
  const portada = (url, lado) => (url || "").replace(/\/\d+x\d+-/, `/${lado}x${lado}-`);

  const img = (url, lado) => url
    ? `<img src="${escapa(portada(url, lado))}" alt="" loading="lazy" onerror="this.remove()">` : "";

  // -- reproducir ------------------------------------------------------------

  /* Averigua el video y deja su audio listo en el servidor. La promesa se
   * guarda en la cancion: adelantarla y pulsarla es el mismo trabajo. */
  function prepara(c) {
    c.lista ??= (async () => {
      const r = await fetch("/api/live/prepara", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: c.video_id, artist: c.artista,
                               title: c.titulo, duration: c.duracion }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.detail || "No se puede reproducir");
      c.video_id = d.video_id;
      c.segundos = d.duration || c.duracion;
    })().catch(error => { c.lista = null; throw error; });
    return c.lista;
  }

  async function suena(indice) {
    const c = cola[indice];
    if (!c) return;
    const mio = ++turno;
    actual = indice;
    acabada = false;
    cargando = true;
    c.error = "";
    audio.pause();
    pintaTodo();
    enfocaActual();
    try {
      await prepara(c);
      if (mio !== turno) return;
      audio.src = `/api/live/audio/${c.video_id}`;
      await audio.play();
      if (mio !== turno) return;
      cargando = false;
      fallos = 0;
      pintaTodo();
      adelanta();
    } catch (error) {
      if (mio !== turno) return;
      cargando = false;
      // Pausar mientras carga corta el play(): no es un fallo de la cancion.
      if (error.name === "AbortError" || error.name === "NotAllowedError") { pintaTodo(); return; }
      falla(c, error.name === "NotSupportedError" ? "No se ha podido reproducir" : error.message);
    }
  }

  function falla(c, mensaje) {
    c.error = mensaje;
    fallos++;
    audio.removeAttribute("src");
    audio.load();
    if (fallos < FALLOS_SEGUIDOS && actual + 1 < cola.length) suena(actual + 1);
    else { fallos = 0; pintaTodo(); }
  }

  /* Prepara la siguiente mientras suena esta, para que entre sin esperas. */
  function adelanta() {
    const c = cola[actual + 1];
    if (c && !audio.paused) prepara(c).catch(() => {});  // ya avisara al tocarle
  }

  function siguiente() {
    if (actual + 1 < cola.length) return suena(actual + 1);
    acabada = true;
    pintaTodo();
  }

  function previa() {
    // Como en cualquier reproductor: a mitad de cancion, vuelve al principio.
    if (audio.currentTime > 3 || actual <= 0) { audio.currentTime = 0; return; }
    suena(actual - 1);
  }

  function alterna() {
    if (cargando) return;
    if (actual < 0) return suena(0);
    if (acabada) return suena(actual + 1 < cola.length ? actual + 1 : actual);
    if (!audio.currentSrc || !audio.hasAttribute("src")) return suena(actual);
    audio.paused ? audio.play().catch(() => {}) : audio.pause();
  }

  const largo = () => cola[actual]?.segundos || cola[actual]?.duracion || 0;

  // -- cambiar la cola ---------------------------------------------------------

  const nueva = c => ({ ...c, id: siguienteId++, lista: null, error: "" });

  /* Entra justo detras de la que suena: lo que habia en espera no se pierde. */
  function ponYa(canciones) {
    const buenas = canciones.filter(c => !c.sinVideo).map(nueva);
    if (!buenas.length) return;
    cola.splice(actual + 1, 0, ...buenas);
    suena(actual + 1);
  }

  function anade(canciones) {
    cola.push(...canciones.filter(c => !c.sinVideo).map(nueva));
    pintaTodo();
    adelanta();
  }

  function quita(id) {
    const i = cola.findIndex(c => c.id === id);
    if (i < 0) return;
    const eraLaQueSuena = i === actual;
    cola.splice(i, 1);
    if (!eraLaQueSuena) {
      if (i < actual) actual--;
      pintaTodo();
      adelanta();
      return;
    }
    if (i < cola.length) return suena(i);
    para();
    actual = cola.length - 1;
    acabada = actual >= 0;
    pintaTodo();
  }

  function para() {
    turno++;
    cargando = false;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }

  /* Se queda solo lo que esta sonando. */
  function vacia() {
    const c = cola[actual];
    const viva = c && !acabada && !c.error;
    cola = viva ? [c] : [];
    actual = viva ? 0 : -1;
    acabada = false;
    if (!viva) para();
    pintaTodo();
  }

  // -- pintar -------------------------------------------------------------------

  function fila(c, { numero, ahora }) {
    return `<button class="pulsa" data-suena="${numero}" ${c.sinVideo ? "disabled" : ""}
                    title="${escapa(c.titulo)}${c.artista ? " · " + escapa(c.artista) : ""}">
      <span class="portada">${img(c.portada, 120)}${icono(ahora ? "volumen" : "suena")}</span>
      <span class="texto">
        <span class="tema">${escapa(c.titulo)}</span>
        <span class="quien">${escapa(c.artista)}${c.album ? " · " + escapa(c.album) : ""}</span>
        ${c.error ? `<span class="mal">${escapa(c.error)}</span>` : ""}
      </span>
      <span class="dur">${c.sinVideo ? "no disponible" : duracion(c.duracion)}</span>
    </button>`;
  }

  function pintaVista() {
    $("live-cabecera").hidden = !vista;
    if (!vista) return;
    $("live-titulo").textContent = vista.titulo;
    $("live-cuenta").textContent = vista.canciones
      ? `${vista.canciones.length} ${vista.canciones.length === 1 ? "canción" : "canciones"}`
      : `${vista.grupos.length} ${vista.tipo}`;
    $("live-atras").hidden = !anterior;
    // Poner cincuenta resultados de una busqueda en fila no tiene sentido;
    // un disco o una lista, si.
    const entera = Boolean(vista.entera && vista.canciones.length);
    $("live-todo").hidden = $("live-todo-cola").hidden = !entera;

    if (vista.grupos) {
      $("live-resultados").innerHTML = vista.grupos.map((g, i) => `
        <div class="tema-live"><button class="pulsa" data-abre="${i}">
          <span class="portada">${img(g.portada, 120)}</span>
          <span class="texto">
            <span class="tema">${escapa(g.titulo)}</span>
            <span class="quien">${escapa(g.autor)}</span>
          </span>
          <span class="dur">${g.temas} temas</span>
        </button></div>`).join("") || `<div class="vacio">No hay nada con ese nombre.</div>`;
      return;
    }
    const sonando = cola[actual]?.clave;
    $("live-resultados").innerHTML = vista.canciones.map((c, i) => `
      <div class="tema-live ${c.clave === sonando ? "suena-ahora" : ""}" data-clave="${escapa(c.clave)}">
        ${fila(c, { numero: i })}
        <button class="redondo" data-anade="${i}" ${c.sinVideo ? "disabled" : ""}
                title="Añadir al final de la cola" aria-label="Añadir «${escapa(c.titulo)}» a la cola">＋</button>
      </div>`).join("") || `<div class="vacio">No he encontrado canciones.</div>`;
  }

  /* Solo cambia que fila se resalta. Repintar los resultados enteros a cada
   * cambio de cancion se tragaria clics a medio dar. */
  function marcaVista() {
    const sonando = cola[actual]?.clave;
    $("live-resultados").querySelectorAll("[data-clave]").forEach(f =>
      f.classList.toggle("suena-ahora", f.dataset.clave === sonando));
  }

  function pintaCola() {
    if (arrastrando) return;
    const pendientes = cola.length - actual - 1;
    $("live-cola-cuenta").textContent = pendientes ? `${pendientes} por sonar` : "";
    $("live-vaciar").hidden = !cola.length;
    if (!cola.length) {
      $("live-cola").innerHTML = `<div class="vacio">Lo que pulses sonará aquí, con lo anterior y lo siguiente.</div>`;
      return;
    }
    const trozo = (titulo, clase, desde, hasta) => {
      if (desde >= hasta) return "";
      return `<h3 class="tramo">${titulo}</h3><div class="${clase}s">` +
        cola.slice(desde, hasta).map((c, k) => `
          <div class="tema-live ${clase}" data-id="${c.id}">
            ${clase === "venidera" ? `<button class="asa" data-asa
                title="Arrastra para cambiar el orden"
                aria-label="Mover «${escapa(c.titulo)}»: flechas arriba y abajo">⠿</button>` : ""}
            ${fila(c, { numero: desde + k, ahora: clase === "suena-ahora" })}
            <button class="redondo" data-quita="${c.id}" title="Quitar de la cola"
                    aria-label="Quitar «${escapa(c.titulo)}» de la cola">✕</button>
          </div>`).join("") + `</div>`;
    };
    const corte = acabada ? cola.length : Math.max(actual, 0);
    const hayActual = actual >= 0 && !acabada;
    $("live-cola").innerHTML =
      trozo("Ha sonado", "pasada", 0, acabada ? actual + 1 : corte) +
      (hayActual ? trozo(cola[actual].error ? "No ha sonado" : "Sonando", "suena-ahora", actual, actual + 1) : "") +
      trozo("A continuación", "venidera", actual + 1, cola.length);
  }

  function enfocaActual() {
    const caja = $("live-cola");
    const f = caja.querySelector(".suena-ahora");
    // Deja ver la anterior encima: se entiende de donde se viene.
    if (f) caja.scrollTop += f.getBoundingClientRect().top - caja.getBoundingClientRect().top - 90;
  }

  function pintaReproductor() {
    const c = cola[actual];
    const sonando = Boolean(c) && !audio.paused && !acabada;
    document.body.classList.toggle("sonando", sonando);
    $("live-barra").classList.toggle("cargando", cargando);
    $("live-portada").innerHTML = c ? img(c.portada, 250) : "";
    $("live-tema").textContent = c ? c.titulo : "Nada sonando";
    $("live-quien").textContent = c ? c.artista : "Pulsa una canción para empezar";
    $("live-play").innerHTML = icono(sonando ? "pausa" : "suena");
    $("live-play").setAttribute("aria-label", sonando ? "Pausar" : "Reproducir");
    $("live-play").title = sonando ? "Pausar" : "Reproducir";
    $("live-play").disabled = !cola.length;
    $("live-prev").disabled = actual < 0;
    $("live-next").disabled = actual + 1 >= cola.length;
    $("live-avance").disabled = !c || cargando || !audio.hasAttribute("src");
    pintaAvance();

    if ("mediaSession" in navigator) {
      navigator.mediaSession.playbackState = sonando ? "playing" : c ? "paused" : "none";
      if (c && navigator.mediaSession.metadata?.title !== c.titulo) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: c.titulo, artist: c.artista, album: c.album || "",
          artwork: c.portada ? [{ src: portada(c.portada, 500) }] : [],
        });
      }
    }
  }

  let moviendoAvance = false;
  function pintaAvance() {
    const total = largo();
    const ahora = cargando || !audio.hasAttribute("src") ? 0 : Math.min(audio.currentTime, total);
    const barra = $("live-avance");
    $("live-total").textContent = total ? duracion(total) : "";
    if (moviendoAvance) return;
    barra.max = total || 1;
    barra.value = ahora;
    barra.style.setProperty("--p", `${total ? ahora / total * 100 : 0}%`);
    $("live-ahora").textContent = total ? duracion(ahora) : "";
  }

  function pintaTodo() { pintaCola(); pintaReproductor(); marcaVista(); }

  // -- buscar ---------------------------------------------------------------------

  const PISTAS = {
    canciones: "Busca una canción o un artista",
    discos: "Busca un disco",
    listas: "Busca listas de otros («verano 2026»)",
    youtube: "Busca en YouTube o pega una URL",
  };

  async function pide(url, opciones) {
    const mio = ++busqueda;
    $("live-buscando").hidden = false;
    $("live-error").hidden = true;
    try {
      const r = await fetch(url, opciones);
      const d = await r.json();
      if (mio !== busqueda) return null;   // ya se ha pedido otra cosa
      if (!r.ok) throw new Error(d.detail || "No he podido buscar.");
      return d;
    } catch (error) {
      if (mio !== busqueda) return null;
      $("live-error").textContent = error instanceof TypeError
        ? "No he podido conectar con el servidor." : error.message;
      $("live-error").hidden = false;
      return null;
    } finally {
      if (mio === busqueda) $("live-buscando").hidden = true;
    }
  }

  function ensena(nuevaVista, desde = null) {
    vista = nuevaVista;
    anterior = desde;
    pintaVista();
    $("live-resultados").scrollTop = 0;
  }

  async function buscaLive() {
    const texto = $("live-texto").value.trim();
    if (!texto) return;
    if (PARECE_URL.test(texto)) {
      const d = await pide("/api/resolve", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: texto }),
      });
      if (d) ensena({ titulo: d.source || "Resultado", entera: true, canciones: d.tracks.map(deYoutube) });
      return;
    }
    const q = encodeURIComponent(texto);
    const tipo = modo;
    const d = await pide(`/api/${tipo}?q=${q}`);
    if (!d) return;
    const titulo = `«${texto}»`;
    if (tipo === "canciones") ensena({ titulo, canciones: d.canciones.map(deCatalogo) });
    else if (tipo === "youtube") ensena({ titulo, canciones: d.videos.map(deYoutube) });
    else ensena({ titulo, tipo, grupos: d.listas });
  }

  $("live-buscador").onsubmit = e => { e.preventDefault(); buscaLive(); };

  $("live-modos").onclick = e => {
    const boton = e.target.closest("[data-modo-live]");
    if (!boton) return;
    modo = boton.dataset.modoLive;
    $("live-modos").querySelectorAll(".modo").forEach(b => {
      b.classList.toggle("activo", b === boton);
      b.setAttribute("aria-pressed", b === boton);
    });
    $("live-texto").placeholder = PISTAS[modo];
    $("live-texto").focus();
    buscaLive();   // con algo ya escrito, cambiar de pestana es buscarlo ahi
  };

  $("live-atras").onclick = () => ensena(anterior);

  $("live-resultados").onclick = async e => {
    const abre = e.target.closest("[data-abre]");
    if (abre) {
      const desde = vista;
      const grupo = vista.grupos[Number(abre.dataset.abre)];
      const d = await pide(`/api/${desde.tipo}/${grupo.id}`);
      if (d) ensena({ titulo: d.titulo, entera: true, canciones: d.canciones.map(deCatalogo) }, desde);
      return;
    }
    const mas = e.target.closest("[data-anade]");
    if (mas) {
      anade([vista.canciones[Number(mas.dataset.anade)]]);
      mas.textContent = "✓";
      mas.classList.add("hecho");
      setTimeout(() => { mas.textContent = "＋"; mas.classList.remove("hecho"); }, 1200);
      return;
    }
    const pulsada = e.target.closest("[data-suena]");
    if (pulsada) ponYa([vista.canciones[Number(pulsada.dataset.suena)]]);
  };

  $("live-todo").onclick = () => ponYa(vista.canciones);
  $("live-todo-cola").onclick = () => anade(vista.canciones);

  // -- la cola: pulsar, quitar y reordenar -------------------------------------------

  $("live-cola").onclick = e => {
    const fuera = e.target.closest("[data-quita]");
    if (fuera) return quita(Number(fuera.dataset.quita));
    const pulsada = e.target.closest("[data-suena]");
    if (pulsada) suena(Number(pulsada.dataset.suena));
  };
  $("live-vaciar").onclick = vacia;

  /* El orden nuevo sale de como han quedado las filas en pantalla. */
  function ordenaComoSeVe() {
    const ids = [...$("live-cola").querySelectorAll(".venidera")].map(f => Number(f.dataset.id));
    const porId = new Map(cola.map(c => [c.id, c]));
    cola = [...cola.slice(0, actual + 1), ...ids.map(id => porId.get(id)).filter(Boolean)];
  }

  // Con eventos de puntero y no con el arrastre de HTML5: asi funciona igual
  // en el navegador y en la ventana nativa.
  $("live-cola").addEventListener("pointerdown", e => {
    const asa = e.target.closest("[data-asa]");
    if (!asa || e.button !== 0) return;
    e.preventDefault();
    const enMano = asa.closest(".venidera");
    const caja = $("live-cola");
    arrastrando = true;
    enMano.classList.add("en-mano");

    const mueve = ev => {
      const borde = caja.getBoundingClientRect();
      if (ev.clientY < borde.top + 30) caja.scrollTop -= 12;
      if (ev.clientY > borde.bottom - 30) caja.scrollTop += 12;
      const otras = [...caja.querySelectorAll(".venidera:not(.en-mano)")];
      const debajo = otras.find(f => {
        const r = f.getBoundingClientRect();
        return ev.clientY < r.top + r.height / 2;
      });
      if (debajo) { if (enMano.nextElementSibling !== debajo) debajo.before(enMano); }
      else if (otras.length && otras.at(-1).nextElementSibling !== enMano) otras.at(-1).after(enMano);
    };
    const suelta = () => {
      removeEventListener("pointermove", mueve);
      removeEventListener("pointerup", suelta);
      removeEventListener("pointercancel", suelta);
      arrastrando = false;
      // La cola ha podido avanzar durante el arrastre: la que ya suena no se mueve.
      const sonando = cola[actual]?.id;
      $("live-cola").querySelector(`.venidera[data-id="${sonando}"]`)?.remove();
      ordenaComoSeVe();
      pintaTodo();
      adelanta();
    };
    addEventListener("pointermove", mueve);
    addEventListener("pointerup", suelta);
    addEventListener("pointercancel", suelta);
  });

  $("live-cola").addEventListener("keydown", e => {
    const asa = e.target.closest("[data-asa]");
    const paso = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!asa || !paso) return;
    e.preventDefault();
    const id = Number(asa.closest(".venidera").dataset.id);
    const i = cola.findIndex(c => c.id === id);
    if (i + paso <= actual || i + paso >= cola.length) return;
    [cola[i], cola[i + paso]] = [cola[i + paso], cola[i]];
    pintaTodo();
    adelanta();
    $("live-cola").querySelector(`[data-id="${id}"] [data-asa]`).focus();
  });

  // -- los mandos -----------------------------------------------------------------------

  $("live-play").onclick = alterna;
  $("live-next").onclick = siguiente;
  $("live-prev").onclick = previa;

  $("live-avance").oninput = e => {
    moviendoAvance = true;
    e.target.style.setProperty("--p", `${e.target.value / e.target.max * 100}%`);
    $("live-ahora").textContent = duracion(Number(e.target.value));
  };
  $("live-avance").onchange = e => {
    moviendoAvance = false;
    audio.currentTime = Number(e.target.value);
  };

  function pintaVolumen() {
    const nivel = audio.muted ? 0 : audio.volume;
    $("live-volumen").value = nivel;
    $("live-volumen").style.setProperty("--p", `${nivel * 100}%`);
    $("live-mudo").innerHTML = icono(nivel ? "volumen" : "mudo");
    $("live-mudo").setAttribute("aria-label", nivel ? "Silenciar" : "Quitar silencio");
  }
  $("live-volumen").oninput = e => { audio.muted = false; audio.volume = Number(e.target.value); };
  $("live-mudo").onclick = () => {
    if (!audio.muted && audio.volume === 0) audio.volume = 1;
    else audio.muted = !audio.muted;
  };
  audio.addEventListener("volumechange", pintaVolumen);

  audio.addEventListener("play", pintaReproductor);
  audio.addEventListener("pause", pintaReproductor);
  audio.addEventListener("seeked", pintaAvance);
  audio.addEventListener("ended", () => { if (!cargando) siguiente(); });
  audio.addEventListener("timeupdate", () => {
    pintaAvance();
    // WebKit cree que algunos audios de YouTube duran el doble y seguiria
    // sonando silencio. La duracion buena es la que dice YouTube.
    const total = largo();
    if (total && audio.duration > total + 5 && audio.currentTime >= total && !cargando && !acabada) {
      audio.pause();
      siguiente();
    }
  });
  audio.addEventListener("error", () => {
    // Mientras carga, de esto se ocupa suena(). Aqui es un corte a mitad.
    if (!cargando && audio.hasAttribute("src") && cola[actual]) falla(cola[actual], "Se ha cortado la reproducción");
  });

  // Nunca dos cosas a la vez: el MP3 de la cola de descargas calla a Live y al reves.
  document.addEventListener("play", e => {
    document.querySelectorAll("audio").forEach(a => { if (a !== e.target) a.pause(); });
  }, true);

  if ("mediaSession" in navigator) {
    const mandos = { play: alterna, pause: alterna, previoustrack: previa, nexttrack: siguiente };
    for (const [accion, hace] of Object.entries(mandos)) {
      try { navigator.mediaSession.setActionHandler(accion, hace); } catch { /* no la conoce */ }
    }
  }

  // -- entrar y salir ---------------------------------------------------------------------

  function cambia(enLive) {
    $("live").hidden = !enLive;
    document.querySelector(".app").hidden = enLive;
    document.body.classList.toggle("en-live", enLive);
    if (enLive) $("live-texto").focus();
  }
  $("abrir-live").onclick = () => cambia(true);
  $("cerrar-live").onclick = () => cambia(false);

  document.addEventListener("keydown", e => {
    if ($("live").hidden || e.code !== "Space" || e.target.closest("input, button, textarea")) return;
    e.preventDefault();
    if (cola.length) alterna();
  });

  pintaVolumen();
  pintaTodo();
})();
