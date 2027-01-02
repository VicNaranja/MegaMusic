// Modo Live: pulsar una cancion y que suene, sin descargarla.
//
// Convive con la pantalla de descargas en la misma pagina, asi que la musica
// sigue al cambiar de una a otra. Lo que comparte con el movil esta en comun.js.
(() => {
  const audio = dosSalidas($("live-audio"));   // el Mac, o un Chromecast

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
  let buscandoMix = false;
  let seguir = false;     // al quedarse la cola sin nada, traer relacionadas
  let aleatorio = false;
  let enOrden = [];       // en aleatorio, lo que viene tal como estaba sin barajar
  let mix = false;        // enlazar cada cancion con la siguiente, sin silencio
  let alargando = null;   // la promesa de traerlas, para no pedirlas dos veces

  // Lo que se ve en el centro. `vista.desde` es a donde lleva la flecha de volver.
  let modo = "youtube";   // siempre se empieza por aqui
  let porFecha = false;   // los videos de YouTube, del mas nuevo al mas viejo
  let soloLargos = false; // solo los de mas de veinte minutos
  let vista = null;
  let busqueda = 0;
  let mias = [];                  // mis listas, tal como estan en el servidor
  let abc = false;                // por su nombre, o como se han puesto
  let artistas = false;           // se ven Mis artistas, y no Mis listas
  const abiertas = new Set();     // las carpetas desplegadas
  let filas = false;              // en estrecho: en filas, y no con las caratulas en grande
  let buscaLista;                 // lo que se busca entre ellas; sin definir, no se busca
  let siguiendo = [];             // los podcasts y canales que se siguen, con lo que traen nuevo
  const enMusica = new Map();     // clave -> como va su viaje a la app Musica
  const descargas = new Map();    // id en la cola de descargas -> clave

  const manda = async (url, datos) => {
    const r = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(datos ?? {}),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || "No se ha podido hacer");
    return d;
  };

  let relojAviso = 0;
  /* Con `boton`, {nombre, hace}, se puede hacer algo mas desde el aviso. */
  function avisaLive(texto, mal = false, boton = null) {
    $("live-aviso").textContent = texto;
    if (boton) {
      const b = document.createElement("button");
      b.textContent = boton.nombre;
      b.onclick = () => { $("live-aviso").hidden = true; boton.hace(); };
      $("live-aviso").append(b);
    }
    $("live-aviso").classList.toggle("mal", mal);
    $("live-aviso").hidden = false;
    clearTimeout(relojAviso);
    relojAviso = setTimeout(() => { $("live-aviso").hidden = true; }, mal || boton ? 8000 : 3500);
  }

  // -- los videos largos ------------------------------------------------------

  let desdeDonde = 0;     // segundo por el que empezar al cargar
  let velocidad = 1;      // la de los videos largos
  const escucha = sigueElPunto({
    audio,
    manda: (accion, datos) => manda(`/api/live/escuchar/${accion}`, datos),
    vale: () => !cargando && !desdeDonde && audio.cargada,
    alCambiar: otras => {
      if (otras) {
        if (vista?.escuchar) { vista.canciones = escucha.todos(); pintaVista(); } else pintaMias();
      }
      pintaPuntos(escucha.de);
      // Con la cola recien recuperada, lo que se ha oido mientras en el movil.
      const p = cola[actual] && escucha.de(cola[actual]);
      if (p && !cargando && !acabada && !audio.cargada) { desdeDonde = p.t; pintaAvance(); }
    },
  });
  audio.addEventListener("loadedmetadata", () => {
    if (desdeDonde) { audio.currentTime = desdeDonde; desdeDonde = 0; }
  });

  function salta(segundos) {
    if (cargando || !cola[actual]) return;
    const a = t => Math.max(0, Math.min(t + segundos, largo() - 1));
    if (audio.cargada) audio.currentTime = a(audio.currentTime);
    else { desdeDonde = a(desdeDonde); pintaAvance(); }
  }

  async function paraLuego(c, quitar) {
    try {
      await escucha[quitar ? "quita" : "guarda"](c);
      avisaLive(quitar ? "Quitado de Para escuchar" : "Guardado en Para escuchar");
    } catch (error) { avisaLive(error.message, true); }
  }

  // -- reproducir ------------------------------------------------------------

  /* Averigua el video y deja su audio listo en el servidor. La promesa se
   * guarda en la cancion: adelantarla y pulsarla es el mismo trabajo. */
  function prepara(c) {
    if (c.audio) return Promise.resolve();   // un episodio ya dice de donde sale
    c.lista ??= (async () => {
      const pedida = deMiDisco;
      apuntaVideo(c, await manda("/api/live/prepara", queSuene(c)), pedida);
    })().catch(error => { c.lista = null; throw error; });
    return c.lista;
  }

  async function suena(indice, desde) {
    const c = cola[indice];
    if (!c) return;
    const mio = ++turno;
    const punto = escucha.empieza(c);
    desdeDonde = desde ?? punto;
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
      audio.carga(c, desdeDonde);
      ponVelocidad(audio, c, velocidad);
      await audio.play();
      if (mio !== turno) return;
      cargando = false;
      desdeDonde = 0;
      fallos = 0;
      pintaTodo();
      adelanta();
    } catch (error) {
      if (mio !== turno) return;
      cargando = false;
      // Pausar mientras carga corta el play(): no es un fallo de la cancion.
      if (error.name === "AbortError" || error.name === "NotAllowedError") { pintaTodo(); return; }
      if (error.name === "NotSupportedError" && !audio.aparato && vaPorPartes(c)) { c.entero = true; return suena(indice, desde); }
      if (error.name === "NotSupportedError" && conRespaldo(c) && !delDisco(c)) { c.local = true; return suena(indice, desde); }
      falla(c, error.name !== "NotSupportedError" ? error.message
        : audio.aparato ? "No se ha podido poner en la tele" : "No se ha podido reproducir");
    }
  }

  function falla(c, mensaje) {
    c.error = mensaje;
    desdeDonde = 0;
    fallos++;
    audio.vacia();
    if (fallos < FALLOS_SEGUIDOS && actual + 1 < cola.length) suena(actual + 1);
    else { fallos = 0; pintaTodo(); }
  }

  /* Prepara la siguiente mientras suena esta, para que entre sin esperas. */
  function adelanta() {
    const c = cola[actual + 1];
    if (audio.paused) return;
    if (c) prepara(c).catch(() => {});  // ya avisara al tocarle
    else if (seguir) alarga();
  }

  // -- el modo Mix: cada cancion entra mientras se apaga la de antes ---------------

  const MEZCLA = 2;       // segundos que suenan las dos
  const ARRIMA = 20;      // cuando falta esto se carga la que viene
  // Ni charlas ni sesiones: su final no es para pisarlo.
  const seMezcla = c => Boolean(c?.segundos) && !c.audio && !esLargo(c) && !vaPorPartes(c) && c.segundos > 30;

  function queda() {
    // YouTube redondea al segundo; WebKit es exacto, salvo cuando se cree el doble.
    const total = largo();
    return (Math.abs(audio.duration - total) < 5 ? audio.duration : total) - audio.currentTime;
  }

  const puedeMezclar = () => mix && !audio.aparato && !cargando && !acabada && !audio.paused
    && seMezcla(cola[actual]) && seMezcla(cola[actual + 1]);

  function miraMezcla() {
    if (!puedeMezclar() || queda() > ARRIMA) return;
    audio.arrima(cola[actual + 1]);
    if (queda() < MEZCLA + .15) mezcla();   // se mira cuatro veces por segundo
  }

  async function mezcla() {
    if (!puedeMezclar()) return;
    const c = cola[actual + 1], segundos = Math.min(MEZCLA, queda());
    // Si no llega a tiempo, entra al acabar esta, como sin Mix.
    if (segundos < .4 || !await audio.mezcla(c, segundos)) return;
    const sitio = cola.indexOf(c);
    if (sitio < 0) return siguiente();   // la acaban de quitar de la cola
    turno++;
    actual = sitio;
    escucha.empieza(c);
    desdeDonde = fallos = 0;
    c.error = "";
    pintaTodo();
    enfocaActual();
    adelanta();
  }

  async function relacionadas(c) {
    const r = await fetch(`/api/live/relacionadas/${c.video_id}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || "No he podido buscar relacionadas");
    return d.videos.map(deYoutube);
  }

  /* Trae mas canciones a partir de la que suena y las pone al final. */
  function alarga() {
    const c = cola[actual];
    if (!c?.video_id || esLargo(c)) return Promise.resolve();   // tras una charla no pega musica
    alargando ??= relacionadas(c).then(todas => {
      if (!seguir) return;
      anade(sinRepetir(todas, cola));
    }).catch(error => avisaLive(error.message, true)).finally(() => { alargando = null; });
    return alargando;
  }

  function siguiente() {
    if (actual + 1 < cola.length) return suena(actual + 1);
    acabada = true;
    pintaTodo();
    // Si no dio tiempo a traer mas (o fallo), se intenta ahora y se sigue.
    if (seguir) alarga().then(() => {
      if (acabada && actual + 1 < cola.length) suena(actual + 1);
    });
  }

  function previa() {
    // En algo largo, volver al principio sin querer seria perder el sitio.
    if (esLargo(cola[actual])) { if (actual > 0) suena(actual - 1); return; }
    // Como en cualquier reproductor: a mitad de cancion, vuelve al principio.
    if (audio.currentTime > 3 || actual <= 0) { audio.currentTime = 0; return; }
    suena(actual - 1);
  }

  function alterna() {
    if (cargando) return;
    if (actual < 0) return suena(0);
    if (acabada) return suena(actual + 1 < cola.length ? actual + 1 : actual);
    if (!audio.cargada) return suena(actual, desdeDonde || undefined);
    if (!audio.paused) return audio.pause();
    const salto = escucha.salto();
    if (salto !== null) audio.currentTime = salto;
    audio.play().catch(() => {});
  }

  const largo = () => cola[actual]?.segundos || cola[actual]?.duracion || 0;

  // -- cambiar la cola ---------------------------------------------------------

  const nueva = c => eligeVersion({ ...c, id: siguienteId++, lista: null, error: "", corte: undefined });

  /* Entra justo detras de la que suena: lo que habia en espera no se pierde. */
  function ponYa(canciones) {
    const buenas = canciones.filter(c => !c.sinVideo).map(nueva);
    if (!buenas.length) return;
    enOrden.unshift(...buenas);
    cola.splice(actual + 1, 0, ...aSuAire(buenas));
    suena(actual + 1);
  }

  function anade(canciones) {
    const buenas = canciones.filter(c => !c.sinVideo).map(nueva);
    enOrden.push(...buenas);
    cola.push(...aSuAire(buenas));
    pintaTodo();
    adelanta();
  }

  const aSuAire = canciones => aleatorio ? barajadas(canciones) : canciones;

  /* Baraja lo que queda por sonar, o lo devuelve a como estaba. Ni la que suena ni
   * las que ya han sonado se mueven. */
  function ponAleatorio(si) {
    const quedan = cola.slice(actual + 1);
    aleatorio = si;
    if (si) enOrden = quedan;
    const faltan = new Set(quedan);
    const suOrden = enOrden.filter(c => faltan.delete(c));
    cola = [...cola.slice(0, actual + 1), ...(si ? aSuAire(quedan) : [...suOrden, ...faltan])];
    pintaTodo();
    adelanta();
  }

  /* La version del usuario o la de YouTube, en la que suena y en todas las demas. */
  function ponMiDisco(si) {
    const c = cola[actual], sonaba = cargando || !audio.paused;
    const t = audio.cargada && !desdeDonde ? audio.currentTime : desdeDonde;
    deMiDisco = si;
    audio.olvida();
    cola.forEach(eligeVersion);
    if (c && conRespaldo(c) && c.video_id && !acabada) {
      if (sonaba) return suena(actual, seguirEn(c, t));
      para();
      desdeDonde = seguirEn(c, t);
    }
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
    escucha.deja();
    turno++;
    cargando = false;
    desdeDonde = 0;
    audio.pause();
    audio.vacia();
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
      <span class="portada">${img(caratulaDe(c), 120)}${icono(ahora ? "volumen" : "suena")}</span>
      <span class="texto">
        <span class="tema">${!ahora && c.nuevo ? `<span class="nuevos">Nuevo · </span>` : ""}${escapa(c.titulo)}</span>
        <span class="quien">${c.canal && !c.id && vista.fuente?.id !== c.canal
          ? `<span class="canal" data-canal="${escapa(c.canal)}" title="Ver los vídeos de este canal">${escapa(c.artista)}</span>`
          : escapa(c.artista)}${c.album ? (c.artista ? " · " : "") + escapa(c.album) : ""}${!ahora && c.subido ? " · " + hace(c.subido) : ""}${delDisco(c) ? (c.artista || c.album ? " · " : "") + "de tu disco" : ""}${quedaDe(c)}</span>
        ${rayaDe(c)}
        ${!c.id && c.duda ? `<span class="duda" title="${escapa(c.video)}">¿Es esta?<i class="vale" data-vale="${numero}" title="Sí, es esta">✓</i>${escapa(c.video)}</span>` : ""}
        ${!c.id && c.original && c.sinVideo ? `<span class="mal">No he encontrado su vídeo</span>` : ""}
        ${c.error ? `<span class="mal">${escapa(c.error)}</span>` : ""}
      </span>
      <span class="dur">${c.sinVideo ? (c.original ? "" : "no disponible") : duracion(c.duracion)}</span>
    </button>`;
  }

  /* Lo mismo repintado se queda a la misma altura: WebKit, al rehacer las filas, lo
   * sube arriba del todo. */
  let pintada = "";
  function pintaVista() {
    const caja = $("live-resultados"), alto = caja.scrollTop, cual = vista?.lista || vista?.carpeta || vista?.titulo;
    rehazVista();
    caja.scrollTop = cual === pintada ? alto : 0;
    pintada = cual;
  }

  function rehazVista() {
    pintaMias();
    marcaPagina();
    $("live-cabecera").hidden = !vista;
    if (!vista) {
      $("live-dudas").hidden = true;
      pintaElegidas();
      $("live-vuelve").hidden = true;
      $("live-resultados").innerHTML =
        `<div class="vacio">Busca una canción y púlsala: empieza a sonar sin descargarla.</div>`;
      return;
    }
    pintaCabecera();
    pintaFilas();
  }

  function pintaCabecera() {
    const mia = Boolean(vista.lista), { carpeta } = vista;
    $("live-titulo").textContent = vista.titulo;
    $("live-titulo").hidden = false;
    $("live-form-renombra").hidden = true;
    const n = vista.canciones?.length;
    $("live-cuenta").textContent = vista.consulta ? `${n} ${n === 1 ? "vídeo" : "vídeos"}`
      : vista.escuchar ? (n ? cuantosQuedan(n) : "")
      : vista.fuente ? (vista.fuente.tipo === "podcasts" ? cuantosEpisodios(n) : "")
      : vista.siguiendo ? ""
      : carpeta ? [cuantasListas(vista.listas.length), n && cuantas(n)].filter(Boolean).join(" · ")
      : vista.tipo === "podcasts" ? `${vista.grupos.length} ${vista.grupos.length === 1 ? "programa" : "programas"}`
      : vista.tipo === "canales" ? `${vista.grupos.length} ${vista.grupos.length === 1 ? "canal" : "canales"}`
      : vista.canciones ? cuantas(n)
      : vista.grupos ? `${vista.grupos.length} ${vista.tipo}` : "";
    const { desde } = vista;
    // Lo mismo buscado en dos pestanas se llama igual: se dice en cual.
    const donde = desde && desde.titulo === vista.titulo && desde.modo !== vista.modo
      ? ` en ${$("live-modos").querySelector(`[data-modo-live="${desde.modo}"]`).textContent}` : "";
    const sola = estrecha.matches && esMia(vista);   // aqui el buscador no se ve: se vuelve a Mis listas
    const vuelta = sola && !esMia(desde) ? "Volver a Mis listas" : desde ? `Volver a ${desde.titulo}${donde}` : "";
    $("live-atras").hidden = !vuelta || esMia(vista) && !sola;
    $("live-atras").title = $("live-vuelve").title = `${vuelta} (tecla de retroceso)`;
    $("live-atras").setAttribute("aria-label", vuelta);
    $("live-vuelve").hidden = !vuelta || !$("live-atras").hidden;
    $("live-vuelve").textContent = `← ${vuelta}`;
    $("live-orden").hidden = !vista.consulta;
    $("live-orden").setAttribute("aria-pressed", porFecha);
    const canal = vista.fuente?.tipo === "canales";
    $("live-largos").hidden = !vista.consulta && !canal;
    $("live-largos").setAttribute("aria-pressed", canal ? vista.largos : soloLargos);
    $("live-sigue").hidden = !vista.fuente;
    $("live-sigue").setAttribute("aria-pressed", Boolean(vista.sigue));
    $("live-sigue").textContent = vista.sigue ? "✓ Siguiendo" : "Seguir";
    pintaElegidas();
    const dudas = mia ? vista.canciones.filter(porRepasar).length : 0;
    if (!dudas) vista.dudas = false;
    $("live-dudas").hidden = !dudas;
    $("live-dudas").innerHTML = `<span>${dudas === 1 ? "Una canción" : `${dudas} canciones`} por repasar</span>
      <b>${vista.dudas ? "Ver todas" : dudas === 1 ? "Ver solo esa" : "Ver solo esas"}</b>`;
    $("live-dudas").setAttribute("aria-pressed", Boolean(vista.dudas));
    $("live-programas").hidden = !MIOS[vista.tipo] || Boolean(vista.mios);
    $("live-programas").textContent = MIOS[vista.tipo]?.titulo;
    $("live-renombra").hidden = $("live-borra").hidden = !mia && !carpeta;
    $("live-borra").title = carpeta ? "Borrar la carpeta" : "Borrar la lista";
    // Poner cincuenta resultados de una busqueda en fila no tiene sentido;
    // un disco o una lista, si.
    const entera = Boolean(vista.entera && vista.canciones.length);
    $("live-todo-guarda").hidden = !entera || mia || Boolean(carpeta);
    $("live-todo-musica").hidden = !entera || !mia && !carpeta;
    $("live-todo").hidden = $("live-todo-cola").hidden = !entera;
    const hayDonde = seFiltra(vista);
    if (!hayDonde) delete vista.filtro;
    $("live-lupa").hidden = !hayDonde;
    $("live-lupa").setAttribute("aria-expanded", vista.filtro !== undefined);
    $("live-filtra").hidden = vista.filtro === undefined;
    if ($("live-filtro").value !== (vista.filtro || "")) $("live-filtro").value = vista.filtro || "";
    $("live-filtro").placeholder = `Buscar en ${vista.titulo}`;
  }

  function pintaFilas() {
    const mia = Boolean(vista.lista), { carpeta } = vista;
    if (vista.temas) {
      $("live-resultados").innerHTML = vista.temas.map(([titulo, nombres]) => `
        <h3 class="tramo">${titulo}</h3>
        <div class="temas-sueltos">${nombres.map(n =>
          `<button class="modo" data-tema="${escapa(n)}">${escapa(n)}</button>`).join("")}</div>`).join("") +
        `<div class="vacio">O escribe arriba lo que quieras: «rumba catalana», «cena tranquila», «boda»…</div>`;
      return;
    }
    if (vista.grupos) {
      $("live-resultados").innerHTML = vista.grupos.map((g, i) => `
        <div class="tema-live"><button class="pulsa" data-abre="${i}">
          <span class="portada">${img(g.portada, 120)}</span>
          <span class="texto">
            <span class="tema">${escapa(g.titulo)}</span>
            <span class="quien">${escapa(g.autor)}${nuevosDe(g)}</span>
          </span>
          <span class="dur">${g.tipo === "canales" ? "" : g.tipo ? cuantosEpisodios(g.temas) : `${g.temas} temas`}</span>
        </button></div>`).join("") || `<div class="vacio">${SIN_GRUPOS(vista)}</div>`;
      return;
    }
    const sonando = cola[actual]?.clave;
    const grandes = estrecha.matches;
    const suyas = !carpeta ? "" : `<div class="suyas ${grandes && !filas ? "rejilla" : ""}">` + (vista.listas.map(l => `
      <div class="tema-live" data-de-carpeta="${l.id}"><button class="pulsa" data-abre-mia="${l.id}">
        ${grandes ? caratula(mias, l, filas ? 160 : 400) : `<span class="portada">${img(portadaDe(l), 120)}</span>`}
        <span class="texto"><span class="tema">${escapa(l.nombre)}</span>
          <span class="quien">${cuantas(l.canciones.length)}</span></span>
      </button></div>`).join("") || `<div class="vacio">Esta carpeta está vacía. Arrastra hasta ella
        tus listas<span class="solo-ancha">, o crea una con ＋</span>.</div>`) + "</div>";
    repinta($("live-resultados"), suyas + (vista.canciones.map((c, i) => `
      <div class="tema-live ${mia ? "mia" : ""} ${vista.elegidas?.has(c.clave) ? "elegida" : ""} ${c.clave === sonando ? "suena-ahora" : ""}" data-clave="${escapa(c.clave)}">
        ${mia ? asa(c) : ""}
        ${fila(c, { numero: i })}
        ${mia ? "" : `<button class="redondo" data-guarda="${i}" ${c.sinVideo ? "disabled" : ""}
                title="Guardar en una lista" aria-label="Guardar «${escapa(c.titulo)}» en una lista">${icono("guarda")}</button>`}
        ${mia && !c.audio ? `<button class="redondo" data-otra="${i}" title="Buscar alternativa"
                aria-label="Buscar alternativa a «${escapa(c.titulo)}»">${icono("otra")}</button>` : ""}
        ${c.audio || mia && c.original?.musica ? "" : `<button class="redondo musica" data-musica="${i}" data-musica-de="${escapa(c.clave)}" ${c.sinVideo ? "disabled" : ""}></button>`}
        <button class="redondo" data-anade="${i}" ${c.sinVideo ? "disabled" : ""}
                title="Añadir al final de la cola" aria-label="Añadir «${escapa(c.titulo)}» a la cola">＋</button>
        ${mia ? `<button class="redondo" data-saca="${i}" title="Quitar de esta lista"
                aria-label="Quitar «${escapa(c.titulo)}» de esta lista">✕</button>` : ""}
        ${vista.escuchar ? `<button class="redondo" data-olvida="${i}" title="Quitar de Para escuchar"
                aria-label="Quitar «${escapa(c.titulo)}» de Para escuchar">✕</button>` : ""}
      </div>`).join("") || (carpeta ? "" : `<div class="vacio">${vista.escuchar
        ? NADA_QUE_ESCUCHAR
        : vista.largos ? SIN_LARGOS(vista)
        : vista.fuente ? "No tiene nada que se pueda escuchar aquí."
        : mia
        ? "Esta lista está vacía. Guarda canciones en ella desde los resultados o desde la que suena."
        : "No he encontrado canciones."}</div>`)));
    filtraVista();
    if (vista.hasta) $("live-resultados").insertAdjacentHTML("beforeend",
      `<div class="ver-mas"><button class="secundario" data-mas-videos>Ver más</button></div>`);
    pintaMusica();
    pintaPuntos(escucha.de);
  }

  const portadaDe = l => l.canciones.find(c => c.portada)?.portada;

  // -- buscar dentro de lo que se ve -------------------------------------------

  /* En una lista o un disco, no en los resultados de una busqueda. */
  const seFiltra = v => Boolean((v.entera || v.escuchar) && !v.consulta && v.canciones?.length);
  /* Lo que se ve es lo que se pone, se encola o se manda a Musica. */
  const seVe = c => (!vista.filtro?.trim() || pasaCancion(vista.filtro, c)) && (!vista.dudas || porRepasar(c));
  const aLaVista = () => vista.canciones.filter(seVe);
  const porRepasar = c => c.duda || Boolean(c.original && c.sinVideo);

  /* Esconde filas en vez de repintarlas: se escribe sin perder el sitio ni parpadeos. */
  function filtraVista() {
    const caja = $("live-resultados"), texto = vista.filtro?.trim();
    caja.classList.toggle("filtrando", Boolean(texto));
    caja.querySelector(".sin-nada")?.remove();
    const filas = [...caja.querySelectorAll("[data-clave]")];
    if (!texto && !vista.dudas) {
      filas.forEach(f => { f.hidden = Boolean(vista.carpeta); });   // en una carpeta se ven sus listas
      caja.querySelectorAll("[data-de-carpeta]").forEach(f => { f.hidden = false; });
      return;
    }
    let n = 0, listas = 0;
    filas.forEach((f, i) => { if (!(f.hidden = !seVe(vista.canciones[i]))) n++; });
    vista.listas?.forEach((l, i) => {
      if (!(caja.querySelectorAll("[data-de-carpeta]")[i].hidden = !filtro(texto)(l.nombre))) listas++;
    });
    $("live-cuenta").textContent = `${n} de ${cuantas(vista.canciones.length)}`;
    ["live-todo", "live-todo-cola", "live-todo-musica", "live-todo-guarda"].forEach(b => { if (!n) $(b).hidden = true; });
    if (!n && !listas) caja.insertAdjacentHTML("beforeend",
      `<div class="vacio sin-nada">No hay nada con «${escapa(texto)}» en ${escapa(vista.titulo)}.</div>`);
  }

  function ponFiltro(texto) {
    const escribiendo = vista.filtro !== undefined && texto !== undefined;
    vista.filtro = texto;
    if (texto === undefined) delete vista.filtro;
    if (escribiendo) { pintaCabecera(); filtraVista(); }   // las filas son las mismas
    else pintaVista();
    if (texto) $("live-resultados").scrollTop = 0;
  }
  $("live-lupa").innerHTML = icono("lupa");
  $("live-lupa").onclick = () => {
    if (vista.filtro !== undefined) return ponFiltro();
    ponFiltro("");
    $("live-filtro").focus();
  };
  $("live-filtro").oninput = e => ponFiltro(e.target.value);
  $("live-filtra-cierra").onclick = () => { ponFiltro(); $("live-lupa").focus(); };
  $("live-filtro").onkeydown = e => { if (e.key === "Escape") { e.stopPropagation(); ponFiltro(); $("live-lupa").focus(); } };
  // Cmd+F, como en cualquier programa: aqui dentro si se puede y, si no, el buscador de arriba.
  document.addEventListener("keydown", e => {
    if (!(e.metaKey || e.ctrlKey) || e.key !== "f" || $("live").hidden || cine) return;
    e.preventDefault();
    if (!vista || !seFiltra(vista)) return $("live-texto").select();
    if (vista.filtro === undefined) ponFiltro("");
    $("live-filtro").select();
  });

  const asa = c => `<button class="asa" data-asa title="Arrastra para cambiar el orden"
      aria-label="Mover «${escapa(c.titulo)}»: flechas arriba y abajo">⠿</button>`;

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
      pintaImagen();
      return;
    }
    const trozo = (titulo, clase, desde, hasta) => {
      if (desde >= hasta) return "";
      return `<h3 class="tramo">${titulo}</h3><div class="${clase}s">` +
        cola.slice(desde, hasta).map((c, k) => `
          <div class="tema-live ${clase}" data-id="${c.id}">
            ${clase === "venidera" ? asa(c) : ""}
            ${fila(c, { numero: desde + k, ahora: clase === "suena-ahora" })}
            ${clase === "suena-ahora" && tieneImagen(c) ? `
              <button class="redondo" data-video aria-pressed="${verVideo}" title="${verVideo ? "Cerrar el vídeo" : "Ver el vídeo"}"
                      aria-label="${verVideo ? "Cerrar el vídeo" : "Ver el vídeo"}">${icono("video")}</button>` : ""}
            ${c.error && !c.audio && enMisListas(c) ? `
              <button class="redondo" data-otra="${c.id}" title="Buscar alternativa"
                      aria-label="Buscar alternativa a «${escapa(c.titulo)}»">${icono("otra")}</button>` : ""}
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
    pintaImagen();
    pintaPuntos(escucha.de);
  }

  // -- el video de lo que suena, debajo de su nombre -----------------------------

  let verVideo = false;
  let cine = false;       // llenando la app
  let enGrande = false;   // con la ventana estrecha: cada video se abre ya llenandola
  const caja = $("live-imagen");
  // Cogidos ya: al repintar la cola la caja se descuelga, y `$` no los encontraria.
  const [botonAmplia, botonCierra] = ["live-amplia", "live-sin-video"].map($);
  const ponImagen = sigueImagen(audio, caja);
  const tieneImagen = c => porPartes && !c.audio && !delDisco(c) && !c.error && !audio.aparato;   // si no, ya se ve en la tele

  /* La cola se repinta entera, asi que la caja se vuelve a colgar de su fila. En
   * el mismo instante: si no, el video se pararia. */
  function pintaImagen() {
    const c = cola[actual];
    const fila = verVideo && !acabada && c && tieneImagen(c) && !$("live").hidden
      && (!estrecha.matches || entero || cine || pagina === "cola")   // en otra pestana no se ve
      && (cargando || audio.cargada)
      && $("live-cola").querySelector(".tema-live.suena-ahora");
    if (!fila && cine) return ponCine(false);   // que vuelve a pasar por aqui
    if (!fila) caja.remove();
    else {
      const tras = entero && estrecha.matches && !cine ? $("live-portada") : fila;
      if (tras.nextElementSibling !== caja) tras.after(caja);
    }
    if (fila && !cine && enGrande && entero && estrecha.matches) return ponCine(true);
    // Mientras carga el sonido no hay a que ir a la par.
    ponImagen(fila && !cargando && c.video_id ? c.video_id : "", cine ? 720 : 480);
    if (fila && cargando) caja.classList.add("cargando");
  }

  function ponVideo(si) {
    verVideo = si;
    if (!si) ponCine(false);
    pintaCola();
    pintaReproductor();
    guardaAjustes({ video: si }).catch(() => {});
  }

  let relojQuieto = 0;
  function despierta() {
    clearTimeout(relojQuieto);
    $("live").classList.remove("quieto");
    if (cine) relojQuieto = setTimeout(() => $("live").classList.toggle("quieto", cine && !audio.paused), 2500);
  }

  function ponCine(si) {
    if (cine === si) return;
    cine = si;
    $("live").classList.toggle("cine", si);
    marcaAbierto();
    botonAmplia.hidden = si;
    botonCierra.innerHTML = si ? icono("reduce") : "✕";
    botonCierra.title = si ? "Volver a la cola (Esc)" : "Cerrar el vídeo";
    botonCierra.setAttribute("aria-label", si ? "Volver a la cola" : "Cerrar el vídeo");
    if (!$("live-menu").hidden) cierraMenu();
    document.activeElement?.blur();   // para que el espacio pause y no pulse un boton
    despierta();
    pintaImagen();
    if (!si) enfocaActual();
  }

  /* Lo pide el usuario. En la ventana estrecha se queda asi para los siguientes. */
  function amplia(si) {
    if (estrecha.matches && enGrande !== si) {
      enGrande = si;
      guardaAjustes({ video_grande: si }).catch(() => {});
    }
    ponCine(si);
  }

  // -- la ventana estrecha: una cosa cada vez, como en el movil ---------------------

  const estrecha = matchMedia("(max-width: 899px)");   // el mismo ancho que en live.css
  let pagina = "buscar";   // lo que se ve: el centro, mis listas o la cola
  let entero = false;      // el reproductor, abierto del todo; a lo ancho no se nota, pero se recuerda
  const dePie = matchMedia("(orientation: portrait)");

  /* Con los mandos grandes: el reproductor abierto, o el video llenando una ventana
   * mas alta que ancha, que los lleva encima como en el movil. */
  function marcaAbierto() {
    $("live").classList.toggle("abierto", estrecha.matches && (cine ? dePie.matches : entero));
  }

  /* Una lista mia abierta se ve en el centro, pero se ha llegado por Mis listas. */
  function marcaPagina() {
    const enMia = esMia(vista);
    $("live").dataset.pagina = pagina;
    $("live").classList.toggle("en-mia", enMia);
    const cual = pagina === "buscar" && enMia ? "mias" : pagina;
    $("live-pestanas").querySelectorAll("button").forEach(b =>
      b.dataset.pagina === cual ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
  }

  function ponPagina(cual) {
    ponEntero(false);
    if (!$("live-menu").hidden) cierraMenu();
    abreDonde(false);
    const otra = pagina !== cual;
    pagina = cual;
    marcaPagina();
    if (!otra) return;
    pintaImagen();
    if (cual === "cola") enfocaActual();
  }

  function ponEntero(si) {
    if (entero === si) return;
    entero = si;
    marcaAbierto();
    if (!$("live-menu").hidden) cierraMenu();
    pintaReproductor();
    pintaImagen();
  }

  $("live-pestanas").onclick = e => {
    const cual = e.target.closest("button")?.dataset.pagina;
    if (!cual) return;
    const enMia = esMia(vista);
    if (cual === "buscar") {
      if (enMia) { dejaDeBuscar(); vuelve(deDondeVengo()); }
      ponPagina("buscar");
    } else if (cual === "mias" && enMia) {   // otra vez en Mis listas: a la portada, como en el movil
      if (pagina !== "buscar") return ponPagina("buscar");
      dejaDeBuscar();
      vuelve(deDondeVengo());
      ponPagina("mias");
    } else ponPagina(cual);
  };
  $("live-entero").onclick = () => { ponEntero(true); $("live-baja").focus(); };
  $("live-baja").onclick = () => { ponEntero(false); ponCine(false); $("live-entero").focus(); };
  document.addEventListener("keydown", e => {
    if (!entero || !estrecha.matches || cine || !["Escape", "Backspace"].includes(e.key)) return;
    if (!$("live-menu").hidden || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    $("live-baja").click();
  }, true);
  dePie.addEventListener("change", marcaAbierto);
  estrecha.addEventListener("change", () => {
    marcaAbierto();
    if ($("live-form-renombra").hidden) pintaVista();   // la flecha de volver cambia de sitio
    else pintaMias();
    pintaImagen();
    enfocaActual();
  });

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
    $("live-portada").innerHTML = c ? img(caratulaDe(c), entero ? 500 : 250) : "";
    $("live-tema").textContent = c ? c.titulo : "Nada sonando";
    $("live-quien").textContent = c ? c.artista : "Pulsa una canción para empezar";
    $("live-quien").classList.toggle("canal", Boolean(c?.canal));
    $("live-quien").title = c?.canal ? "Ver los vídeos de este canal" : "";
    $("live-play").innerHTML = icono(sonando ? "pausa" : "suena");
    $("live-play").setAttribute("aria-label", sonando ? "Pausar" : "Reproducir");
    $("live-play").title = sonando ? "Pausar" : "Reproducir";
    $("live-play").disabled = !cola.length;
    const esteLargo = esLargo(c);
    $("live-prev").disabled = esteLargo ? actual <= 0 : actual < 0;
    $("live-menos").hidden = $("live-mas").hidden = $("live-velocidad").hidden = !esteLargo;
    $("live-aleatorio").classList.toggle("sin-sitio", esteLargo);
    $("live-mix").hidden = esteLargo || Boolean(audio.aparato);   // ahi no se mezcla
    $("live-velocidad").textContent = textoVelocidad(velocidad);
    $("live-menos").disabled = $("live-mas").disabled = cargando;
    if (c) mandosDeSistema(esteLargo
      ? { previoustrack: null, nexttrack: null, seekbackward: () => salta(-15), seekforward: () => salta(30) }
      : { previoustrack: previa, nexttrack: siguiente, seekbackward: null, seekforward: null });
    $("live-next").disabled = actual + 1 >= cola.length;
    $("live-avance").disabled = !c || cargando;
    $("live-guarda").disabled = $("live-musica").disabled = !c;
    $("live-musica").dataset.musicaDe = c ? c.clave : "";
    $("live-musica").hidden = Boolean(c?.audio);
    pintaMiDisco($("live-mi-disco"), c);
    $("live-ver-video").hidden = !c || !tieneImagen(c);
    $("live-ver-video").setAttribute("aria-pressed", verVideo);
    $("live-ver-video").title = verVideo ? "Quitar el vídeo" : "Ver el vídeo";
    $("live-relacionadas").disabled = !c || buscandoMix || (!c.audio && (cargando || !c.video_id));
    if (!buscandoMix) $("live-relacionadas").textContent = c?.audio ? "Episodios" : "Relacionadas";
    pintaMusica();
    pintaAvance();

    if ("mediaSession" in navigator) {
      navigator.mediaSession.playbackState = sonando ? "playing" : c ? "paused" : "none";
      if (c && navigator.mediaSession.metadata?.title !== c.titulo) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: c.titulo, artist: c.artista, album: c.album || "",
          artwork: caratulaDe(c) ? [{ src: portada(caratulaDe(c), 500) }] : [],
        });
      }
    }
  }

  let moviendoAvance = false;
  function pintaAvance() {
    const total = largo();
    const ahora = cargando || desdeDonde ? desdeDonde
      : !audio.cargada ? 0 : Math.min(audio.currentTime, total);
    const barra = $("live-avance");
    $("live-total").textContent = total ? duracion(total) : "";
    if (moviendoAvance) return;
    barra.max = total || 1;
    barra.value = ahora;
    barra.style.setProperty("--p", `${total ? ahora / total * 100 : 0}%`);
    $("live-ahora").textContent = total ? duracion(ahora) : "";
  }

  function pintaTodo() { pintaCola(); pintaReproductor(); marcaVista(); recuerda(); }

  // -- que la cola siga ahi al volver a abrir la app --------------------------------

  const PASADAS = 50;      // de lo que ya ha sonado, cuantas se guardan
  const CADA_TANTO = 10000;
  let recuperada = false;  // hasta leer la de antes no se guarda nada: la pisaria
  let relojCola = 0;
  let ultimaCola = 0;

  function recuerda() {
    if (!recuperada) return;
    clearTimeout(relojCola);
    relojCola = setTimeout(() => {
      ultimaCola = Date.now();
      const sobran = Math.max(0, actual - PASADAS);
      manda("/api/live/cola", {
        orden: aleatorio ? enOrden.map(c => cola.indexOf(c, actual + 1) - sobran).filter(i => i >= 0) : [],
        canciones: cola.slice(sobran).map(c => ficha(c)), actual: actual - sobran, acabada,
        t: acabada ? 0 : audio.cargada && !desdeDonde ? audio.currentTime : desdeDonde,
      }).catch(() => {});   // se pierde la cola al cerrar y nada mas
    }, 300);
  }

  /* Vuelve parada y por donde iba: que suene solo si se le da. */
  function recupera(g) {
    recuperada = true;
    if (!g.canciones?.length || cola.length) return;
    cola = g.canciones.map(nueva);
    enOrden = (g.orden || []).map(i => cola[i]).filter(Boolean);
    actual = Math.min(g.actual, cola.length - 1);
    acabada = g.acabada;
    // De lo largo sabe mas el punto, que puede venir del movil.
    desdeDonde = acabada || actual < 0 ? 0 : escucha.de(cola[actual])?.t || g.t;
    pintaTodo();
    enfocaActual();
  }

  // -- buscar ---------------------------------------------------------------------

  const PISTAS = {
    canciones: "Busca una canción o un artista",
    temas: "Un género, una época, un ambiente…",
    discos: "Busca un disco",
    listas: "Busca listas de otros («verano 2026»)",
    youtube: "Busca en YouTube o pega una URL",
    podcasts: "Busca un programa por su nombre",
    canales: "Busca un canal de YouTube por su nombre",
    "radio-youtube": "Una canción o un artista, y YouTube sigue",
    "radio-deezer": "Un artista, y Deezer mezcla parecidos",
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

  function ensena(nuevaVista, desde = deAntes(nuevaVista)) {
    if (vista) vista.alto = $("live-resultados").scrollTop;   // por si se vuelve
    // Con que pestana y que texto se llego, para dejarlos igual al volver.
    vista = { modo, texto: $("live-texto").value.trim(), ...nuevaVista, ...(desde ? { desde } : {}) };
    if (!esMia(vista)) modo = vista.modo;
    marcaModo(marcaDe(vista));
    let v = vista;   // el camino de vuelta tiene un limite: cada paso guarda sus canciones
    for (let i = 0; v && i < PASOS; i++) v = v.desde;
    if (v) delete v.desde;
    pintaVista();
    $("live-resultados").scrollTop = 0;
  }

  const PASOS = 30;
  const marcaDe = v => v && !esMia(v) ? v.modo : null;

  /* A donde se vuelve desde una busqueda: a lo que se estaba viendo. Repetir la
   * misma, o cambiarle el orden, no cuenta como otro paso. */
  function deAntes({ clave }) {
    if (clave && vista?.clave === clave) return vista.desde;
    if (clave && vista?.desde?.clave === clave) return vista.desde.desde;
    return vista;
  }

  /* Con una lista mia delante no hay pestana marcada: no es una busqueda. */
  function marcaModo(cual) {
    $("live-modos").querySelectorAll("button").forEach(b => {
      b.classList.toggle("activo", b.dataset.modoLive === cual);
      b.setAttribute("aria-checked", b.dataset.modoLive === cual);
      if (b.dataset.modoLive === modo) $("live-donde").firstElementChild.textContent = b.textContent;
    });
    $("live-texto").placeholder = PISTAS[modo];
  }

  /* De vuelta a una vista de antes, por donde se iba. Una lista mia ha podido
   * cambiar mientras tanto: se ensena como este ahora, y si ya no existe, la de
   * mas atras. */
  function vuelve(v) {
    const suya = x => vistaDeMia(mias, x.lista || x.carpeta, abc);
    while ((v?.lista || v?.carpeta) && !suya(v)) v = v.desde;
    vista = v?.lista || v?.carpeta ? { ...v, ...suya(v) }
      : v?.escuchar ? { ...v, canciones: escucha.todos() }
      : v?.mios ? { ...v, grupos: misGrupos(v, siguiendo) } : v || null;
    if (vista && !esMia(vista)) {
      modo = vista.modo;
      $("live-texto").value = vista.texto;
      if (vista.consulta) ({ porFecha, soloLargos } = vista);
    }
    marcaModo(marcaDe(vista));
    pintaVista();
    $("live-resultados").scrollTop = v?.alto || 0;
  }

  /* Abrir una lista mia no pierde la busqueda: la flecha vuelve a ella. Ir de una
   * lista a otra no apila vistas. */
  const esMia = v => Boolean(v?.lista || v?.carpeta || v?.escuchar || v?.siguiendo);
  const deDondeVengo = () => {
    let v = vista;
    while (esMia(v)) v = v.desde;   // de la carpeta tambien se sale
    return v || null;
  };

  async function buscaLive() {
    const texto = $("live-texto").value.trim();
    if (!texto) { if (MIOS[modo]) misSeguidos(modo); return; }
    if (PARECE_URL.test(texto)) {
      const d = await pide("/api/resolve", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: texto }),
      });
      if (d) ensena({ titulo: d.source || "Resultado", clave: texto, texto, entera: true, canciones: d.tracks.map(deYoutube) });
      return;
    }
    const q = encodeURIComponent(texto);
    const tipo = modo;
    if (tipo === "youtube") return buscaVideos(texto);
    const d = await pide(`/api/${tipo}?q=${q}`);
    if (!d) return;
    const esta = { titulo: `«${texto}»`, modo: tipo, texto, clave: `${tipo} ${texto}` };
    if (tipo === "temas") ensena({ ...esta, entera: true, canciones: d.canciones.map(deCatalogo) });
    else if (tipo === "canciones") ensena({ ...esta, canciones: d.canciones.map(deCatalogo) });
    else if (tipo.startsWith("radio-")) ensena({ ...esta, ...deRadio(tipo, texto, d) });
    else ensena({ ...esta, tipo, grupos: d.listas });
  }

  async function buscaVideos(consulta) {
    const d = await pide(`/api/youtube?q=${encodeURIComponent(consulta)}${
      porFecha ? "&orden=fecha" : ""}${soloLargos ? "&largos=true" : ""}`);
    if (d) ensena({ titulo: `«${consulta}»`, modo: "youtube", texto: consulta, clave: `youtube ${consulta}`,
                    consulta, porFecha, soloLargos, canciones: d.videos.map(deYoutube) });
  }
  $("live-orden").onclick = () => {
    porFecha = !porFecha;
    $("live-orden").setAttribute("aria-pressed", porFecha);
    buscaVideos(vista.consulta);
  };
  $("live-largos").onclick = () => {
    if (vista.fuente) return abreFuente(vista.fuente.tipo, vista.fuente.id, vista.desde || null, !vista.largos);
    soloLargos = !soloLargos;
    $("live-largos").setAttribute("aria-pressed", soloLargos);
    buscaVideos(vista.consulta);
  };

  $("live-buscador").onsubmit = e => { e.preventDefault(); deprestado = true; buscaLive(); };

  // -- donde se busca: el desplegable de dentro del buscador

  function abreDonde(si) {
    $("live-modos").hidden = !si;
    $("live-donde").setAttribute("aria-expanded", si);
    if (si) $("live-modos").querySelector(`[data-modo-live="${modo}"]`).focus();
  }
  $("live-donde").onclick = () => abreDonde($("live-modos").hidden);
  $("live-donde").onkeydown = e => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    abreDonde(true);
  };
  $("live-modos").onkeydown = e => {
    if (e.key === "Escape") { e.stopPropagation(); abreDonde(false); return $("live-donde").focus(); }
    if (e.key === "Tab") return abreDonde(false);
    const todos = [...$("live-modos").querySelectorAll("button")], i = todos.indexOf(document.activeElement);
    const a = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: todos.length - 1 }[e.key];
    if (a === undefined) return;
    e.preventDefault();
    todos[(a + todos.length) % todos.length].focus();
  };
  document.addEventListener("pointerdown", e => {
    if (!$("live-modos").hidden && !e.target.closest("#live-modos, #live-donde")) abreDonde(false);
  });

  $("live-modos").onclick = e => {
    const boton = e.target.closest("[data-modo-live]");
    if (!boton) return;
    abreDonde(false);
    const otraVez = modo === boton.dataset.modoLive && !esMia(vista) && vista?.modo === modo;
    modo = boton.dataset.modoLive;
    // Desde una lista mia, la pestana de la que se venia devuelve a lo que habia.
    const antes = esMia(vista) && deDondeVengo();
    if (antes && antes.modo === modo && antes.texto === $("live-texto").value.trim()) {
      dejaDeBuscar();
      return vuelve(antes);
    }
    marcaModo(modo);
    $("live-texto").focus();
    deprestado = true;
    if (modo === "temas") {   // se entra a elegir; escribir es la otra opcion
      busqueda++;
      $("live-buscando").hidden = true;
      $("live-texto").select();
      return ensena({ ...TEMAS, clave: "generos" });
    }
    if (MIOS[modo] && otraVez) return misSeguidos(modo);
    buscaLive();   // con algo ya escrito, cambiar de pestana es buscarlo ahi
  };

  // -- podcasts y canales -------------------------------------------------------------

  function recibeSiguiendo(d) {
    siguiendo = d.listas;
    for (const tipo of Object.keys(MIOS)) {
      const hay = siguiendo.some(g => g.tipo === tipo && g.nuevos);
      const pestana = $("live-modos").querySelector(`[data-modo-live="${tipo}"]`);
      pestana.classList.toggle("con-nuevos", hay);
      pestana.title = !hay ? "" : tipo === "podcasts" ? "Hay episodios nuevos" : "Hay vídeos nuevos";
    }
    $("live-donde").classList.toggle("con-nuevos", Boolean($("live-modos").querySelector(".con-nuevos")));
    const grupos = vista?.mios && misGrupos(vista, siguiendo);
    if (grupos && JSON.stringify(vista.grupos) !== JSON.stringify(grupos)) {
      vista.grupos = grupos;
      pintaVista();
    } else pintaMias();
  }
  const miraSiguiendo = () => fetch("/api/siguiendo")
    .then(r => r.ok ? r.json() : Promise.reject()).then(recibeSiguiendo).catch(() => {});

  /* Se ensena lo que se sabia y se pone al dia en cuanto contesten. */
  function misSeguidos(tipo) {
    dejaDeBuscar();
    $("live-texto").value = "";
    modo = tipo;
    ensena({ ...MIOS[tipo], modo: tipo, grupos: misGrupos(MIOS[tipo], siguiendo) });
    miraSiguiendo();
  }

  /* Un programa con sus episodios, o un canal con sus videos. */
  async function abreFuente(tipo, id, desde, largos = false) {
    const d = await pide(`/api/${tipo}/${id}${largos ? "?largos=true" : ""}`);
    if (!d) return;
    ponPagina("buscar");   // se ha podido pedir desde la cola
    ensena({ titulo: d.titulo, clave: `${tipo} ${id}`, modo: tipo, fuente: { tipo, id }, sigue: d.sigue,
             largos, hasta: d.hasta, canciones: deFuente(tipo, d) }, desde);
    if (d.sigue) miraSiguiendo();   // ya se han visto: que se quite el aviso
  }

  async function masVideos(boton) {
    const v = vista;
    boton.disabled = true;
    boton.textContent = "Buscando…";
    const d = await pide(`/api/canales/${v.fuente.id}?desde=${v.hasta}${v.largos ? "&largos=true" : ""}`);
    if (d) {
      const hay = new Set(v.canciones.map(c => c.clave));   // si ha subido algo mientras tanto, se corren
      v.canciones = [...v.canciones, ...deFuente("canales", d).filter(c => !hay.has(c.clave))];
      v.hasta = d.hasta;
    }
    if (vista !== v) return;
    pintaVista();
  }

  const abreCanal = id => abreFuente("canales", id, deDondeVengo());

  $("live-programas").onclick = () => misSeguidos(vista.tipo);
  $("live-sigue").onclick = async () => {
    const v = vista, sigue = !v.sigue;
    $("live-sigue").disabled = true;
    try {
      recibeSiguiendo(await manda(`/api/${v.fuente.tipo}/${v.fuente.id}/seguir`, { sigue }));
      v.sigue = sigue;
      avisaLive(sigue ? `Sigues «${v.titulo}»` : `Ya no sigues «${v.titulo}»`);
    } catch (error) { avisaLive(error.message, true); }
    $("live-sigue").disabled = false;
    if (vista === v) pintaVista();
  };

  function sube() {
    const aMias = estrecha.matches && esMia(vista) && !esMia(vista.desde);
    vuelve(vista.desde);
    if (aMias && pagina === "buscar") ponPagina("mias");
  }
  const atras = () => { dejaDeBuscar(); sube(); };
  const hayAtras = () => Boolean(vista?.desde || estrecha.matches && esMia(vista));
  $("live-atras").onclick = $("live-vuelve").onclick = atras;

  /* El cursor se queda en el buscador al buscar o al cambiar de pestana, sin que
   * nadie lo haya pedido: mientras no se toque el texto, eso no es escribir. */
  let deprestado = false;
  $("live-texto").addEventListener("input", () => { deprestado = false; });
  $("live-texto").addEventListener("pointerdown", () => { deprestado = false; });
  $("live-texto").addEventListener("keydown", e => {
    if (/^(Arrow|Home|End)/.test(e.key) || (e.metaKey && e.key === "a")) deprestado = false;
  });

  // Retroceso vuelve atras, salvo escribiendo: ahi borra letras, como siempre.
  document.addEventListener("keydown", e => {
    if (e.key !== "Backspace" || e.metaKey || e.ctrlKey || e.altKey || $("live").hidden) return;
    if (estrecha.matches && pagina !== "buscar") return;   // lo que se moveria no se ve
    const campo = e.target.closest("input:not([type=range], [type=checkbox]), textarea");
    if (campo && !(campo === $("live-texto") && deprestado)) return;
    if (!$("live-menu").hidden || !$("live-modos").hidden || document.querySelector("dialog[open]")) return;
    // Una pestana elegida sin llegar a buscar, o una busqueda a medias: se
    // deshace eso y se sigue viendo lo mismo.
    const marcada = $("live-modos").querySelector(".activo")?.dataset.modoLive || null;
    const aMedias = vista && (!$("live-buscando").hidden || marcada !== marcaDe(vista));
    if (campo && !aMedias && !hayAtras()) return;   // no hay a donde volver: borra
    e.preventDefault();
    if (e.repeat) return;   // con la tecla mantenida no se salta todo de golpe
    campo?.blur();
    if (aMedias) {
      dejaDeBuscar();
      modo = vista.modo;
      if (!esMia(vista)) $("live-texto").value = vista.texto;
      marcaModo(marcaDe(vista));
    } else if (hayAtras()) atras();
  });

  // -- seleccionar varias -------------------------------------------------------------

  const elegidas = () => vista?.canciones?.filter(c => vista.elegidas?.has(c.clave)) || [];

  function pintaElegidas() {
    const n = elegidas().length;
    $("live-elegidas").hidden = !n;
    $("live-aviso").classList.toggle("sobre-barra", n > 0);
    $("live-cuantas").textContent = `${n} ${n === 1 ? "seleccionada" : "seleccionadas"}`;
    $("live-elegidas").querySelector("[data-elegidas=saca]").hidden = !vista?.lista;
    $("live-resultados").classList.toggle("con-elegidas", n > 0);
  }

  function elige(claves) {
    vista.elegidas = new Set(claves);
    $("live-resultados").querySelectorAll("[data-clave]").forEach(f => f.classList.toggle("elegida", vista.elegidas.has(f.dataset.clave)));
    pintaElegidas();
  }

  /* Con ⌘, esa si o no. Con mayusculas, desde la ultima que se toco hasta esa. */
  function eligeCon(e, clave) {
    const filas = [...$("live-resultados").querySelectorAll("[data-clave]")].filter(f => !f.hidden).map(f => f.dataset.clave);
    const desde = filas.indexOf(vista.ancla), hasta = filas.indexOf(clave), ya = vista.elegidas || new Set();
    if (e.shiftKey && desde >= 0) {
      const tramo = filas.slice(Math.min(desde, hasta), Math.max(desde, hasta) + 1);
      return elige(e.metaKey ? [...ya, ...tramo] : tramo);
    }
    vista.ancla = clave;
    elige(ya.has(clave) ? [...ya].filter(x => x !== clave) : [...ya, clave]);
  }

  $("live-elegidas").onclick = e => {
    const boton = e.target.closest("[data-elegidas]"), canciones = elegidas();
    if (!boton) return;
    const que = boton.dataset.elegidas;
    if (que === "guarda") return abreMenu(boton, canciones);
    if (que === "saca") return cambiaLista(vista.lista, "quitar", { claves: canciones.map(c => c.clave) });
    if (que === "cola") { anade(canciones); avisaLive(`${cuantas(canciones.length)} a la cola`); }
    elige([]);
  };
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || !vista?.elegidas?.size || arrastrando || e.target.closest("input")) return;
    if (cine || entero && estrecha.matches || !$("live-menu").hidden || !$("live-modos").hidden || document.querySelector("dialog[open]")) return;
    elige([]);
  });

  // -- llevar canciones a una lista arrastrando ------------------------------------------

  $("live-resultados").addEventListener("dragstart", e => e.preventDefault());
  $("live-resultados").addEventListener("pointerdown", e => {
    const fila = e.target.closest("[data-clave]");
    if (!fila || e.button !== 0 || e.metaKey || e.ctrlKey || estrecha.matches || !e.target.closest(".pulsa")) return;
    const { clave } = fila.dataset, desde = vista.lista, estaba = artistas, sombra = document.createElement("div");
    const canciones = vista.elegidas?.has(clave) ? elegidas() : vista.canciones.filter(c => c.clave === clave).slice(0, 1);
    const sobreTitulo = alPararse("#live-seccion", () => ponSeccion(!artistas));
    const sobreCarpeta = alPararse("#live-mis-listas [data-fila]", id => {
      if (mias.find(l => l.id === id)?.carpeta && !abiertas.has(id)) pliega(id, true);
    });
    let va = null;

    // Se copia, que no quita nada de donde estaba. De una lista mia, con ⇧ se mueve.
    const pasa = ev => desde && ev.shiftKey;
    const rotula = ev => {
      const que = canciones.length === 1 ? canciones[0].titulo : cuantas(canciones.length);
      sombra.textContent = desde ? `${pasa(ev) ? "→ Mover" : "＋ Copiar"} ${que}` : que;
    };
    const mueve = ev => {
      if (!arrastrando) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return;   // aun puede ser un clic
        arrastrando = true;
        getSelection().removeAllRanges();   // con ⇧ se selecciona texto al pulsar
        $("live-resultados").setPointerCapture(e.pointerId);   // lo de debajo del raton se puede repintar a medias
        sombra.className = "sombra-lista";
        document.body.append(sombra);
        document.body.classList.add("arrastra-cancion");
      }
      rotula(ev);
      const caja = $("live-mis-listas"), marco = caja.getBoundingClientRect();
      if (ev.clientX > marco.left && ev.clientX < marco.right) {
        if (ev.clientY > marco.top && ev.clientY < marco.top + 30) caja.scrollTop -= 12;
        if (ev.clientY > marco.bottom - 30 && ev.clientY < marco.bottom) caja.scrollTop += 12;
      }
      sombra.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 8}px)`;
      sobreTitulo(ev);
      sobreCarpeta(ev);
      const encima = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("#live-mis-listas [data-fila]");
      const l = encima && mias.find(x => x.id === encima.dataset.fila);
      va = l && !l.carpeta && l.id !== desde ? l : null;
      caja.querySelector(".aqui-dentro")?.classList.remove("aqui-dentro");
      if (va) encima.classList.add("aqui-dentro");
    };
    const suelta = async ev => {
      removeEventListener("pointermove", mueve);
      removeEventListener("pointerup", suelta);
      removeEventListener("pointercancel", suelta);
      removeEventListener("keydown", tecla, true);
      removeEventListener("keyup", tecla, true);
      if (!arrastrando) return;
      if (ev.type === "pointerup") mueve(ev);   // la carpeta se ha podido abrir con el raton quieto
      arrastrando = false;
      sombra.remove();
      sobreTitulo();
      sobreCarpeta();
      document.body.classList.remove("arrastra-cancion");
      tragaClic();
      if (ev.type !== "pointerup" || !va) artistas = estaba;
      pintaMias();
      pintaCola();   // lo que haya cambiado mientras tanto
      if (ev.type !== "pointerup" || !va) return;
      const { id, nombre } = va, mueveLas = pasa(ev);
      const van = await sinRepes(id, mueveLas ? canciones : canciones.filter(c => !c.sinVideo || c.original));
      if (!van) return;
      const una = van.length === 1;
      const trae = async () => {
        const d = await cambiaLista(id, "traer", { desde, claves: van.map(c => c.clave) });
        if (d) avisaLive(`${una ? `«${van[0].titulo}» está` : `${cuantas(van.length)} están`} ahora en «${nombre}»`);
        return d;
      };
      const d = mueveLas ? await trae()
        : await cambiaLista(id, "anadir", { canciones: van.map(c => ficha(c)) });
      if (!d) return;
      if (vista?.elegidas?.size) elige([]);
      if (!mueveLas) avisaLive(!d.resultado ? `${una ? "Ya estaba" : "Ya estaban todas"} en «${nombre}»`
        : una ? `${desde ? "Copiada" : "Guardada"} en «${nombre}»` : `${cuantas(d.resultado)}${desde ? " más" : ""} en «${nombre}»`,
        false, desde && { nombre: "Mover", hace: trae });   // por si queria quitarla de donde estaba
    };
    const tecla = ev => {
      if (!arrastrando) return;
      if (ev.key === "Shift") return rotula(ev);   // se puede pulsar con el raton quieto
      if (ev.key !== "Escape" || ev.type !== "keydown") return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      suelta(ev);
    };
    addEventListener("pointermove", mueve);
    addEventListener("pointerup", suelta);
    addEventListener("pointercancel", suelta);
    addEventListener("keydown", tecla, true);
    addEventListener("keyup", tecla, true);
  });

  $("live-resultados").onclick = async e => {
    const tocada = e.target.closest("[data-clave]");
    if (tocada && e.target.closest(".pulsa") && !e.target.closest("[data-vale]")) {
      const { clave } = tocada.dataset;
      if (e.shiftKey || e.metaKey) return eligeCon(e, clave);
      vista.ancla = clave;
      if (vista.elegidas?.size) elige([]);
    }
    const canal = e.target.closest("[data-canal]");
    if (canal) return abreCanal(canal.dataset.canal);
    const masSuyos = e.target.closest("[data-mas-videos]");
    if (masSuyos) return masVideos(masSuyos);
    const tema = e.target.closest("[data-tema]");
    if (tema) {
      $("live-texto").value = tema.dataset.tema;
      return buscaLive();
    }
    const guarda = e.target.closest("[data-guarda]");
    if (guarda) return abreMenu(guarda, [vista.canciones[Number(guarda.dataset.guarda)]]);
    const vale = e.target.closest("[data-vale]");
    if (vale) {
      const c = vista.canciones[Number(vale.dataset.vale)];
      return cambiaCancion(c, { ...ficha(c), duda: false }).catch(error => avisaLive(error.message, true));
    }
    const otra = e.target.closest("[data-otra]");
    if (otra) return buscaOtras(vista.canciones[Number(otra.dataset.otra)]);
    const musica = e.target.closest("[data-musica]");
    if (musica) return mandaAMusica(vista.canciones[Number(musica.dataset.musica)]);
    const saca = e.target.closest("[data-saca]");
    if (saca) return cambiaLista(vista.lista, "quitar", { claves: [vista.canciones[Number(saca.dataset.saca)].clave] });
    const olvida = e.target.closest("[data-olvida]");
    if (olvida) return paraLuego(vista.canciones[Number(olvida.dataset.olvida)], true);
    const deCarpeta = e.target.closest("[data-abre-mia]");
    if (deCarpeta) return abreMia(deCarpeta.dataset.abreMia, vista);
    const abre = e.target.closest("[data-abre]");
    if (abre) {
      const desde = vista;
      const grupo = vista.grupos[Number(abre.dataset.abre)];
      if (grupo.tipo) return abreFuente(grupo.tipo, grupo.id, desde);
      const d = await pide(`/api/${desde.tipo}/${grupo.id}`);
      if (d) ensena({ titulo: d.titulo, modo: desde.modo, texto: desde.texto, entera: true,
                      canciones: d.canciones.map(deCatalogo) }, desde);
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

  // -- buscar alternativa a una de mis listas -------------------------------------

  const enMisListas = c => mias.flatMap(l => l.canciones).find(x => x.clave === c.clave);

  // El video de las de catalogo no se guarda: si ha sonado, lo sabe la cola.
  const buscaOtras = c => abreOtras({ ...c, video_id: c.video_id || cola.find(x => x.clave === c.clave)?.video_id || "" });

  const abreOtras = ventanaDeOtras({
    volumen: () => audio.volumenDelMac,
    calla() { const sonaba = !audio.paused; audio.pause(); return sonaba; },
    sigue() { if (audio.cargada && audio.paused) audio.play().catch(() => {}); },
    avisa: avisaLive,
    cambia: (vieja, nueva) => cambiaCancion(vieja, nueva),
  });

  async function cambiaCancion(vieja, nueva) {
    recibe(await manda("/api/live/cambiar", { clave: vieja.clave, cancion: nueva }));
    if (nueva.video_id === vieja.video_id) return;
    // En la cola, lo mismo. Si era la que estaba puesta, empieza con el nuevo.
    const puesta = cola[actual]?.clave === vieja.clave && !acabada;
    const iba = puesta && (cargando || audio.cargada);
    cola.forEach(c => {
      if (c.clave === vieja.clave) Object.assign(c, nueva, { lista: null, error: "", segundos: undefined, entero: false, local: false, sinVideo: false });
    });
    if (!puesta) return pintaTodo();
    para();
    if (iba) suena(actual); else pintaTodo();
  }

  $("live-dudas").onclick = () => { vista.dudas = !vista.dudas; pintaVista(); $("live-resultados").scrollTop = 0; };

  $("live-todo").onclick = () => ponYa(aLaVista());
  $("live-todo-cola").onclick = () => anade(aLaVista());

  // -- la cola: pulsar, quitar y reordenar -------------------------------------------

  $("live-cola").onclick = e => {
    if (e.target.closest("[data-video]")) return ponVideo(!verVideo);
    const otra = e.target.closest("[data-otra]");
    if (otra) return buscaOtras(enMisListas(cola.find(c => c.id === Number(otra.dataset.otra))));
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

  const alCoger = () => { arrastrando = true; };

  arrastrable($("live-cola"), ".venidera", { alCoger, alSoltar: () => {
    arrastrando = false;
    // La cola ha podido avanzar durante el arrastre: la que ya suena no se mueve.
    const sonando = cola[actual]?.id;
    $("live-cola").querySelector(`.venidera[data-id="${sonando}"]`)?.remove();
    ordenaComoSeVe();
    pintaTodo();
    adelanta();
  } });

  arrastrable($("live-resultados"), ".mia", { alCoger, alSoltar: () => {
    arrastrando = false;
    pintaCola();   // lo que haya cambiado en la cola mientras tanto
    cambiaLista(vista.lista, "ordenar", {
      claves: [...$("live-resultados").querySelectorAll(".mia")].map(f => f.dataset.clave) });
  } });

  $("live-resultados").addEventListener("keydown", async e => {
    const asa = e.target.closest("[data-asa]");
    const paso = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!asa || !paso) return;
    e.preventDefault();
    const { clave } = asa.closest(".mia").dataset;
    const claves = vista.canciones.map(c => c.clave);
    const i = claves.indexOf(clave);
    if (i + paso < 0 || i + paso >= claves.length) return;
    [claves[i], claves[i + paso]] = [claves[i + paso], claves[i]];
    await cambiaLista(vista.lista, "ordenar", { claves });
    $("live-resultados").querySelector(`[data-clave="${clave}"] [data-asa]`)?.focus();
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

  // -- mis listas ----------------------------------------------------------------------

  function pintaMias(yaMismo = false) {
    if (document.body.classList.contains("arrastra-lista") && !yaMismo) return;   // se pinta al soltar
    $("live-seccion").innerHTML = `<span>${SECCION(artistas)}</span>${icono("seccion")}`;
    $("live-seccion").title = `Pulsa para ver ${SECCION(!artistas)}. Para pasar una lista de una a otra, arrástrala hasta aquí.`;
    $("live-seccion").setAttribute("aria-label", `${SECCION(artistas)}. Ver ${SECCION(!artistas)}`);
    const n = escucha.todos().length;
    const grandes = estrecha.matches, rejilla = grandes && !filas;
    $("live-mis-listas").classList.toggle("rejilla", rejilla);
    const fija = artistas ? "" : `
      <div class="tema-live ancha ${vista?.escuchar ? "suena-ahora" : ""}">
        <button class="pulsa" data-escuchar ${vista?.escuchar ? `aria-current="true"` : ""}>
          <span class="portada fija">${icono("escucha")}</span>
          <span class="texto">
            <span class="tema">Para escuchar</span>
            <span class="quien">${cuantosQuedan(n)}</span>
          </span>
        </button>
      </div>` + (!siguiendo.length ? "" : `
      <div class="tema-live ancha ${vista?.siguiendo ? "suena-ahora" : ""}">
        <button class="pulsa" data-siguiendo ${vista?.siguiendo ? `aria-current="true"` : ""}>
          <span class="portada fija">${icono("sigue")}</span>
          <span class="texto">
            <span class="tema">Siguiendo</span>
            <span class="quien">${cuantosSigo(siguiendo)}</span>
          </span>
        </button>
      </div>`);
    const buscado = buscaLista?.trim();
    const entrada = l => {
      const suyas = l.carpeta && listasDe(mias, l.id, abc), abierta = abiertas.has(l.id);
      const puesta = (vista?.lista || vista?.carpeta) === l.id;
      return `
      <div class="tema-live ${puesta ? "suena-ahora" : ""}" data-fila="${l.id}">
        ${suyas && !buscado && !rejilla ? `<button class="pliega" data-pliega="${l.id}" aria-expanded="${abierta}"
                aria-label="${abierta ? "Plegar" : "Desplegar"} «${escapa(l.nombre)}»">${icono("pliega")}</button>` : ""}
        <button class="pulsa" data-mia="${l.id}" title="${escapa(l.nombre)}" ${puesta ? `aria-current="true"` : ""}>
          ${grandes ? caratula(mias, l, rejilla ? 400 : 160)
            : `<span class="portada ${suyas ? "fija" : ""}">${suyas ? icono("carpeta") : img(portadaDe(l), 120)}</span>`}
          <span class="texto">
            <span class="tema">${escapa(l.nombre)}</span>
            <span class="quien">${l.de ? `${escapa(l.de)} · ` : ""}${suyas ? cuantasListas(suyas.length) : cuantas(l.canciones.length)}</span>
          </span>
        </button>
      </div>${suyas && abierta && !buscado && !rejilla ? `<div class="hijas">${suyas.map(entrada).join("")}</div>` : ""}`;
    };
    $("live-filas").innerHTML = icono(filas ? "rejilla" : "filas");
    $("live-filas").title = filas ? "Ver las carátulas en grande" : "Ver en filas";
    $("live-filas").setAttribute("aria-label", $("live-filas").title);
    $("live-abc").setAttribute("aria-pressed", abc);
    $("live-abc").title = abc ? "Están por orden alfabético. Pulsa para verlas como las has puesto tú."
      : "Están como las has puesto tú. Pulsa para verlas por orden alfabético.";
    $("live-lupa-mias").hidden = mias.length < 2 && buscaLista === undefined;
    $("live-lupa-mias").setAttribute("aria-expanded", buscaLista !== undefined);
    $("live-filtra-mias").hidden = buscaLista === undefined;
    if (buscado) {
      repinta($("live-mis-listas"), buscaMias(mias, buscado, abc, artistas).map(entrada).join("")
        || `<div class="vacio">No tienes ninguna lista con «${escapa(buscado)}».</div>`);
      return;
    }
    repinta($("live-mis-listas"), fija + (listasDe(mias, "", abc, artistas).map(entrada).join("") || `<div class="vacio">${artistas
        ? "Aquí van las listas de tus artistas, aparte de las demás. Crea una con ＋, o trae una de Mis listas arrastrándola hasta el título."
        : "Todavía no tienes ninguna. Crea una, o guarda una canción desde los resultados."}</div>`));
  }

  /* Todo cambio devuelve las listas como han quedado: esa es la verdad. */
  function recibe(d) {
    mias = alRecibir(d.listas);
    deMusicaYa(mias).forEach(c => enMusica.set(c.clave, { como: "hecho" }));
    if (vista?.lista || vista?.carpeta) {
      const suya = vistaDeMia(mias, vista.lista || vista.carpeta, abc);
      if (!suya) return sube();   // borrada
      vista = { ...vista, ...suya };
      pintaVista();
    } else pintaMias();
  }

  /* Devuelve lo que diga el servidor, o null si no ha podido ser. */
  async function cambiaLista(id, accion, datos) {
    try {
      const d = await manda(`/api/live/listas/${id}/${accion}`, datos);
      recibe(d);
      return d;
    } catch (error) {
      avisaLive(error.message, true);
      pintaVista();   // deshace en pantalla lo que no se ha guardado
      return null;
    }
  }

  /* Antes de ponerlas en esa lista: si alguna ya esta en otra version, pregunta.
   * Devuelve las que hay que poner, o null si se echa atras. */
  function sinRepes(id, canciones) {
    const lista = mias.find(l => l.id === id), repes = lista ? repetidasEn(lista, canciones) : [];
    if (!repes.length) return canciones;
    const una = repes.length === 1, sola = canciones.length === 1;
    const claves = new Set([...lista.canciones, ...repes.map(r => r.c)].map(c => c.clave));
    const nuevas = canciones.filter(c => !claves.has(c.clave)).length;
    const nombra = c => escapa([c.titulo, c.artista].filter(Boolean).join(" · ")) + (c.duracion ? ` (${duracion(c.duracion)})` : "");
    $("repes-titulo").textContent = una ? "Esta canción ya la tienes" : `${repes.length} canciones ya las tienes`;
    $("repes-que").textContent = `En «${lista.nombre}» ya hay ${una ? "una que parece la misma" : "otras que parecen las mismas"}:`;
    $("repes-lista").innerHTML = repes.map(r => `<li>${nombra(r.otra)}<small>La que vas a poner: ${nombra(r.c)}</small></li>`).join("");
    $("repes-botones").innerHTML = `<button class="secundario" data-que="">${sola ? "No ponerla" : "Cancelar"}</button>` + (nuevas
      ? `<button class="secundario" data-que="todas">Ponerlas todas</button>
         <button class="secundario" data-que="nuevas">Solo ${nuevas === 1 ? "la nueva" : `las ${nuevas} nuevas`}</button>`
      : `<button class="secundario" data-que="todas">${una ? "Ponerla" : "Ponerlas"} igualmente</button>`);
    const caja = $("repes");
    caja.returnValue = "";
    caja.showModal();
    $("repes-lista").scrollTop = 0;
    $("repes-botones").lastElementChild.focus();
    return new Promise(vale => caja.onclose = () => vale(caja.returnValue === "todas" ? canciones
      : caja.returnValue === "nuevas" ? canciones.filter(c => !repes.some(r => r.c === c)) : null));
  }
  $("repes").onclick = e => {
    const boton = e.target.closest("[data-que]");
    if (boton || e.target === $("repes")) $("repes").close(boton?.dataset.que || "");
  };

  async function creaLista(nombre, canciones, donde = {}) {
    try {
      const d = await manda("/api/live/listas", { nombre, canciones: canciones.map(c => ficha(c)), artista: artistas, ...donde });
      recibe(d);
      return d.resultado;
    } catch (error) {
      avisaLive(error.message, true);
      return null;
    }
  }

  const dejaDeBuscar = () => {   // si habia una busqueda en camino, ya no interesa
    busqueda++;
    $("live-buscando").hidden = $("live-error").hidden = true;
  };

  function abreEscuchar() {
    dejaDeBuscar();
    ponPagina("buscar");
    ensena({ titulo: "Para escuchar", escuchar: true, canciones: escucha.todos() }, deDondeVengo());
  }

  function abreSiguiendo() {
    dejaDeBuscar();
    ponPagina("buscar");
    ensena({ ...SIGUIENDO, grupos: siguiendo }, deDondeVengo());
    miraSiguiendo();
  }

  function abreMia(id, desde = deDondeVengo()) {
    const suya = vistaDeMia(mias, id, abc);
    if (!suya) return;
    dejaDeBuscar();
    const mia = mias.find(l => l.id === id), { en } = mia;
    artistas = esDeArtistas(mias, mia);
    if (en) abiertas.add(en);   // que se vea marcada en la columna
    ponPagina("buscar");
    ensena(suya, desde);
  }

  function ponSeccion(cual, yaMismo) {
    artistas = cual;
    if (buscaLista !== undefined) $("live-filtro-mias").placeholder = `Buscar entre ${SECCION(artistas).toLowerCase()}`;
    pintaMias(yaMismo);
    $("live-mis-listas").scrollTop = 0;
  }
  $("live-seccion").onclick = () => ponSeccion(!artistas);

  function pliega(id, abre = !abiertas.has(id)) {
    abiertas[abre ? "add" : "delete"](id);
    pintaMias();
  }

  function ponBuscaLista(texto) {
    buscaLista = texto;
    $("live-filtro-mias").value = texto || "";
    pintaMias();
  }
  $("live-lupa-mias").innerHTML = icono("lupa");
  $("live-lupa-mias").onclick = () => {
    if (buscaLista !== undefined) return ponBuscaLista();
    ponBuscaLista("");
    $("live-filtro-mias").placeholder = `Buscar entre ${SECCION(artistas).toLowerCase()}`;
    $("live-filtro-mias").focus();
  };
  $("live-filtro-mias").oninput = e => { buscaLista = e.target.value; pintaMias(); $("live-mis-listas").scrollTop = 0; };
  $("live-filtra-mias-cierra").onclick = () => { ponBuscaLista(); $("live-lupa-mias").focus(); };
  $("live-filtro-mias").onkeydown = e => {
    if (e.key === "Escape") { e.stopPropagation(); ponBuscaLista(); $("live-lupa-mias").focus(); }
    // Con Intro se abre la primera, sin soltar el teclado.
    if (e.key === "Enter") $("live-mis-listas").querySelector(buscaLista?.trim() ? "[data-mia]" : "no")?.click();
  };

  $("live-filas").onclick = () => {
    filas = !filas;
    guardaAjustes({ listas_filas: filas }).catch(() => {});
    pintaVista();
  };
  $("live-abc").onclick = () => {
    abc = !abc;
    guardaAjustes({ listas_abc: abc }).catch(() => {});
    recibe({ listas: mias });
  };

  $("live-mis-listas").onclick = e => {
    const flecha = e.target.closest("[data-pliega]");
    if (flecha) {
      pliega(flecha.dataset.pliega);
      return $("live-mis-listas").querySelector(`[data-pliega="${flecha.dataset.pliega}"]`).focus();
    }
    const lista = e.target.closest("[data-mia]");
    if (lista) {
      if (estrecha.matches || buscaLista?.trim()) return abreMia(lista.dataset.mia);
      const { mia } = lista.dataset, carpeta = mias.some(l => l.id === mia && l.carpeta);
      // La carpeta que ya se esta viendo, se pliega.
      if (carpeta) pliega(mia, vista?.carpeta !== mia || !abiertas.has(mia));
      if (vista?.carpeta !== mia) abreMia(mia);
    }
    else if (e.target.closest("[data-escuchar]")) abreEscuchar();
    else if (e.target.closest("[data-siguiendo]")) abreSiguiendo();
  };

  let nuevaCarpeta = false;
  function queNueva(carpeta) {
    nuevaCarpeta = carpeta;
    $("live-que-nueva").querySelectorAll("[data-nueva]").forEach(b => {
      const es = (b.dataset.nueva === "carpeta") === carpeta;
      b.classList.toggle("activo", es);
      b.setAttribute("aria-pressed", es);
    });
    $("live-nombre-nueva").placeholder = carpeta ? "Nombre de la carpeta"
      : vista?.carpeta ? `Nueva en ${vista.titulo}` : "Nombre de la lista";
    $("live-nombre-nueva").focus();
  }
  $("live-que-nueva").onclick = e => {
    const b = e.target.closest("[data-nueva]");
    if (b) queNueva(b.dataset.nueva === "carpeta");
  };
  $("live-nueva").onclick = () => {
    const f = $("live-form-nueva");
    f.hidden = !f.hidden;
    if (!f.hidden) { $("live-nombre-nueva").value = ""; queNueva(false); }
  };
  // -- mover listas arrastrando -------------------------------------------------------

  /* A donde iria la lista que se arrastra: en que carpeta (`en`) y delante de cual
   * (`antes`; sin ella, al final). `y` y `dentro` son para pintarlo. Por orden
   * alfabetico el sitio lo pone el nombre, y solo importa la carpeta. */
  /* Con las caratulas en grande no hay carpetas desplegadas: o entra en una, o se
   * pone delante o detras de otra, segun en que mitad se suelte. */
  function aDondeVaEnRejilla(mia, ev, filas, tras) {
    const fila = filas.find(f => {
      const r = f.getBoundingClientRect();
      return ev.clientX >= r.left - 8 && ev.clientX < r.right + 8 && ev.clientY >= r.top - 8 && ev.clientY < r.bottom + 8;
    });
    const l = fila && mias.find(x => x.id === fila.dataset.fila);
    if (!l && esDeArtistas(mias, mia) !== artistas) return { en: "", antes: "" };
    if (!l || l.id === mia.id) return null;
    const r = fila.getBoundingClientRect(), parte = (ev.clientX - r.left) / r.width;
    if (l.carpeta && !mia.carpeta && (abc || parte > .2 && parte < .8)) return { en: l.id, antes: "", dentro: fila };
    if (abc) return esDeArtistas(mias, mia) !== artistas ? { en: "", antes: "" } : null;
    return { en: "", antes: parte < .5 ? l.id : tras(l), x: parte < .5 ? r.left - 7 : r.right + 5, y: r.top, alto: r.height };
  }

  function aDondeVa(mia, ev) {
    const caja = $("live-mis-listas"), marco = caja.getBoundingClientRect();
    if (ev.clientX < marco.left || ev.clientX > marco.right || ev.clientY < marco.top || ev.clientY > marco.bottom) return null;
    const filas = [...caja.querySelectorAll("[data-fila]")];
    const fila = filas.find(f => { const r = f.getBoundingClientRect(); return ev.clientY >= r.top && ev.clientY < r.bottom; });
    const hermanas = en => listasDe(mias, en, false, artistas).filter(l => l.id !== mia.id);
    if (!filas.length) return { en: "", antes: "" };   // en la otra seccion aun no hay ninguna
    const tras = l => { const suyas = hermanas(l.en || ""); return suyas[suyas.findIndex(x => x.id === l.id) + 1]?.id || ""; };
    if (!fila && !caja.classList.contains("rejilla")) {
      const arriba = ev.clientY < filas[0].getBoundingClientRect().top;
      const borde = arriba ? filas[0].getBoundingClientRect().top : filas.at(-1).getBoundingClientRect().bottom;
      return { en: "", antes: arriba ? hermanas("")[0]?.id || "" : "", y: borde };
    }
    if (caja.classList.contains("rejilla")) return aDondeVaEnRejilla(mia, ev, filas, tras);
    const l = mias.find(x => x.id === fila.dataset.fila), r = fila.getBoundingClientRect();
    const parte = (ev.clientY - r.top) / r.height;
    if (l.id === mia.id) return null;
    if (l.carpeta && !mia.carpeta && (abc || parte > .25 && (parte < .75 || abiertas.has(l.id))))
      return { en: l.id, antes: "", dentro: fila };
    if (l.en && mia.carpeta) {   // una carpeta no entra en otra: pasa de largo
      const ultima = fila.parentElement.getBoundingClientRect().bottom;
      return { en: "", antes: tras(mias.find(x => x.id === l.en)), y: ultima };
    }
    const carpeta = l.en && caja.querySelector(`[data-fila="${l.en}"]`);
    if (abc) return { en: l.en || "", antes: "", dentro: carpeta || null };
    return { en: l.en || "", antes: parte < .5 ? l.id : tras(l), y: parte < .5 ? r.top : r.bottom, metida: Boolean(l.en) };
  }

  // El clic que llega al soltar no es para abrir lo que hay debajo.
  const tragaClic = () => addEventListener("click", c => { c.stopPropagation(); c.preventDefault(); },
    { capture: true, once: true, signal: AbortSignal.timeout(50) });

  /* Arrastrando algo, pararse un momento encima de `donde` hace `tarea`. Llamarlo con
   * cada movimiento dice si se esta encima; sin nada, lo deja. */
  function alPararse(donde, tarea) {
    let sobre = null, reloj = 0;
    return ev => {
      const ahora = ev ? document.elementFromPoint(ev.clientX, ev.clientY)?.closest(donde) : null;
      const cual = ahora && (ahora.dataset.fila || ahora.id);
      if (cual !== sobre) {
        clearTimeout(reloj);
        sobre = cual;
        if (cual) reloj = setTimeout(() => tarea(cual), 550);
      }
      return Boolean(ahora);
    };
  }

  $("live-mis-listas").addEventListener("dragstart", e => e.preventDefault());   // las caratulas se arrastran solas
  $("live-mis-listas").addEventListener("pointerdown", e => {
    const fila = e.target.closest("[data-fila]");
    if (!fila || buscaLista?.trim() || e.button !== 0 || e.target.closest("[data-pliega]")) return;
    const caja = $("live-mis-listas"), mia = mias.find(l => l.id === fila.dataset.fila);
    const raya = document.createElement("i"), sombra = document.createElement("div");
    const estaba = artistas, sobreTitulo = alPararse("#live-seccion", () => ponSeccion(!artistas, true));
    let va = null;

    const mueve = ev => {
      if (!arrastrando) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return;   // aun puede ser un clic
        arrastrando = true;
        caja.setPointerCapture(e.pointerId);   // lo de debajo del raton se puede repintar a medias
        fila.classList.add("en-mano");
        raya.className = "raya-sitio";
        sombra.className = "sombra-lista";
        sombra.textContent = mia.nombre;
        document.body.append(raya, sombra);
        document.body.classList.add("arrastra-lista");
      }
      const marco = caja.getBoundingClientRect();
      if (ev.clientY < marco.top + 30) caja.scrollTop -= 12;
      if (ev.clientY > marco.bottom - 30) caja.scrollTop += 12;
      sombra.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 8}px)`;
      const titulo = sobreTitulo(ev);
      va = titulo ? artistas !== estaba && { en: "", antes: "" } : aDondeVa(mia, ev);
      caja.querySelector(".aqui-dentro")?.classList.remove("aqui-dentro");
      va?.dentro?.classList.add("aqui-dentro");
      raya.hidden = !va || va.y === undefined;
      if (!raya.hidden) {
        const sangria = va.metida ? 28 : 8;
        if (va.alto) Object.assign(raya.style, { top: `${Math.max(marco.top, va.y)}px`, left: `${va.x}px`, width: "3px",
                                                 height: `${Math.min(marco.bottom, va.y + va.alto) - Math.max(marco.top, va.y)}px` });
        else Object.assign(raya.style, { height: "2px", top: `${Math.max(marco.top, Math.min(marco.bottom - 2, va.y - 1))}px`,
                                    left: `${marco.left + sangria}px`, width: `${marco.width - sangria - 8}px` });
      }
    };
    const suelta = ev => {
      removeEventListener("pointermove", mueve);
      removeEventListener("pointerup", suelta);
      removeEventListener("pointercancel", suelta);
      removeEventListener("keydown", tecla, true);
      if (!arrastrando) return;
      if (ev.type === "pointerup") mueve(ev);   // la seccion ha podido cambiar con el raton quieto
      arrastrando = false;
      raya.remove();
      sombra.remove();
      sobreTitulo();
      document.body.classList.remove("arrastra-lista");
      tragaClic();
      if (ev.type !== "pointerup" || !va) artistas = estaba;
      pintaMias();
      pintaCola();   // lo que haya cambiado mientras tanto
      if (ev.type !== "pointerup" || !va) return;
      const otra = esDeArtistas(mias, mia) !== artistas;
      const igual = (mia.en || "") === va.en && !otra;
      const hermanas = listasDe(mias, va.en, false, artistas);
      if (igual && (abc || va.antes === (hermanas[hermanas.findIndex(l => l.id === mia.id) + 1]?.id || "")
                    || va.dentro && hermanas.at(-1).id === mia.id)) return;
      if (va.en) abiertas.add(va.en);
      cambiaLista(mia.id, "mover", { en: va.en, antes: va.antes, artista: artistas }).then(d => {
        if (d && !igual) avisaLive(va.en ? `«${mia.nombre}» está ahora en «${mias.find(l => l.id === va.en).nombre}»`
          : otra ? `«${mia.nombre}» está ahora en ${SECCION(artistas)}` : `«${mia.nombre}» está ahora fuera de la carpeta`);
      });
    };
    const tecla = ev => {
      if (ev.key !== "Escape" || !arrastrando) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      suelta(ev);
    };
    addEventListener("pointermove", mueve);
    addEventListener("pointerup", suelta);
    addEventListener("pointercancel", suelta);
    addEventListener("keydown", tecla, true);
  });

  $("live-form-nueva").onsubmit = async e => {
    e.preventDefault();
    const nombre = $("live-nombre-nueva").value.trim();
    if (!nombre) return;
    // Con una carpeta delante, la lista nueva nace dentro de ella.
    const delante = !nuevaCarpeta && mias.find(l => l.id === vista?.carpeta);
    const en = delante && Boolean(delante.artista) === artistas ? delante.id : "";
    const lista = await creaLista(nombre, [], { carpeta: nuevaCarpeta, en });
    if (!lista) return;
    $("live-form-nueva").hidden = true;
    if (buscaLista !== undefined) ponBuscaLista();   // que se vea la nueva
    if (en) return pliega(en, true);
    // Con una busqueda delante se crea para guardar cosas de ella: no se quita.
    if (!vista || esMia(vista)) return abreMia(lista.id);
    avisaLive(`${lista.carpeta ? "Carpeta" : "Lista"} «${lista.nombre}» creada`);
    $("live-mis-listas").querySelector(`[data-mia="${lista.id}"]`)?.scrollIntoView({ block: "nearest" });
  };
  $("live-form-nueva").onkeydown = e => {
    if (e.key === "Escape") { $("live-form-nueva").hidden = true; $("live-nueva").focus(); }
  };

  $("live-renombra").onclick = () => {
    $("live-titulo").hidden = true;
    $("live-form-renombra").hidden = false;
    $("live-nombre-lista").value = vista.titulo;
    $("live-nombre-lista").select();
  };
  $("live-form-renombra").onsubmit = e => {
    e.preventDefault();
    cambiaLista(vista.lista || vista.carpeta, "renombrar", { nombre: $("live-nombre-lista").value });
  };
  $("live-form-renombra").onkeydown = e => { if (e.key === "Escape") pintaVista(); };

  $("live-borra").onclick = () => {
    if (vista.carpeta) {
      const dentro = vista.listas.length;
      if (dentro && !confirm(`¿Borrar la carpeta «${vista.titulo}»?\n\n` + (dentro === 1
        ? "La lista que tiene dentro no se borra: se queda fuera." : `Sus ${dentro} listas no se borran: se quedan fuera.`))) return;
      return cambiaLista(vista.carpeta, "borrar");
    }
    const n = vista.canciones.length;
    if (n && !confirm(`¿Borrar la lista «${vista.titulo}»?\n\nTiene ${cuantas(n)} y no se puede recuperar. ` +
                      `Lo que ya esté en Música se queda como está.`)) return;
    cambiaLista(vista.lista, "borrar");
  };

  // -- el menu de guardar en una lista ------------------------------------------------

  let paraGuardar = [];
  let anclaMenu = null;

  function abreMenu(ancla, canciones) {
    if (!$("live-menu").hidden && anclaMenu === ancla) return cierraMenu();
    paraGuardar = canciones.filter(c => !c.sinVideo);
    anclaMenu = ancla;
    const sola = paraGuardar.length === 1 ? paraGuardar[0].clave : "";
    const menu = $("live-menu");
    const luego = sola && esLargo(paraGuardar[0]), yaLuego = luego && escucha.guardado(paraGuardar[0]);
    menu.innerHTML = `
      <div class="rueda">${luego ? `<button data-luego ${yaLuego ? "data-esta" : ""}
          title="${yaLuego ? "Ya está: pulsa para quitarlo" : "Podcasts y vídeos largos, para luego"}">
          <span>Para escuchar</span><i>${yaLuego ? "✓" : escucha.todos().length}</i></button>` : ""}${[artistas, !artistas].map(cual => [cual, dondeGuardar(mias, abc, cual)]).map(([cual, suyas]) =>
        (suyas.length && mias.some(l => l.artista) ? `<h4>${SECCION(cual)}</h4>` : "") + suyas.map(l => {
        const esta = sola && l.canciones.some(c => c.clave === sola);
        return `<button data-en="${l.id}" ${esta ? "data-esta" : ""}
                  title="${esta ? "Ya está: pulsa para quitarla" : ""}">
          <span>${l.de ? `<small>${escapa(l.de)} › </small>` : ""}${escapa(l.nombre)}</span><i>${esta ? "✓" : l.canciones.length}</i></button>`;
      }).join("")).join("")}</div>
      <form class="live-nombre">
        <input placeholder="${artistas ? "Nueva en Mis artistas" : "Nueva lista"}" aria-label="Nombre de la lista nueva" maxlength="80" autocomplete="off">
        <button class="secundario">Crear</button>
      </form>`;
    menu.setAttribute("aria-label", "Guardar en una lista");
    colocaMenu();
    (menu.querySelector("[data-luego], [data-en]") || menu.querySelector("input")).focus();
  }

  /* Pegado al boton, pero siempre entero dentro de la ventana. */
  function colocaMenu() {
    const menu = $("live-menu");
    menu.hidden = false;
    const b = anclaMenu.getBoundingClientRect(), m = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(b.right - m.width, innerWidth - m.width - 8))}px`;
    menu.style.top = `${b.bottom + m.height + 8 < innerHeight ? b.bottom + 4 : Math.max(8, b.top - m.height - 4)}px`;
  }

  function cierraMenu() {
    $("live-menu").hidden = true;
    if (anclaMenu?.isConnected) anclaMenu.focus();
    anclaMenu = null;
  }

  $("live-menu").onclick = async e => {
    const calidad = e.target.closest("[data-calidad]");
    if (calidad) return ponCalidad(Number(calidad.dataset.calidad));
    const salida = e.target.closest("[data-salida]");
    if (salida) {
      cierraMenu();
      document.activeElement?.blur();   // para que el espacio pause y no vuelva a abrirlo
      if (salida.dataset.salida === (audio.aparato?.id || "")) return;
      return salida.dataset.salida ? enviaA(salida.dataset.salida) : vuelveAlMac();
    }
    const luego = e.target.closest("[data-luego]");
    if (luego) {
      const [c] = paraGuardar;
      cierraMenu();
      return paraLuego(c, "esta" in luego.dataset);
    }
    const boton = e.target.closest("[data-en]");
    if (!boton) return;
    const id = boton.dataset.en;
    const nombre = mias.find(l => l.id === id)?.nombre;
    const quitar = "esta" in boton.dataset;
    const elegidas = paraGuardar;
    cierraMenu();
    const canciones = quitar ? elegidas : await sinRepes(id, elegidas);
    if (!canciones) return;
    const d = quitar
      ? await cambiaLista(id, "quitar", { claves: canciones.map(c => c.clave) })
      : await cambiaLista(id, "anadir", { canciones: canciones.map(c => ficha(c)) });
    if (!d) return;
    avisaLive(quitar ? `Quitada de «${nombre}»`
      : canciones.length === 1 ? `Guardada en «${nombre}»`
      : d.resultado ? `${cuantas(d.resultado)} en «${nombre}»` : `Ya estaban todas en «${nombre}»`);
  };
  $("live-menu").onsubmit = async e => {
    e.preventDefault();
    const nombre = e.target.querySelector("input").value.trim();
    if (!nombre) return;
    const canciones = paraGuardar;
    cierraMenu();
    const lista = await creaLista(nombre, canciones);
    if (lista) avisaLive(`${canciones.length === 1 ? "Guardada" : cuantas(canciones.length)} en «${lista.nombre}»`);
  };
  document.addEventListener("pointerdown", e => {
    if (!$("live-menu").hidden && !e.target.closest("#live-menu") && !anclaMenu?.contains(e.target)) cierraMenu();
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !$("live-menu").hidden) cierraMenu();
  });
  $("live-resultados").addEventListener("scroll", () => { if (!$("live-menu").hidden) cierraMenu(); });

  $("live-guarda").innerHTML = $("live-todo-guarda").innerHTML = icono("guarda");
  $("live-guarda").onclick = () => abreMenu($("live-guarda"), [cola[actual]]);
  $("live-todo-guarda").onclick = () => abreMenu($("live-todo-guarda"), aLaVista());

  // -- anadir a Musica --------------------------------------------------------------------

  /* El boton dice por donde va: nota, porcentaje, hecho o fallo. */
  function pintaMusica(clave) {
    document.querySelectorAll("#live [data-musica-de]").forEach(b => {
      if (clave && b.dataset.musicaDe !== clave) return;
      const v = enMusica.get(b.dataset.musicaDe);
      b.classList.toggle("hecho", v?.como === "hecho");
      b.classList.toggle("fallida", v?.como === "mal");
      b.innerHTML = !v ? icono("musica") : v.como === "hecho" ? "✓" : v.como === "mal" ? "!" : `<small>${v.pct}%</small>`;
      b.title = !v ? "Añadir a Música: descarga el MP3 y lo importa"
        : v.como === "hecho" ? "Añadida a Música"
        : v.como === "mal" ? `${v.porque} Pulsa para reintentar.` : "Descargando para Música…";
      b.setAttribute("aria-label", b.title);
    });
    pintaLote();
  }

  async function mandaAMusica(c) {
    const v = enMusica.get(c.clave);
    if (v?.como === "baja") return;
    // Recordarlo evita duplicados, pero puede haberla borrado y quererla otra vez.
    if (v?.como === "hecho" && !confirm(`«${c.titulo}» ya la añadiste a Música.\n\n¿La añado otra vez?`)) return;
    await empiezaMusica(c);
  }

  async function empiezaMusica(c) {
    enMusica.set(c.clave, { como: "baja", pct: 0, titulo: c.titulo });
    pintaMusica(c.clave);
    try {
      const { item } = await manda("/api/live/musica", ficha(c, true));
      descargas.set(item.id, c.clave);
    } catch (error) {
      noLlega(c.clave, error.message);
    }
  }

  // Mandar una lista entera. `lote` son las claves que van en camino, para
  // poder decir por cual va.
  let lote = null;

  function pintaLote() {
    const boton = $("live-todo-musica");
    boton.disabled = Boolean(lote);
    if (!lote) { boton.textContent = "A Música"; return; }
    const como = [...lote].map(clave => enMusica.get(clave)?.como);
    const bien = como.filter(x => x === "hecho").length, mal = como.filter(x => x === "mal").length;
    boton.textContent = `A Música: ${bien + mal} de ${lote.size}`;
    if (bien + mal + como.filter(x => !x).length < lote.size) return;
    lote = null;
    boton.disabled = false;
    boton.textContent = "A Música";
    if (bien + mal) avisaLive(`${cuantas(bien)} en Música` + (mal ? `. ${mal} no ${mal === 1 ? "ha" : "han"} llegado: están marcadas con !` : ""), mal > 0);
  }

  $("live-todo-musica").onclick = async () => {
    const deMusica = aLaVista().filter(c => !c.audio);   // los podcasts se quedan aqui
    if (!deMusica.length) return avisaLive("En esta lista no hay canciones que mandar a Música");
    const faltan = deMusica.filter(c => !["hecho", "baja"].includes(enMusica.get(c.clave)?.como));
    if (!faltan.length) return avisaLive("Las canciones de esta lista ya están en Música");
    const ya = deMusica.length - faltan.length;
    const minutos = Math.ceil(faltan.length * 25 / 60);
    if (!confirm(`¿Añadir ${cuantas(faltan.length)} de «${vista.titulo}» a Música?\n\n` +
                 (ya ? `${ya === 1 ? "Otra ya está" : `Otras ${ya} ya están`} y no se ${ya === 1 ? "repite" : "repiten"}. ` : "") +
                 `Se descargan de una en una: calcula unos ${minutos} min. Puedes seguir escuchando.`)) return;
    faltan.forEach(c => enMusica.set(c.clave, { como: "baja", pct: 0, titulo: c.titulo }));
    lote = new Set(faltan.map(c => c.clave));
    pintaMusica();
    // De una en una tambien aqui: cada una se busca antes en YouTube y en Deezer.
    for (const c of faltan) await empiezaMusica(c);
  };

  function noLlega(clave, porque) {
    const titulo = enMusica.get(clave)?.titulo || "";
    enMusica.set(clave, { como: "mal", porque, titulo });
    const enLote = lote?.has(clave);   // al acabar el lote se avisa de todas juntas
    pintaMusica(clave);
    if (!enLote) avisaLive(`«${titulo}» no ha llegado a Música. ${porque}`, true);
  }

  function sigue(item) {
    const clave = descargas.get(item.id);
    if (!clave) return;
    const v = enMusica.get(clave);
    if (item.status === "done") {
      descargas.delete(item.id);
      if (!item.en_musica) return noLlega(clave, item.notes.at(-1) || "");
      enMusica.set(clave, { como: "hecho" });
      if (!lote?.has(clave)) avisaLive(`«${v.titulo}» añadida a Música`);
    } else if (item.status === "error") {
      descargas.delete(item.id);
      return noLlega(clave, item.error || "");
    } else v.pct = Math.round(item.progress * 100);
    pintaMusica(clave);
  }

  function olvida(id) {   // la han quitado de la cola antes de terminar
    const clave = descargas.get(id);
    descargas.delete(id);
    if (clave) { enMusica.delete(clave); pintaMusica(clave); }
  }

  document.addEventListener("cola-descargas", ({ detail: msg }) => {
    if (msg.kind === "tele") return cuentaLaTele(msg);
    if (msg.kind === "state" && audio.aparato)   // se ha perdido lo que dijera entretanto
      fetch("/api/tele").then(r => r.json()).then(cuentaLaTele).catch(() => {});
    if (msg.kind === "listas") return ponteAlDia();
    if (msg.kind === "update") sigue(msg.item);
    else if (msg.kind === "removed") msg.ids.forEach(olvida);
    else if (msg.kind === "state") {   // reconexion: ponerse al dia
      const hay = new Map(msg.items.map(i => [i.id, i]));
      [...descargas.keys()].forEach(id => hay.has(id) ? sigue(hay.get(id)) : olvida(id));
    }
  });

  /* Las listas han cambiado: lo habitual es que haya sido desde el movil. Si lo
   * que llega es lo que ya se ve, no se toca nada. */
  let relojAlDia = 0;
  function ponteAlDia() {
    clearTimeout(relojAlDia);
    relojAlDia = setTimeout(async () => {
      if (arrastrando || !$("live-form-renombra").hidden) return ponteAlDia();
      const d = await fetch("/api/live/listas").then(r => r.ok ? r.json() : null).catch(() => null);
      if (!d) return;
      const nuevas = d.en_musica.filter(c => !["baja", "hecho"].includes(enMusica.get(c.clave)?.como));   // mandadas desde el movil
      nuevas.forEach(c => enMusica.set(c.clave, { como: "hecho" }));
      if (nuevas.length) pintaMusica();
      escucha.recibe(d.escuchar);
      if (JSON.stringify(d.listas) !== JSON.stringify(mias)) recibe(d);
    }, 400);
  }

  $("live-musica").onclick = () => mandaAMusica(cola[actual]);

  // -- relacionadas --------------------------------------------------------------------------

  $("live-relacionadas").onclick = async () => {
    const c = cola[actual];
    if (c.audio) return abreFuente("podcasts", programaDe(c), deDondeVengo());
    const mio = ++busqueda;   // si mientras tanto se busca otra cosa, manda esa
    buscandoMix = true;
    $("live-buscando").hidden = true;
    $("live-relacionadas").textContent = "Buscando…";
    pintaReproductor();
    try {
      const canciones = await relacionadas(c);
      if (mio !== busqueda) return;
      // Pedirlas dos veces seguidas no apila vistas: se vuelve a lo de antes.
      const desde = (vista?.relacionadas ? vista.desde : vista) || null;
      ponPagina("buscar");
      ensena({ titulo: `Como «${c.titulo}»`, relacionadas: true, entera: true, canciones }, desde);
    } catch (error) {
      avisaLive(error.message, true);
    } finally {
      buscandoMix = false;
      $("live-relacionadas").textContent = "Relacionadas";
      pintaReproductor();
    }
  };

  $("live-seguir").onchange = async e => {
    seguir = e.target.checked;
    adelanta();
    const r = await guardaAjustes({ seguir }).catch(() => null);
    if (!r?.ok) avisaLive("No he podido recordar ese ajuste", true);
  };

  function pintaAleatorio() {
    $("live-aleatorio").setAttribute("aria-pressed", aleatorio);
    $("live-aleatorio").title = aleatorio ? "Quitar el aleatorio: vuelve el orden de la cola" : "Aleatorio: baraja lo que queda por sonar";
  }
  $("live-aleatorio").innerHTML = icono("aleatorio");
  $("live-aleatorio").onclick = async () => {
    ponAleatorio(!aleatorio);
    pintaAleatorio();
    const r = await guardaAjustes({ aleatorio }).catch(() => null);
    if (!r?.ok) avisaLive("No he podido recordar ese ajuste", true);
  };

  function pintaMix() {
    $("live-mix").setAttribute("aria-pressed", mix);
    $("live-mix").title = mix ? "Quitar el Mix" : "Mix: cada canción entra mientras se apaga la anterior";
  }
  $("live-mix").innerHTML = icono("mix");
  $("live-mix").onclick = async () => {
    mix = !mix;
    pintaMix();
    if (!mix) audio.olvida();
    const r = await guardaAjustes({ mix }).catch(() => null);
    if (!r?.ok) avisaLive("No he podido recordar ese ajuste", true);
  };

  $("live-mi-disco").innerHTML = icono("disco");
  $("live-mi-disco").onclick = async () => {
    ponMiDisco(!deMiDisco);
    const r = await guardaAjustes({ mi_disco: deMiDisco }).catch(() => null);
    if (!r?.ok) avisaLive("No he podido recordar ese ajuste", true);
  };

  // -- el video ------------------------------------------------------------------------

  $("live-ver-video").innerHTML = icono("video");
  $("live-ver-video").onclick = () => ponVideo(!verVideo);
  $("live-amplia").innerHTML = icono("amplia");
  $("live-amplia").title = "Ver en grande";
  $("live-amplia").setAttribute("aria-label", "Ver en grande");
  $("live-amplia").onclick = () => amplia(true);
  $("live-sin-video").onclick = () => cine ? amplia(false) : ponVideo(false);
  // Con doble clic se agranda o vuelve a la cola, salvo que empezara en un boton:
  // el segundo clic cae ya sobre el video y lo desharia.
  let enBoton = false;
  caja.addEventListener("click", e => { if (e.detail === 1) enBoton = Boolean(e.target.closest("button")); }, true);
  caja.ondblclick = () => { if (!enBoton) amplia(!cine); };
  ["pointermove", "pointerdown", "keydown"].forEach(e => document.addEventListener(e, () => { if (cine) despierta(); }));
  audio.addEventListener("pause", despierta);
  audio.addEventListener("play", despierta);
  document.addEventListener("keydown", e => {
    if (!cine || !$("live-menu").hidden || document.querySelector("dialog[open]")) return;
    if (e.key !== "Escape" && e.key !== "Backspace") return;
    if (e.target.closest("input:not([type=range])")) return;
    e.preventDefault();
    e.stopImmediatePropagation();   // que el retroceso no mueva lo que hay detras
    amplia(false);
  }, true);

  // -- en la tele ----------------------------------------------------------------------

  let aparatos = [];       // los de la ultima vez que se busco
  let conectando = false;
  let calidadTele = 720;
  let laUsaElMovil = false;

  function pintaTele() {
    const b = $("live-tele"), nombre = audio.aparato?.nombre;
    b.classList.toggle("puesta", Boolean(nombre));
    b.classList.toggle("conectando", conectando);
    b.innerHTML = icono("tele") + (nombre ? `<span>${escapa(nombre)}</span>` : "");
    b.title = nombre ? `Suena en «${nombre}»` : "Enviar a la tele";
    b.setAttribute("aria-label", nombre ? `Suena en ${nombre}. Cambiar` : "Enviar a la tele");
  }

  function pintaMenuTele(buscando) {
    const aqui = audio.aparato, menu = $("live-menu");
    const alTanto = audio.cargada && !cargando;
    const otros = aqui && !aparatos.some(a => a.id === aqui.id) ? [aqui, ...aparatos] : aparatos;
    const opcion = (id, nombre) => `<button data-en data-salida="${escapa(id)}"
        ${id === (aqui?.id || "") ? "data-esta" : ""}><span>${escapa(nombre)}</span><i>${id === (aqui?.id || "") ? "✓" : ""}</i></button>`;
    const en = menu.contains(document.activeElement) ? document.activeElement.dataset.salida : undefined;
    const queSeVe = !aqui || !alTanto ? "" : audio.alto ? `Este se está viendo a ${audio.alto}p.` : "Este no tiene vídeo: solo suena.";
    menu.innerHTML = `<p class="tramo">Dónde suena</p>
      <div class="rueda">${opcion("", "Este Mac")}${otros.map(a => opcion(a.id, a.nombre)).join("")}</div>
      ${buscando ? `<p class="nota">Buscando Chromecast…</p>` : otros.length ? "" : `<p class="nota">No encuentro ningún
        Chromecast. Tiene que estar encendido y en la misma wifi que el Mac, y MegaMusic con permiso en Ajustes del
        Sistema → Privacidad y seguridad → Red local.</p>`}
      ${laUsaElMovil && !buscando ? `<p class="nota">Ahora la tele la está usando el móvil. Si la eliges, pasa al Mac.</p>` : ""}
      ${otros.length ? `<p class="tramo">Calidad del vídeo en la tele</p>
        <div class="modos">${[480, 720, 1080].map(a => `<button class="modo ${a === calidadTele ? "activo" : ""}"
          data-calidad="${a}" aria-pressed="${a === calidadTele}">${a}p</button>`).join("")}</div>
        ${queSeVe && `<p class="nota">${queSeVe}</p>`}` : ""}`;
    menu.setAttribute("aria-label", "Dónde suena");
    colocaMenu();
    ([...menu.querySelectorAll("[data-salida]")].find(b => b.dataset.salida === en)
      || menu.querySelector("[data-esta]")).focus();
  }

  $("live-tele").onclick = async () => {
    const boton = $("live-tele");
    if (!$("live-menu").hidden && anclaMenu === boton) return cierraMenu();
    if (conectando) return;
    anclaMenu = boton;
    pintaMenuTele(true);
    try { ({ aparatos, calidad: calidadTele, movil: laUsaElMovil } = await fetch("/api/tele/aparatos").then(r => r.json())); }
    catch { aparatos = []; }
    if (!$("live-menu").hidden && anclaMenu === boton) pintaMenuTele(false);
  };

  /* Lo que se esta viendo cambia al momento, por donde va. */
  async function ponCalidad(cual) {
    if (cual === calidadTele) return;
    calidadTele = cual;
    pintaMenuTele(false);
    await guardaAjustes({ calidad_tele: cual }).catch(() => {});
    if (!audio.aparato || !audio.alto || cargando) return;
    const t = porDonde(), sonando = vaSonando();
    if (!sonando) audio.vacia();   // en pausa, la nueva entra al darle
    sigueAhi(t, sonando);
  }

  const porDonde = () => cargando || desdeDonde || !audio.cargada ? desdeDonde : audio.currentTime;
  const vaSonando = () => actual >= 0 && !acabada && (cargando || !audio.paused);

  /* La misma cancion, por el mismo sitio, en la otra salida. Lo que estaba en
   * pausa sigue en pausa. */
  function sigueAhi(t, sonando) {
    if (sonando) suena(actual, t);
    else {
      turno++;
      cargando = false;
      desdeDonde = acabada ? 0 : t;
      pintaTodo();
    }
    pintaTele();
  }

  async function enviaA(id) {
    conectando = true;
    pintaTele();
    try {
      const estado = await manda("/api/tele/conecta", { id });
      const t = porDonde(), sonando = vaSonando();   // en el Mac ha seguido hasta ahora
      audio.entra(estado);
      conectando = false;
      sigueAhi(t, sonando);
    } catch (error) {
      conectando = false;
      if (audio.aparato) vuelveAlMac(false);   // se ha soltado la de antes y la nueva no va
      pintaTele();
      avisaLive(error.message, true);
    }
  }

  function vuelveAlMac(sonando = vaSonando()) {
    const t = porDonde();
    audio.sale();
    manda("/api/tele/suelta").catch(() => {});
    sigueAhi(t, sonando);
  }

  function cuentaLaTele(d) {
    if (d.aparato) return audio.recibe(d);
    if (!audio.aparato || conectando) return;
    // No lo ha pedido nadie: aqui no se pone a sonar solo.
    const t = porDonde();
    audio.sale();
    sigueAhi(t, false);
    avisaLive(`${d.motivo || "Se ha soltado la tele"}. Dale a reproducir para seguir en el Mac.`, true);
  }

  // Tras un buen rato en pausa la tele se cierra sola: al darle, vuelve por ahi.
  audio.addEventListener("cerrada", e => { desdeDonde = e.detail; pintaTodo(); });
  audio.addEventListener("no-contesta", e => avisaLive(e.detail, true));
  manda("/api/tele/suelta").catch(() => {});   // si se ha recargado la pagina
  pintaTele();

  // -- los mandos -----------------------------------------------------------------------

  $("live-play").onclick = alterna;
  $("live-quien").onclick = () => { if (cola[actual]?.canal) abreCanal(cola[actual].canal); };
  $("live-next").onclick = siguiente;
  $("live-prev").onclick = previa;
  $("live-menos").onclick = () => salta(-15);
  $("live-mas").onclick = () => salta(30);
  $("live-velocidad").onclick = () => {
    velocidad = otraVelocidad(velocidad);
    ponVelocidad(audio, cola[actual], velocidad);
    pintaReproductor();
    guardaAjustes({ velocidad }).catch(() => {});
  };

  $("live-avance").oninput = e => {
    moviendoAvance = true;
    e.target.style.setProperty("--p", `${e.target.value / e.target.max * 100}%`);
    $("live-ahora").textContent = duracion(Number(e.target.value));
  };
  $("live-avance").onchange = e => {
    moviendoAvance = false;
    if (audio.cargada) audio.currentTime = Number(e.target.value);
    else { desdeDonde = Number(e.target.value); pintaAvance(); recuerda(); }
  };

  function pintaVolumen() {
    const nivel = audio.muted ? 0 : audio.volume;
    $("live-volumen").value = nivel;
    $("live-volumen").style.setProperty("--p", `${nivel * 100}%`);
    $("live-mudo").innerHTML = icono(nivel ? "volumen" : "mudo");
    $("live-mudo").setAttribute("aria-label", nivel ? "Silenciar" : "Quitar silencio");
  }
  $("live-volumen").oninput = e => {
    const v = Number(e.target.value);   // antes de nada: quitar el silencio repinta la barra
    audio.muted = false;
    audio.volume = v;
  };
  $("live-mudo").onclick = () => {
    if (!audio.muted && audio.volume === 0) audio.volume = 1;
    else audio.muted = !audio.muted;
  };
  audio.addEventListener("volumechange", pintaVolumen);

  audio.addEventListener("play", pintaReproductor);
  audio.addEventListener("pause", () => { pintaReproductor(); recuerda(); });
  audio.addEventListener("seeked", () => { pintaAvance(); recuerda(); });
  audio.addEventListener("ended", () => { if (!cargando) siguiente(); });
  audio.addEventListener("timeupdate", () => {
    pintaAvance();
    miraMezcla();
    if (Date.now() - ultimaCola > CADA_TANTO) { ultimaCola = Date.now(); recuerda(); }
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
    const c = cola[actual], t = audio.currentTime;
    if (cargando || !audio.cargada || !c) return;
    // En algo de horas es facil que haya un corte: se retoma por donde iba.
    if (esLargo(c) && (c.corte === undefined || t > c.corte + 20)) { c.corte = t; return suena(actual); }
    if (conRespaldo(c) && !delDisco(c)) { c.local = true; return suena(actual, t); }
    falla(c, "Se ha cortado la reproducción");
  });

  // Nunca dos cosas a la vez: el MP3 de la cola de descargas calla a Live y al reves.
  document.addEventListener("play", e => {
    if (caja.contains(e.target)) return;   // el video va mudo, a la par del audio
    document.querySelectorAll("audio").forEach(a => {
      if (a !== e.target && !(audio.suyo(a) && audio.suyo(e.target))) a.pause();   // las dos de una mezcla
    });
    if (audio.aparato) audio.pause();
  }, true);

  mandosDeSistema({ play: alterna, pause: alterna });   // los demas dependen de lo que suene

  // -- el ancho de las columnas ---------------------------------------------------------------

  // Lo que necesita cada una para seguir siendo util.
  const MINIMO = { izq: 180, centro: 360, der: 230 };
  let anchos = {};   // lo que ha pedido el usuario; vacio, los de la hoja de estilos

  const columna = lado => $("live").querySelector(lado === "izq" ? ":scope > aside" : ":scope > section");

  /* Lo pedido, recortado a lo que cabe. Lo pedido no se toca: si la ventana se
   * estrecha y luego se agranda, la columna recupera su ancho. */
  function aplicaAnchos() {
    const vivo = $("live");
    for (const lado of ["izq", "der"]) {
      if (!anchos[lado]) { vivo.style.removeProperty(`--${lado}`); continue; }
      const otra = columna(lado === "izq" ? "der" : "izq").offsetWidth;
      const hueco = parseFloat(getComputedStyle(vivo).columnGap) || 0;
      const cabe = innerWidth - otra - MINIMO.centro - hueco * 4;
      vivo.style.setProperty(`--${lado}`, `${Math.max(MINIMO[lado], Math.min(anchos[lado], cabe))}px`);
    }
  }

  const recuerdaAnchos = () => guardaAjustes({ anchos }).catch(() => {});

  document.querySelectorAll(".tirador").forEach(t => {
    const lado = t.dataset.tira, signo = lado === "izq" ? 1 : -1;
    const pon = ancho => {
      anchos[lado] = Math.max(MINIMO[lado], ancho);
      aplicaAnchos();
      // Sin esto, pasarse del tope obligaria a desandar lo mismo para volver.
      anchos[lado] = columna(lado).offsetWidth;
    };
    t.addEventListener("pointerdown", e => {
      if (e.button !== 0) return;
      e.preventDefault();
      const x = e.clientX, partida = columna(lado).offsetWidth;
      t.classList.add("en-uso");
      document.body.style.cursor = "col-resize";
      const mueve = ev => pon(partida + signo * (ev.clientX - x));
      const suelta = ev => {
        removeEventListener("pointermove", mueve);
        removeEventListener("pointerup", suelta);
        removeEventListener("pointercancel", suelta);
        t.classList.remove("en-uso");
        document.body.style.cursor = "";
        if (ev.clientX !== x) recuerdaAnchos();
      };
      addEventListener("pointermove", mueve);
      addEventListener("pointerup", suelta);
      addEventListener("pointercancel", suelta);
    });
    t.addEventListener("dblclick", () => { delete anchos[lado]; aplicaAnchos(); recuerdaAnchos(); });
    t.addEventListener("keydown", e => {
      const paso = { ArrowLeft: -20, ArrowRight: 20 }[e.key];
      if (!paso) return;
      e.preventDefault();
      pon(columna(lado).offsetWidth + signo * paso);
      recuerdaAnchos();
    });
  });
  addEventListener("resize", () => { if (!$("live").hidden) aplicaAnchos(); });

  // -- el tamano de la letra, en las dos pantallas ----------------------------------------------

  const LETRA = { minima: 0.8, maxima: 1.6, paso: 0.1 };
  let letra = 1;
  let relojLetra = 0;

  function ponLetra(nueva) {
    letra = Math.round(Math.max(LETRA.minima, Math.min(LETRA.maxima, nueva)) * 10) / 10;
    document.documentElement.style.setProperty("--letra", letra);
  }

  document.addEventListener("keydown", e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    // El = es la tecla del + sin mayusculas en los teclados americanos.
    const nueva = { "+": letra + LETRA.paso, "=": letra + LETRA.paso, "-": letra - LETRA.paso, "0": 1 }[e.key];
    if (nueva === undefined) return;
    e.preventDefault();
    ponLetra(nueva);
    avisaLive(`Letra al ${Math.round(letra * 100)} %`);
    clearTimeout(relojLetra);   // al pulsar varias veces, se guarda solo la ultima
    relojLetra = setTimeout(() => guardaAjustes({ letra }).catch(() => {}), 500);
  });

  // -- entrar y salir ---------------------------------------------------------------------

  const DESCARGAS = "#descargas";

  function cambia(enLive) {
    $("live").hidden = !enLive;
    document.querySelector(".app").hidden = enLive;
    document.body.classList.toggle("en-live", enLive);
    // La app se abre en Live. La marca en la direccion es para el boton ↻ de las
    // descargas, que recarga la pagina: sin ella acabaria aqui.
    history.replaceState(null, "", enLive ? location.pathname : DESCARGAS);
    if (enLive) { aplicaAnchos(); $("live-texto").focus(); }
    pintaImagen();   // en las descargas no se ve: que no siga bajando
  }
  $("abrir-live").onclick = () => cambia(true);
  $("cerrar-live").onclick = () => { $("conectar").close(); cambia(false); };

  document.addEventListener("keydown", e => {
    if ($("live").hidden || e.code !== "Space" || e.target.closest("input, button, textarea, dialog")) return;
    e.preventDefault();
    if (cola.length) alterna();
  });

  cambia(location.hash !== DESCARGAS);
  pintaVolumen();
  pintaMias();
  marcaPagina();
  pintaTodo();
  fetch("/api/live/listas").then(r => r.ok ? r.json() : Promise.reject())
    .then(d => {
      d.en_musica.forEach(c => enMusica.set(c.clave, { como: "hecho" }));
      escucha.recibe(d.escuchar);
      abc = d.abc; filas = d.filas; recibe(d); seguir = $("live-seguir").checked = d.seguir; mix = d.mix; pintaMix(); aleatorio = d.aleatorio; pintaAleatorio(); anchos = d.anchos; aplicaAnchos(); ponLetra(d.letra); velocidad = d.velocidad;
      verVideo = d.video; enGrande = d.video_grande; deMiDisco = d.mi_disco; pintaCola();
      return fetch("/api/live/cola").then(r => r.ok ? r.json() : {}).then(recupera, () => {});
    })
    .catch(() => avisaLive("No he podido leer tus listas", true));
  miraSiguiendo();
  setInterval(miraSiguiendo, 30 * 60 * 1000);
})();
