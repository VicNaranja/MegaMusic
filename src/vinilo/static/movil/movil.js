// Live en el movil. Las direcciones son relativas: cuelgan de /d/<llave>/.
(() => {
  const audio = $("audio");
  const FALLOS_SEGUIDOS = 3;   // tantas seguidas no son cosa de la cancion
  const PACIENCIA = 4000;      // lo que se espera antes de dudar de si el Mac esta

  // Una sola lista: antes de `actual`, lo que ha sonado; despues, lo que viene.
  let cola = [], actual = -1;
  let acabada = false, cargando = false;
  let turno = 0;               // cambia con cada cancion; lo que llega tarde se ignora
  let fallos = 0, siguienteId = 1;
  let arrastrando = false;
  let alargando = null;
  let seguir = false;
  let aleatorio = false;
  let enOrden = [];            // en aleatorio, lo que viene tal como estaba sin barajar
  let desdeDonde = 0;          // segundo por el que seguir al cargar
  let tele = null;             // lo ultimo que se sabe de ella, mientras suena alli

  let pagina = "buscar", modo = "youtube", porFecha = false, soloLargos = false;
  let velocidad = 1;           // la de los videos largos
  const vistas = { buscar: null, mias: null };   // `vista.desde` es a donde se vuelve
  const busquedas = { buscar: 0, mias: 0 };      // para ignorar lo que llega cuando ya se ha pedido otra cosa
  let mias = [], leidas = false;
  let buscaLista;   // lo que se busca entre mis listas; sin definir, no se busca
  // Por su nombre o como se han puesto: lo que diga el Mac, hasta que se elija aqui.
  let abc = false, abcAqui = null;
  // En filas, o con las caratulas en grande a dos columnas. Esto es de cada aparato.
  let filas = false;
  let artistas = false;   // se ven Mis artistas, y no Mis listas
  try {
    abcAqui = JSON.parse(localStorage.getItem("listas-abc"));
    filas = JSON.parse(localStorage.getItem("listas-filas")) === true;
  } catch { /* sin almacen */ }
  const rejilla = () => filas ? "" : "rejilla";
  let siguiendo = [];          // los podcasts y canales que se siguen, con lo que traen nuevo
  const enMusica = new Map();  // clave -> como va su viaje a la app Musica del Mac

  // -- hablar con el Mac -----------------------------------------------------

  let relojMac = 0, sondeo = null;
  let repite = null;           // la busqueda que se quedo a medias sin Mac

  /* Hay cosas que al Mac le cuestan de verdad unos segundos, asi que tardar no es
   * faltar. Para saberlo se le pregunta algo que siempre contesta al momento. */
  const responde = () => sondeo ??= fetch("api/live/listas", { cache: "no-store", signal: AbortSignal.timeout(3000) })
    .then(() => true, () => false).finally(() => { sondeo = null; });

  function sinMac() {
    corte("No llego a tu Mac. Comprueba que está encendido, con MegaMusic abierta, y que " +
          (/\.ts\.net$|^100\./.test(location.hostname)
            ? "Tailscale está activado en el móvil y en el Mac."
            : "el móvil está en la wifi de casa. Si todo está bien, apaga y enciende la wifi del móvil."), true);
    clearTimeout(relojMac);
    relojMac = setTimeout(async () => {   // hasta que vuelva
      if (!document.hidden) await responde() ? lee() : sinMac();
    }, 4000);
  }

  async function pide(url, datos) {
    const mando = new AbortController();
    const reloj = setTimeout(async () => { if (!await responde()) mando.abort(); }, PACIENCIA);
    let r;
    try {
      r = await fetch(url, { signal: mando.signal, ...(datos === undefined ? {} : {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(datos),
      }) });
    } catch {
      sinMac();
      throw Object.assign(new Error("No llego a tu Mac"), { sinMac: true });
    } finally { clearTimeout(reloj); }
    const d = await r.json().catch(() => ({}));
    alDia(r.headers.get("x-megamusic"));
    if (r.status === 401) {
      corte("Este móvil ya no está conectado. En el Mac, entra en los Ajustes de MegaMusic y escanea otra vez el QR.");
      throw Object.assign(new Error("Este móvil ya no está conectado"), { sinMac: true });
    }
    corte("");
    if (!r.ok) throw new Error(typeof d.detail === "string" ? d.detail : "No se ha podido hacer");
    return d;
  }

  function corte(texto, reintentar = false) {
    if (!texto) { clearTimeout(relojMac); repite = null; }
    // Solo si cambia: si no, el lector de pantalla lo repetiria cada pocos segundos.
    if ($("corte-texto").textContent !== texto) $("corte-texto").textContent = texto;
    $("reintenta").hidden = !reintentar;
    $("corte").hidden = !texto;
  }

  $("reintenta").onclick = async e => {
    const b = e.currentTarget, pendiente = repite;
    b.disabled = true;
    b.textContent = "Probando…";
    const esta = await responde();
    b.disabled = false;
    b.textContent = "Reintentar";
    if (!esta) return avisa("Tu Mac sigue sin contestar", true);
    lee();
    miraSiguiendo();
    if (pendiente && pendiente.mio === busquedas[pendiente.cual]) carga(pendiente.tarea, pendiente.cual);
  };

  /* La pagina se abre de la copia que guarda el iPhone, para que salga algo aunque
   * el Mac no este. Si el Mac tiene otra mas nueva, se cambia, sin cortar la musica. */
  function alDia(version) {
    if (!version || version === document.documentElement.dataset.version || !audio.paused || conectando) return;
    try {
      if (sessionStorage.getItem("renovada") === version) return;   // ya se ha intentado
      sessionStorage.setItem("renovada", version);
    } catch { return; }
    recuerda();
    fetch(location.href, { cache: "reload" }).then(() => location.reload(), () => {});
  }

  let relojAviso = 0;
  function avisa(texto, mal = false) {
    const caja = $("aviso");
    // Un dialogo abierto tapa todo lo que no este dentro de el.
    (document.querySelector("dialog[open]") || document.body).append(caja);
    caja.textContent = texto;
    caja.classList.toggle("fallo", mal);
    caja.hidden = false;
    clearTimeout(relojAviso);
    relojAviso = setTimeout(() => { caja.hidden = true; }, mal ? 7000 : 3000);
  }

  // -- los videos largos ---------------------------------------------------------

  const escucha = sigueElPunto({
    audio,
    manda: (accion, datos) => pide(`api/live/escuchar/${accion}`, datos),
    vale: () => !cargando && !desdeDonde && audio.hasAttribute("src"),
    alCambiar: otras => {
      const v = vistas.mias, c = cola[actual], p = esLargo(c) && escucha.de(c);
      if (v?.escuchar) v.canciones = escucha.todos();
      if (otras && (!v || v.escuchar)) pintaVista("mias");
      // Sin nada cargado, se ensena ya por donde se seguira.
      if (p && !audio.hasAttribute("src")) { desdeDonde = p.t; pintaAvance(); }
      pintaPuntos(escucha.de);
    },
  });

  function salta(segundos) {
    if (cargando || !cola[actual]) return;
    if (tele) return haz("salta", { valor: Math.max(0, porDonde() + segundos) });
    const a = t => Math.max(0, Math.min(t + segundos, largo() - 1));
    if (audio.hasAttribute("src")) audio.currentTime = a(audio.currentTime);
    else { desdeDonde = a(desdeDonde); pintaAvance(); }
  }

  async function paraLuego(c, quitar) {
    try {
      await escucha[quitar ? "quita" : "guarda"](c);
      avisa(quitar ? "Quitado de Para escuchar" : "Guardado en Para escuchar");
    } catch (error) { avisa(error.message, true); }
  }

  // -- reproducir --------------------------------------------------------------

  /* Averigua el video y deja su audio listo en el Mac. */
  function prepara(c) {
    if (c.audio) return Promise.resolve();   // un episodio ya dice de donde sale
    const pedida = deMiDisco;
    c.lista ??= pide("api/live/prepara", queSuene(c)).then(d => apuntaVideo(c, d, pedida))
      .catch(error => { c.lista = null; throw error; });
    return c.lista;
  }

  const fuente = c => c.audio ? c.audio : c.video_id || delDisco(c) ? audioDe(c)
    : "api/live/suena?" + new URLSearchParams({
      artist: c.artista, title: c.titulo, ...(c.duracion ? { duration: c.duracion } : {}) });

  /* iOS solo deja sonar si play() va en el mismo instante del toque, o pegado al
   * final de la cancion anterior con la pantalla bloqueada. Por eso aqui no se
   * espera a nada antes de llamarlo: si falta saber el video, lo busca el Mac. */
  function suena(indice, desde) {
    const c = cola[indice];
    if (!c) return;
    if (tele) return haz("va", { id: c.id });
    const mio = ++turno, punto = escucha.empieza(c);
    desde ??= punto;
    actual = indice;
    acabada = false;
    cargando = true;
    desdeDonde = desde;
    c.error = "";
    const puesto = audio.src = fuente(c);
    ponVelocidad(audio, c, velocidad);
    const sonando = audio.play();
    pintaTodo();
    const lista = prepara(c);
    lista.catch(() => {});
    setTimeout(async () => {
      const espera = () => mio === turno && cargando;
      if (espera() && !await responde() && espera()) sinMac();
    }, PACIENCIA);
    sonando.then(() => {
      if (mio !== turno) return;
      cargando = false;
      fallos = 0;
      pintaTodo();
      lista.then(() => { if (mio === turno) { pintaReproductor(); adelanta(); } }, () => {});
    }, async error => {
      if (mio !== turno) return;
      // No es un fallo de la cancion: la han pausado, o iOS pide que se toque.
      if (error.name === "AbortError" || error.name === "NotAllowedError") { cargando = false; return pintaTodo(); }
      const iba = vaPorPartes(c), delMac = puesto === `api/live/archivo/${encodeURIComponent(c.clave)}`;
      const porque = await lista.then(() => new Error("No se ha podido reproducir"), e => e);
      if (mio !== turno) return;
      if (c.lista && delMac && !delDisco(c)) return suena(indice, desde);   // su archivo no esta: la de YouTube
      if (c.lista && conRespaldo(c) && !delMac && (c.local || !iba)) { c.local = true; return suena(indice, desde); }
      if (iba && c.lista) { c.entero = true; return suena(indice, desde); }   // el video vale: va entero
      falla(c, porque);
    });
  }

  function falla(c, error) {
    cargando = false;
    c.error = error.message;
    audio.removeAttribute("src");
    audio.load();
    // Sin Mac fallarian todas: no tiene sentido ir saltando.
    if (!error.sinMac && ++fallos < FALLOS_SEGUIDOS && actual + 1 < cola.length) return suena(actual + 1);
    fallos = 0;
    avisa(`«${c.titulo}»: ${error.message}`, true);
    pintaTodo();
  }

  function adelanta() {
    if (tele || audio.paused) return;
    const c = cola[actual + 1];
    if (c) prepara(c).catch(() => {});
    else if (seguir) alarga();
  }

  const relacionadas = async c => {
    await prepara(c);
    return (await pide(`api/live/relacionadas/${c.video_id}`)).videos.map(deYoutube);
  };

  function alarga() {
    const c = cola[actual];
    if (!c || esLargo(c)) return Promise.resolve();   // tras una charla no pega musica
    alargando ??= relacionadas(c).then(todas => { if (seguir) anade(sinRepetir(todas, cola)); })
      .catch(() => {}).finally(() => { alargando = null; });
    return alargando;
  }

  function siguiente() {
    if (tele) return haz("siguiente");
    if (actual + 1 < cola.length) return suena(actual + 1);
    acabada = true;
    audio.pause();
    pintaTodo();
    if (seguir) alarga().then(() => { if (acabada && actual + 1 < cola.length) suena(actual + 1); });
  }

  function previa() {
    if (tele) return haz("previa");
    // En algo largo, volver al principio sin querer seria perder el sitio.
    if (esLargo(cola[actual])) { if (actual > 0) suena(actual - 1); return; }
    if (audio.currentTime > 3 || actual <= 0) { audio.currentTime = 0; return; }
    suena(actual - 1);
  }

  function toca() {
    if (actual < 0) return suena(0);
    if (acabada) return suena(actual + 1 < cola.length ? actual + 1 : actual);
    if (!audio.hasAttribute("src") || audio.error) return suena(actual, desdeDonde);
    const salto = escucha.salto();
    if (salto !== null) audio.currentTime = salto;
    audio.play().catch(() => {});
  }
  const alterna = () => { if (!cola.length) return; if (tele) return haz(tele.parada ? "sigue" : "pausa"); audio.paused || acabada ? toca() : audio.pause(); };

  const largo = () => cola[actual]?.segundos || cola[actual]?.duracion || audio.duration || 0;

  audio.addEventListener("loadedmetadata", () => {
    if (desdeDonde) { audio.currentTime = desdeDonde; desdeDonde = 0; }
  });
  audio.addEventListener("ended", siguiente);
  audio.addEventListener("play", () => pintaReproductor());
  audio.addEventListener("pause", () => { pintaReproductor(); recuerda(); });
  audio.addEventListener("seeked", () => { pintaAvance(); situa(); });
  audio.addEventListener("timeupdate", () => pintaAvance());
  audio.addEventListener("error", () => {
    const c = cola[actual];
    if (cargando || !audio.hasAttribute("src") || !c) return;   // de eso se ocupa suena()
    const t = audio.currentTime;
    // La wifi tiene baches: se retoma una vez por donde iba antes de rendirse.
    if (c.corte === undefined || t > c.corte + 20) { c.corte = t; return suena(actual, t); }
    if (conRespaldo(c) && !delDisco(c)) { c.local = true; return suena(actual, t); }
    falla(c, new Error("Se ha cortado la reproducción"));
  });

  mandosDeSistema({ play: toca, pause: () => audio.pause(), seekto: d => { audio.currentTime = d.seekTime; } });

  function situa() {
    const total = largo();
    if (!total || !navigator.mediaSession?.setPositionState) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: total, position: Math.min(audio.currentTime, total), playbackRate: audio.playbackRate });
    } catch { /* datos a medio cargar */ }
  }

  // -- la cola -------------------------------------------------------------------

  const nueva = c => eligeVersion({ ...c, id: siguienteId++, lista: null, error: "", corte: undefined });
  const buenas = canciones => canciones.filter(c => !c.sinVideo).map(nueva);

  function ponYa(canciones) {
    if (tele) return mete(canciones, "ya");
    const entran = buenas(canciones);
    if (!entran.length) return;
    enOrden.unshift(...entran);
    cola.splice(actual + 1, 0, ...aSuAire(entran));
    suena(actual + 1);
  }
  function anade(canciones) {
    if (tele) return mete(canciones, "final");
    const entran = buenas(canciones);
    enOrden.push(...entran);
    cola.push(...aSuAire(entran));
    pintaTodo();
    adelanta();
  }
  function aContinuacion(c) {
    if (tele) return mete([c], "luego");
    const entran = buenas([c]);
    enOrden.unshift(...entran);
    cola.splice(actual + 1, 0, ...entran);
    pintaTodo();
    adelanta();
  }

  const aSuAire = canciones => aleatorio ? barajadas(canciones) : canciones;

  /* Baraja lo que queda por sonar, o lo devuelve a como estaba, igual que en el Mac. */
  function ponAleatorio(si) {
    if (tele) return haz("aleatorio", { valor: Number(si) });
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
    if (tele) return haz("mi_disco", { valor: Number(si) });
    const c = cola[actual], t = porDonde(), sonaba = cargando || !audio.paused;
    deMiDisco = si;
    cola.forEach(eligeVersion);
    if (c && conRespaldo(c) && c.video_id && !acabada) {
      if (sonaba) return suena(actual, seguirEn(c, t));
      para();
      desdeDonde = seguirEn(c, t);
    }
    pintaTodo();
    adelanta();
  }

  const suSitio = () => aleatorio ? enOrden.map(c => cola.indexOf(c, actual + 1)).filter(i => i >= 0) : [];

  function quita(id) {
    if (tele) return haz("quita", { id });
    const i = cola.findIndex(c => c.id === id);
    if (i < 0) return;
    const eraEsta = i === actual, sonaba = !audio.paused;
    cola.splice(i, 1);
    if (eraEsta) {
      if (i < cola.length && sonaba) return suena(i);
      para();
      actual = Math.min(i, cola.length - 1);
      acabada = i >= cola.length && actual >= 0;
    } else if (i < actual) actual--;
    pintaTodo();
    adelanta();
  }

  function para() { escucha.deja(); turno++; cargando = false; desdeDonde = 0; audio.pause(); audio.removeAttribute("src"); audio.load(); }

  $("vaciar").onclick = () => {
    if (tele) return haz("vacia");
    const c = cola[actual], viva = c && !acabada && !c.error;
    cola = viva ? [c] : [];
    actual = viva ? 0 : -1;
    acabada = false;
    if (!viva) para();
    pintaTodo();
  };

  // iOS cierra las webs cuando le hace falta memoria: al volver, la cola sigue aqui.
  const CAJON = "megamusic-cola";
  function recuerda() {
    try {
      const t = acabada ? 0 : porDonde();
      localStorage.setItem(CAJON, JSON.stringify({ cola: cola.map(c => ficha(c)), actual, acabada, seguir, velocidad, verVideo, enGrande, t, aleatorio, orden: suSitio(), deMiDisco,
        enTele: tele?.cola || enTele }));
    } catch { /* sin sitio: se pierde la cola al cerrar y nada mas */ }
  }
  function recupera() {
    try {
      const g = JSON.parse(localStorage.getItem(CAJON));
      if (!g) return;
      deMiDisco = Boolean(g.deMiDisco);
      cola = g.cola.map(nueva);
      actual = Math.min(g.actual, cola.length - 1);
      ({ acabada, seguir, velocidad = 1, verVideo = false, enGrande = false, aleatorio = false } = g);
      enOrden = (g.orden || []).map(i => cola[i]).filter(Boolean);
      desdeDonde = g.t || 0;
      enTele = g.enTele || "";
    } catch { cola = []; actual = -1; }
  }

  // -- en la tele ------------------------------------------------------------------

  // Alli la cola la lleva el Mac (mando.py), que esta pagina se para al bloquear el
  // movil. Aqui solo se le piden cosas y se ensena lo que contesta.
  let enTele = "";             // la cola que se dejo en la tele, hasta saber si sigue
  let conectando = false;
  let relojTele = 0, aparatos = [];

  /* Por donde va lo que suena, sea donde sea. */
  const porDonde = () => tele
    ? tele.t + (tele.anda ? (performance.now() - tele.cuando) / 1000 * tele.ritmo : 0)
    : cargando || !audio.hasAttribute("src") ? desdeDonde : audio.currentTime;

  function suCola(d) {
    cola = d.canciones.map(c => ({ ...c, lista: null }));
    enOrden = d.orden.map(id => cola.find(c => c.id === id)).filter(Boolean);
  }

  function recibeTele(d) {
    if (!d.aparato) return dejaLaTele(d);
    const antes = tele;
    tele = { ...d, cuando: performance.now() };
    enTele = "";
    if (d.canciones) { suCola(d); delete tele.canciones; }
    const otra = !antes || d.canciones || antes.actual !== d.actual || antes.acabada !== d.acabada || antes.parada !== d.parada;
    ({ actual, acabada, cargando, seguir, velocidad, aleatorio, mi_disco: deMiDisco } = d);
    $("seguir").checked = seguir;
    if (otra) pintaTodo(); else pintaReproductor();
    vigila();
  }

  /* Cada segundo se pregunta como va, y mientras tanto la raya avanza sola. */
  let pidiendo = false;
  function vigila() {
    clearTimeout(relojTele);
    if (!(tele || enTele) || document.hidden) return;
    relojTele = setTimeout(miraLaTele, tele ? 1000 : 3000);
  }
  async function miraLaTele() {
    const id = tele?.cola || enTele;
    if (!id || pidiendo) return vigila();
    const turno = ordenes;
    pidiendo = true;
    try {
      const d = await pide(`api/tele?cola=${id}&rev=${tele?.rev || 0}`);
      // Lo que conteste puede ser de antes de la ultima orden.
      if (turno === ordenes && id === (tele?.cola || enTele)) recibeTele(d);
    } catch { /* ya se avisa arriba */ }
    pidiendo = false;
    vigila();
  }
  setInterval(() => { if (tele?.anda && !document.hidden) pintaAvance(); }, 500);

  let ordenes = 0;
  async function haz(que, datos = {}) {
    const mia = ++ordenes, id = tele.cola;
    try {
      const d = await pide("api/tele/haz", { cola: id, que, rev: tele.rev, ...datos });
      if (tele?.cola === id && mia === ordenes) recibeTele(d);
    } catch (error) { if (!error.sinMac) avisa(error.message, true); }
  }
  const mete = (canciones, donde) => {
    const van = canciones.filter(c => !c.sinVideo).map(c => ficha(c, true));
    if (van.length) haz("mete", { canciones: van, donde });
  };

  /* De vuelta a este aparato, con la cola como haya quedado. */
  function vuelve(d = {}) {
    const t = d.t ?? porDonde();
    tele = null;
    enTele = "";
    clearTimeout(relojTele);
    if (d.canciones) suCola(d);
    if (d.cola) ({ actual, acabada, seguir, velocidad, aleatorio, mi_disco: deMiDisco } = d);
    siguienteId = Math.max(0, siguienteId, ...cola.map(c => c.id + 1));
    $("seguir").checked = seguir;
    cargando = false;
    desdeDonde = acabada ? 0 : t;
  }
  function dejaLaTele(d) {
    const estaba = Boolean(tele || d.cola);
    vuelve(d);
    pintaTodo();
    // Nadie ha tocado nada aqui, asi que no se pone a sonar solo.
    if (estaba) avisa(`${d.motivo || "Se ha soltado la tele"}. Dale a reproducir para seguir aquí.`, true);
  }

  function vuelveAqui() {
    const id = tele.cola, suenaba = !tele.parada && !acabada && actual >= 0;
    ordenes++;
    vuelve();
    pide("api/tele/suelta", { cola: id, que: "pausa" }).catch(() => {});
    if (suenaba) suena(actual, desdeDonde);   // ya: iOS solo deja en el momento del toque
    else pintaTodo();
  }

  async function enviaA(id, quitar = Boolean(tele)) {
    const donde = aparatos.find(a => a.id === id)?.nombre || "la tele";
    const datos = { id, canciones: cola.map(c => ficha(c, true)), actual, acabada, seguir, velocidad, aleatorio, orden: suSitio(), mi_disco: deMiDisco,
                    t: acabada ? 0 : porDonde(), sonando: tele ? !tele.parada : cargando || !audio.paused, quitar };
    escucha.apunta();
    audio.pause();
    conectando = true;
    pintaReproductor();
    avisa(`Conectando con «${donde}»…`);
    try {
      const d = await pide("api/tele/envia", datos);
      conectando = false;
      if (d.ocupada) {
        pintaReproductor();
        return abreHoja(`«${donde}» está en uso`, d.ocupada === "mac" ? "La está usando el Mac." : "La está usando otro móvil.",
          opcion("si", "Ponerla desde aquí") + opcion("no", "Dejarla como está"), { si: () => enviaA(id, true), no: () => {} });
      }
      para();
      ordenes++;
      recibeTele(d);
      $("aviso").hidden = true;
    } catch (error) {
      conectando = false;
      if (tele) miraLaTele();
      pintaReproductor();
      avisa(error.message, true);
    }
  }

  function hojaTele(buscando) {
    const aqui = tele?.aparato;
    const otros = aqui && !aparatos.some(a => a.id === aqui.id) ? [aqui, ...aparatos] : aparatos;
    abreHoja("Dónde suena", "", opcion("aqui", /iPad/.test(navigator.userAgent) ? "Este iPad" : "Este móvil", { marca: aqui ? "" : "✓", si: !aqui }) +
      otros.map(a => opcion("tele", a.nombre, { id: a.id, marca: a.id === aqui?.id ? "✓" : "", si: a.id === aqui?.id })).join("") +
      (buscando ? `<p class="nota">Buscando Chromecast…</p>` : otros.length ? "" : `<p class="nota">El Mac no encuentra ningún Chromecast. Tiene que
        estar encendido y en la misma wifi que el Mac.</p>`) +
      (aqui ? `<label class="volumen avance"><span>Volumen</span><input type="range" style="--p: ${tele.volumen * 100}%" min="0" max="1" step=".02" value="${tele.volumen}" aria-label="Volumen de la tele"></label>` : ""), {
        aqui: () => { if (tele) vuelveAqui(); },
        tele: id => { if (id !== tele?.aparato.id) enviaA(id); },
      });
    $("hoja-cuerpo").dataset.es = "tele";
  }
  async function eligeDonde() {
    if (conectando) return;
    hojaTele(true);
    try { ({ aparatos } = await pide("api/tele/aparatos")); } catch { aparatos = []; }
    if (hoja.open && $("hoja-cuerpo").dataset.es === "tele" && !tocandoVolumen) hojaTele(false);
  }

  /* Al arrastrar salen muchos seguidos: se manda uno y, al volver, el ultimo. */
  let tocandoVolumen = false, otroVolumen = null;
  $("hoja-cuerpo").addEventListener("input", async e => {
    if (!tele || !e.target.closest(".volumen")) return;
    otroVolumen = Number(e.target.value);
    e.target.style.setProperty("--p", `${otroVolumen * 100}%`);
    if (tocandoVolumen) return;
    tocandoVolumen = true;
    while (otroVolumen !== null && tele) {
      const valor = otroVolumen;
      otroVolumen = null;
      await haz("volumen", { valor });
    }
    tocandoVolumen = false;
  });

  // -- pintar ----------------------------------------------------------------------

  function fila(c, { dato, extra = "", clase = "", antes = "" }) {
    const ya = enMusica.get(c.clave)?.como === "hecho" ? "<b>✓</b> " : "";
    return `<div class="fila ${clase}" data-clave="${escapa(c.clave)}" ${c.id ? `data-id="${c.id}"` : ""}>${antes}
      <button class="pulsa" ${dato} ${c.sinVideo ? "disabled" : ""}>
        <span class="portada">${img(caratulaDe(c), 120)}</span>
        <span class="letras">
          <span class="tema">${c.nuevo && !c.id ? `<span class="nuevos">Nuevo · </span>` : ""}${escapa(c.titulo)}</span>
          <span class="quien">${ya}${[escapa(c.artista), c.sinVideo ? "no disponible" : duracion(c.duracion), c.subido && !c.id && hace(c.subido), delDisco(c) && "de tu disco"].filter(Boolean).join(" · ")}${quedaDe(c)}</span>
          ${rayaDe(c)}
          ${c.error ? `<span class="mal">${escapa(c.error)}</span>` : ""}
        </span>
      </button>${extra}</div>`;
  }

  const cabeza = (v, extra = "") => `<header class="cabeza">
    ${v.desde !== undefined ? `<button class="mando" data-atras aria-label="Volver"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.4 7.4 14 6l-6 6 6 6 1.4-1.4-4.6-4.6z"/></svg></button>` : ""}
    <h2>${escapa(v.titulo)}</h2>${extra}</header>`;

  /* Lo mismo repintado se queda a la misma altura: WebKit, al rehacer las filas, lo
   * sube arriba del todo. */
  const alPintar = {};
  function pintaVista(cual) {
    const caja = $(`ver-${cual}`), alto = caja.scrollTop, v = vistas[cual], que = v?.lista || v?.carpeta || v?.titulo;
    rehazVista(cual, que === alPintar[cual]);
    caja.scrollTop = que === alPintar[cual] ? alto : 0;
    alPintar[cual] = que;
  }

  function rehazVista(cual, misma) {
    const caja = $(`ver-${cual}`), v = vistas[cual];
    // Mis listas se releen cada vez que se entra: lo que siga igual no se toca.
    const pon = html => { if (misma && cual === "mias") repinta(caja, html); else caja.innerHTML = html; };
    if (!v) {
      pon(cual === "mias" ? portadaMias()
        : `<div class="vacio">Busca una canción y tócala: suena desde tu Mac.</div>`);
      return;
    }
    if (v.temas) {
      caja.innerHTML = v.temas.map(([titulo, nombres]) => `<h3 class="tramo">${titulo}</h3><div class="temas">${
        nombres.map(n => `<button class="modo" data-tema="${escapa(n)}">${escapa(n)}</button>`).join("")}</div>`).join("");
      return;
    }
    if (v.grupos) {
      caja.innerHTML = cabeza(v, MIOS[v.tipo] && !v.mios ? `<button class="secundario" data-programas>${MIOS[v.tipo].titulo}</button>` : "") + (v.grupos.map((g, i) => `
        <div class="fila"><button class="pulsa" data-abre="${i}">
          <span class="portada">${img(g.portada, 120)}</span>
          <span class="letras"><span class="tema">${escapa(g.titulo)}</span>
            <span class="quien">${escapa(g.autor)}${!g.tipo ? ` · ${g.temas} temas` : nuevosDe(g) || (g.tipo === "podcasts" ? ` · ${cuantosEpisodios(g.temas)}` : "")}</span></span>
        </button></div>`).join("") || `<div class="vacio">${SIN_GRUPOS(v)}</div>`);
      return;
    }
    const sonando = cola[actual]?.clave;
    const conLupa = (v.entera || v.escuchar) && v.canciones.length > 0;
    if (!conLupa) delete v.filtro;
    const lupa = !conLupa ? "" : `<button class="mando" data-lupa aria-label="Buscar aquí dentro" aria-expanded="${v.filtro !== undefined}">${icono("lupa")}</button>`;
    const mas = lupa + (v.lista || v.carpeta ? `<button class="mando" data-opciones aria-label="Opciones de ${v.carpeta ? "la carpeta" : "la lista"}">⋯</button>`
      : v.fuente ? `<button class="secundario" data-sigue aria-pressed="${v.sigue}">${v.sigue ? "✓ Siguiendo" : "Seguir"}</button>` : "");
    pon(cabeza(v, mas) + (v.filtro === undefined ? "" : `<div class="filtra">
        <input type="search" data-filtro value="${escapa(v.filtro)}" placeholder="Buscar en ${escapa(v.titulo)}"
          aria-label="Buscar aquí dentro" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done"></div>`) + (v.consulta ? `<div class="acciones">
        <button class="secundario" data-orden aria-pressed="${porFecha}">Más recientes</button>
        <button class="secundario" data-largos aria-pressed="${soloLargos}">Solo largos</button></div>` : "") +
      (v.fuente?.tipo === "canales" ? `<div class="acciones">
        <button class="secundario" data-largos aria-pressed="${v.largos}">Solo largos</button></div>` : "") +
      (v.entera && v.canciones.length ? `<p class="cuenta">${v.carpeta ? `${cuantasListas(v.listas.length)} · ` : ""}${cuantas(v.canciones.length)}</p>
        <div class="acciones"><button class="principal" data-todo>Reproducir</button>
        <button class="secundario" data-todo-cola>A la cola</button></div>` : "") +
      (v.carpeta ? `<div data-sus-listas class="grandes ${rejilla()}">${v.listas.map(entradaMia).join("") || `<div class="vacio">Esta carpeta está vacía.
        Para meter una lista, ábrela y toca ⋯.</div>`}</div>` : "") + `<div data-sus-canciones>` +
      (v.canciones.map((c, i) => fila(c, {
        dato: `data-suena="${i}"`, clase: c.clave === sonando ? "suena-ahora" : "",
        extra: `<button class="mando" data-mas="${i}" ${c.sinVideo ? "disabled" : ""} aria-label="Opciones de «${escapa(c.titulo)}»">⋯</button>`,
      })).join("") || (v.carpeta ? "" : `<div class="vacio">${v.escuchar
        ? NADA_QUE_ESCUCHAR : v.largos ? SIN_LARGOS(v) : v.fuente ? "No tiene nada que se pueda escuchar aquí." : v.lista
        ? "Esta lista está vacía. Guarda canciones en ella con el botón ⋯." : "No he encontrado canciones."}</div>`)) + `</div>` +
      (v.hasta ? `<div class="acciones"><button class="secundario" data-mas-videos>Ver más</button></div>` : ""));
    pintaPuntos(escucha.de);
    filtraVista(cual);
  }

  /* Lo que se ve es lo que se pone o se encola. */
  const aLaVista = v => v.filtro?.trim() ? v.canciones.filter(c => pasaCancion(v.filtro, c)) : v.canciones;

  /* Esconde filas en vez de repintar: el teclado no se va al escribir. */
  function filtraVista(cual) {
    const v = vistas[cual], caja = $(`ver-${cual}`), texto = v.filtro?.trim();
    const canciones = caja.querySelector("[data-sus-canciones]");
    canciones.hidden = Boolean(v.carpeta) && !texto;   // de una carpeta se ven sus listas
    if (v.filtro === undefined) return;
    canciones.querySelector(".sin-nada")?.remove();
    let n = 0, listas = 0;
    canciones.querySelectorAll(".fila").forEach((f, i) => { if (!(f.hidden = Boolean(texto) && !pasaCancion(texto, v.canciones[i]))) n++; });
    caja.querySelectorAll("[data-sus-listas] .fila").forEach((f, i) => {
      if (!(f.hidden = Boolean(texto) && !filtro(texto)(v.listas[i].nombre))) listas++;
    });
    const cuenta = caja.querySelector(".cuenta");
    if (cuenta) cuenta.textContent = texto ? `${n} de ${cuantas(v.canciones.length)}`
      : `${v.carpeta ? `${cuantasListas(v.listas.length)} · ` : ""}${cuantas(v.canciones.length)}`;
    caja.querySelectorAll("[data-todo], [data-todo-cola]").forEach(b => { b.disabled = !n; });
    if (!n && !listas) canciones.insertAdjacentHTML("beforeend", `<div class="vacio sin-nada">No hay nada con «${escapa(texto)}».</div>`);
  }

  const entrada = (dato, portada, titulo, cuantos, clase = "") => `<div class="fila ${clase}" data-fila="${escapa(dato)}"><button class="pulsa" ${dato}>
      ${portada}
      <span class="letras"><span class="tema">${escapa(titulo)}</span><span class="quien">${cuantos}</span></span></button></div>`;
  const entradaMia = l => entrada(`data-mia="${l.id}"`, caratula(mias, l, filas ? 180 : 500), l.nombre, l.carpeta
    ? cuantasListas(mias.filter(x => x.en === l.id).length)
    : (l.de ? `${escapa(l.de)} · ` : "") + cuantas(l.canciones.length));

  function portadaMias() {
    return `<header class="cabeza"><h1><button data-seccion aria-label="${SECCION(artistas)}. Ver ${SECCION(!artistas)}">${SECCION(artistas)}${icono("seccion")}</button></h1>${mias.length > 1
      ? `<button class="mando" data-lupa-mias aria-label="Buscar entre mis listas" aria-expanded="${buscaLista !== undefined}">${icono("lupa")}</button>
         <button class="mando" data-filas aria-label="${filas ? "Ver las carátulas en grande" : "Ver en filas"}">${icono(filas ? "rejilla" : "filas")}</button>
         <button class="secundario" data-abc aria-pressed="${abc}" aria-label="Por orden alfabético">A–Z</button>` : ""}
      <button class="mando mas" data-nueva aria-label="Nueva lista o carpeta">＋</button></header>` + (buscaLista === undefined ? "" : `<div class="filtra">
        <input type="search" data-busca-lista value="${escapa(buscaLista)}" placeholder="Buscar entre ${SECCION(artistas).toLowerCase()}"
          aria-label="Buscar entre ${SECCION(artistas).toLowerCase()}" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done"></div>`) +
      `<div data-las-mias class="grandes ${rejilla()}">${lasMias()}</div>`;
  }

  function lasMias() {
    const n = escucha.todos().length, buscado = buscaLista?.trim();
    if (buscado) return buscaMias(mias, buscado, abc, artistas).map(entradaMia).join("") ||
      `<div class="vacio">No tienes ninguna lista con «${escapa(buscado)}».</div>`;
    return (artistas ? "" :
      entrada("data-escuchar", `<span class="portada">${icono("escucha")}</span>`, "Para escuchar", cuantosQuedan(n), "ancha") +
      (siguiendo.length ? entrada("data-siguiendo", `<span class="portada">${icono("sigue")}</span>`, "Siguiendo", cuantosSigo(siguiendo), "ancha") : "")) +
      (listasDe(mias, "", abc, artistas).map(entradaMia).join("") ||
        (leidas ? `<div class="vacio">${artistas ? "Aquí van las listas de tus artistas, aparte de las demás. Crea una con ＋, o pasa una de Mis listas desde su ⋯."
          : "Todavía no tienes ninguna. Las que crees aquí también salen en el Mac."}</div>` : ""));
  }

  function pintaCola() {
    if (arrastrando) return;
    $("vaciar").hidden = !cola.length;
    const trozo = (titulo, clase, desde, hasta) => desde >= hasta ? "" : `<h3 class="tramo">${titulo}</h3><div>` +
      cola.slice(desde, hasta).map((c, k) => fila(c, {
        dato: `data-salta="${desde + k}"`, clase,
        antes: clase === "venidera" ? `<button class="asa" data-asa aria-label="Arrastra para mover «${escapa(c.titulo)}»">⠿</button>` : "",
        extra: `<button class="mando" data-quita="${c.id}" aria-label="Quitar «${escapa(c.titulo)}» de la cola">✕</button>`,
      })).join("") + "</div>";
    const corte = acabada ? cola.length : Math.max(actual, 0);
    $("ver-cola").innerHTML = !cola.length
      ? `<div class="vacio">Lo que toques sonará aquí, con lo anterior y lo siguiente.</div>`
      : trozo("Ha sonado", "pasada", 0, acabada ? actual + 1 : corte) +
        (actual >= 0 && !acabada ? trozo(cola[actual].error ? "No ha sonado" : "Sonando", "suena-ahora", actual, actual + 1) : "") +
        trozo("A continuación", "venidera", actual + 1, cola.length);
    pintaPuntos(escucha.de);
  }

  let pintada = null;   // para no volver a cargar la caratula en cada cambio
  function pintaReproductor() {
    const c = cola[actual], sonando = Boolean(c) && !acabada && (tele ? !tele.parada : !audio.paused);
    const donde = tele?.aparato.nombre;
    $("mini").hidden = !c;
    if (!c && $("grande").open) $("grande").close();
    document.body.classList.toggle("cargando", cargando);
    if (pintada !== caratulaDe(c)) {
      pintada = caratulaDe(c);
      $("mini-portada").innerHTML = img(pintada, 120);
      $("portada").innerHTML = img(pintada, 1000);
    }
    $("mini-tema").textContent = $("tema").textContent = c?.titulo || "";
    $("mini-quien").textContent = c?.error || [donde && `En «${donde}»`, c?.artista].filter(Boolean).join(" · ");
    $("en-tele").textContent = donde ? `Suena en «${donde}»` : "";
    $("en-tele").hidden = !donde;
    pintaMiDisco($("mi-disco"), c);
    $("aleatorio").hidden = Boolean(c) && esLargo(c);
    $("aleatorio").setAttribute("aria-pressed", aleatorio);
    $("tele").classList.toggle("puesta", Boolean(donde));
    $("tele").setAttribute("aria-label", donde ? `Suena en ${donde}. Cambiar` : "Enviar a la tele");
    $("quien").textContent = c ? [c.artista, c.album].filter(Boolean).join(" · ") : "";
    $("mal").textContent = c?.error || "";
    for (const id of ["mini-play", "play", "imagen-play"]) {
      const debe = sonando ? "pausa" : "suena";
      if ($(id).dataset.icono !== debe) { $(id).innerHTML = icono(debe); $(id).dataset.icono = debe; }
      $(id).setAttribute("aria-label", sonando ? "Pausar" : "Reproducir");
    }
    const esteLargo = esLargo(c);
    $("prev").disabled = esteLargo && actual <= 0;
    $("menos").hidden = $("mas").hidden = $("velocidad").hidden = !esteLargo;
    $("mandos").classList.toggle("largos", esteLargo);
    $("velocidad").textContent = textoVelocidad(velocidad);
    if (c) mandosDeSistema(esteLargo
      ? { previoustrack: null, nexttrack: null, seekbackward: () => salta(-15), seekforward: () => salta(30) }
      : { previoustrack: previa, nexttrack: siguiente, seekbackward: null, seekforward: null });
    $("next").disabled = $("mini-next").disabled = actual + 1 >= cola.length;
    $("musica").textContent = c ? textoMusica(c.clave, true) : "";
    $("musica").hidden = Boolean(c?.audio);
    $("relacionadas").textContent = c?.audio ? "Episodios" : "Relacionadas";
    pintaImagen();
    pintaAvance();
    if (c && "mediaSession" in navigator) {
      const m = navigator.mediaSession;
      m.playbackState = sonando ? "playing" : "paused";
      if (m.metadata?.title !== c.titulo || m.metadata?.artist !== c.artista) {
        m.metadata = new MediaMetadata({ title: c.titulo, artist: c.artista, album: c.album || "",
          artwork: caratulaDe(c) ? [{ src: portada(caratulaDe(c), 500), sizes: "500x500" }] : [] });
      }
      situa();
    }
  }

  // -- el video, en el sitio de la caratula ------------------------------------------

  let verVideo = false;
  let lleno = false;       // ocupando la pantalla
  let enGrande = false;    // asi lo ha dejado el usuario: cada video se abre ya ocupandola
  let porGirar = false;    // se ha llenado solo, al poner el movil de lado
  let girado = false;      // de lado aunque el movil tenga bloqueado el giro
  const caja = $("imagen");
  const ponImagen = sigueImagen(audio, caja);
  const deLado = matchMedia("(orientation: landscape) and (max-height: 500px)");
  const dePie = matchMedia("(orientation: portrait)");

  function pintaImagen() {
    const c = cola[actual];
    const puede = Boolean(c) && !tele && porPartes && !c.audio && !delDisco(c) && !c.error && !acabada;
    const se = verVideo && puede && (cargando || audio.hasAttribute("src"));
    if (!se && lleno) ponLleno(false);
    if (se && !lleno && enGrande && $("grande").open) return ponLleno(true);
    $("portada").hidden = se;
    $("ver-video").hidden = se || !puede;
    $("escena").classList.toggle("con-video", se);
    caja.hidden = !se;
    // Cerrado el reproductor o bloqueado el movil no lo ve nadie: que no baje nada.
    const visto = se && $("grande").open && !document.hidden;
    ponImagen(visto && !cargando && c.video_id ? c.video_id : "", lleno ? 720 : 480);
    if (se && (!visto || cargando || !c.video_id)) caja.classList.add("cargando");
  }

  function pintaCierra() {
    $("imagen-cierra").innerHTML = lleno ? icono("reduce") : "✕";
    $("imagen-cierra").setAttribute("aria-label", lleno ? "Salir de pantalla completa" : "Ver la carátula");
  }

  let relojMandos = 0;
  /* De pie, sobre el video quedan los mandos de siempre, y se van solo si se toca.
   * Tumbado tiene los suyos, que se esconden solos. */
  function ensenaMandos(si = true) {
    clearTimeout(relojMandos);
    caja.classList.toggle("sin-mandos", lleno && !si);
    $("grande").classList.toggle("sin-mandos", lleno && !si);
    if (lleno && si && (girado || !dePie.matches)) relojMandos = setTimeout(() => { if (!audio.paused && !moviendo) ensenaMandos(false); }, 3500);
  }

  function ponGirado(si) {
    girado = si;
    caja.classList.toggle("girado", si);
    $("grande").classList.toggle("video-de-pie", lleno && !si);
  }

  function ponLleno(si) {
    lleno = si;
    if (!si) porGirar = girado = false;
    caja.classList.toggle("lleno", si);
    ponGirado(girado);
    pintaCierra();
    ensenaMandos();
    pintaImagen();
  }

  function amplia(si) { enGrande = si; ponLleno(si); recuerda(); }

  function ponVideo(si) { verVideo = si; pintaImagen(); recuerda(); }

  $("ver-video").innerHTML = icono("video");
  $("imagen-amplia").innerHTML = icono("amplia");
  $("imagen-gira").innerHTML = icono("gira");
  pintaCierra();
  $("ver-video").onclick = () => ponVideo(true);
  $("imagen-amplia").onclick = () => amplia(true);
  $("imagen-cierra").onclick = () => lleno ? amplia(false) : ponVideo(false);
  $("imagen-gira").onclick = () => { ponGirado(!girado); ensenaMandos(); };
  $("imagen-play").onclick = () => { alterna(); ensenaMandos(); };
  // Dos toques agrandan o devuelven; uno, en grande, saca o esconde los mandos.
  let ultimoToque = 0;
  caja.onclick = e => {
    if (caja.classList.contains("toca")) return ponImagen.ajusta();
    if (e.target.closest(".arriba, .abajo")) { ultimoToque = 0; return ensenaMandos(); }
    const doble = e.timeStamp - ultimoToque < 320;
    ultimoToque = doble ? 0 : e.timeStamp;
    if (doble) amplia(!lleno);
    else if (lleno) ensenaMandos(caja.classList.contains("sin-mandos"));
  };
  deLado.addEventListener("change", () => {
    if (deLado.matches && !caja.hidden && $("grande").open && !lleno) { porGirar = true; ponLleno(true); }
    else if (!deLado.matches && porGirar) ponLleno(false);
    else if (lleno) ensenaMandos();
  });
  $("grande").addEventListener("close", () => { if (lleno) ponLleno(false); else pintaImagen(); });

  let moviendo = false;
  function pintaAvance() {
    const total = largo();
    const t = cargando && !tele ? desdeDonde : Math.min(porDonde(), total);
    const p = total ? t / total * 100 : 0;
    $("mini-avance").style.width = `${p}%`;
    $("total").textContent = $("imagen-total").textContent = total ? duracion(total) : "";
    if (moviendo) return;
    for (const barra of [$("avance"), $("imagen-avance")]) {
      barra.max = total || 1;
      barra.value = t;
      barra.style.setProperty("--p", `${p}%`);
    }
    $("ahora").textContent = $("imagen-ahora").textContent = total ? duracion(t) : "";
  }

  function marca() {
    const sonando = cola[actual]?.clave;
    document.querySelectorAll("#ver-buscar .fila, #ver-mias .fila").forEach(f =>
      f.classList.toggle("suena-ahora", Boolean(sonando) && f.dataset.clave === sonando));
  }

  function pintaTodo() { pintaCola(); pintaReproductor(); marca(); recuerda(); }

  // -- moverse ---------------------------------------------------------------------------

  function ve(a) {
    // Tocar la pestana en la que ya se esta lleva a su principio.
    if (a === pagina && a === "mias") { busquedas.mias++; vistas.mias = null; pintaVista("mias"); }
    pagina = a;
    for (const p of ["buscar", "mias", "cola"]) $(`pag-${p}`).hidden = p !== a;
    document.querySelectorAll("#pestanas button").forEach(b =>
      b.dataset.pag === a ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
    if (a === "mias") lee();
    if (a === "cola") {
      const caja = $("ver-cola"), f = caja.querySelector(".suena-ahora");
      if (f) caja.scrollTop += f.getBoundingClientRect().top - caja.getBoundingClientRect().top - 110;
    }
  }
  $("pestanas").onclick = e => { const b = e.target.closest("button"); if (b) ve(b.dataset.pag); };

  function ensena(cual, v) { vistas[cual] = v; pintaVista(cual); $(`ver-${cual}`).scrollTop = 0; }

  async function carga(tarea, cual = "buscar") {
    const mio = ++busquedas[cual];
    $(`ver-${cual}`).innerHTML = `<div class="espera" role="status" aria-label="Buscando"></div>`;
    try {
      const v = await tarea();
      if (mio === busquedas[cual]) ensena(cual, v);
    } catch (error) {
      if (mio !== busquedas[cual]) return;
      if (error.sinMac) repite = { tarea, cual, mio };
      pintaVista(cual);   // lo que habia antes
      avisa(error.message, true);
    }
  }

  function busca() {
    const texto = $("texto").value.trim(), tipo = modo;
    if (!texto) { if (MIOS[tipo]) misSeguidos(tipo); return; }
    if (PARECE_URL.test(texto)) return avisa("Los enlaces se pegan en el Mac. Aquí, busca por nombre.", true);
    $("texto").blur();   // esconde el teclado
    if (tipo === "youtube") return buscaVideos(texto);
    carga(async () => {
      const d = await pide(`api/${tipo}?${new URLSearchParams({ q: texto })}`);
      const titulo = `«${texto}»`;
      if (tipo === "temas") return { titulo, entera: true, canciones: d.canciones.map(deCatalogo), desde: TEMAS };
      if (tipo === "canciones") return { titulo, canciones: d.canciones.map(deCatalogo) };
      if (tipo.startsWith("radio-")) return deRadio(tipo, texto, d);
      return { titulo, tipo, grupos: d.listas };
    });
  }
  function buscaVideos(consulta) {
    carga(async () => {
      const d = await pide(`api/youtube?${new URLSearchParams({ q: consulta, ...(porFecha ? { orden: "fecha" } : {}),
        ...(soloLargos ? { largos: true } : {}) })}`);
      return { titulo: `«${consulta}»`, consulta, canciones: d.videos.map(deYoutube) };
    });
  }

  // -- podcasts y canales ------------------------------------------------------------------------

  function recibeSiguiendo(d) {
    siguiendo = d.listas;
    for (const tipo of Object.keys(MIOS)) $("modos").querySelector(`[data-modo="${tipo}"]`)
      .classList.toggle("con-nuevos", siguiendo.some(g => g.tipo === tipo && g.nuevos));
    for (const cual of ["buscar", "mias"]) {
      const v = vistas[cual], grupos = v?.mios && misGrupos(v, siguiendo);
      if (grupos && JSON.stringify(v.grupos) !== JSON.stringify(grupos)) { v.grupos = grupos; pintaVista(cual); }
    }
    if (!vistas.mias) pintaVista("mias");
  }
  const miraSiguiendo = () => pide("api/siguiendo").then(recibeSiguiendo).catch(() => {});

  /* Se ensena lo que se sabia y se pone al dia en cuanto contesten. */
  function misSeguidos(tipo) {
    busquedas.buscar++;
    $("texto").value = "";
    ensena("buscar", { ...MIOS[tipo], grupos: misGrupos(MIOS[tipo], siguiendo) });
    miraSiguiendo();
  }

  /* Un programa con sus episodios, o un canal con sus videos. */
  function abreFuente(tipo, id, desde, cual = "buscar", largos = false) {
    carga(async () => {
      const d = await pide(`api/${tipo}/${id}${largos ? "?largos=true" : ""}`);
      if (d.sigue) miraSiguiendo();   // ya se han visto: que se quite el aviso
      return { titulo: d.titulo, fuente: { tipo, id }, sigue: d.sigue, largos, hasta: d.hasta,
               canciones: deFuente(tipo, d), desde };
    }, cual);
  }

  /* Se abre en la pestana en la que se esta, para que la flecha vuelva a lo de antes. */
  function abreCanal(id) {
    const cual = pagina === "mias" ? "mias" : "buscar";
    if (pagina !== cual) ve(cual);
    const antes = vistas[cual];
    abreFuente("canales", id, antes?.fuente?.id === id ? antes.desde : antes, cual);
  }

  async function masVideos(cual, boton) {
    const v = vistas[cual];
    boton.disabled = true;
    boton.textContent = "Buscando…";
    try {
      const d = await pide(`api/canales/${v.fuente.id}?desde=${v.hasta}${v.largos ? "&largos=true" : ""}`);
      const hay = new Set(v.canciones.map(c => c.clave));   // si ha subido algo mientras tanto, se corren
      v.canciones = [...v.canciones, ...deFuente("canales", d).filter(c => !hay.has(c.clave))];
      v.hasta = d.hasta;
    } catch (error) { avisa(error.message, true); }
    if (vistas[cual] !== v) return;
    pintaVista(cual);
  }

  async function sigueA(v, boton) {
    boton.disabled = true;
    try {
      recibeSiguiendo(await pide(`api/${v.fuente.tipo}/${v.fuente.id}/seguir`, { sigue: !v.sigue }));
      v.sigue = !v.sigue;
      avisa(v.sigue ? `Sigues «${v.titulo}»` : `Ya no sigues «${v.titulo}»`);
    } catch (error) { avisa(error.message, true); }
    boton.disabled = false;
    boton.textContent = v.sigue ? "✓ Siguiendo" : "Seguir";
    boton.setAttribute("aria-pressed", v.sigue);
  }

  $("buscador").onsubmit = e => { e.preventDefault(); busca(); };

  const PISTAS = {
    podcasts: "Busca un programa por su nombre", canales: "Busca un canal por su nombre",
    canciones: "Busca una canción o un artista", temas: "Un género, una época, un ambiente…",
    discos: "Busca un disco", listas: "Busca listas de otros", youtube: "Busca en YouTube",
    "radio-youtube": "Una canción o un artista", "radio-deezer": "Un artista",
  };
  $("modos").onclick = e => {
    const b = e.target.closest("[data-modo]");
    if (!b) return;
    const otraVez = modo === b.dataset.modo;
    modo = b.dataset.modo;
    $("modos").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x === b));
    b.scrollIntoView({ inline: "center", block: "nearest" });
    $("texto").placeholder = PISTAS[modo];
    if (modo === "temas") { busquedas.buscar++; return ensena("buscar", TEMAS); }
    if (MIOS[modo] && (otraVez || !$("texto").value.trim())) return misSeguidos(modo);
    if ($("texto").value.trim()) busca(); else ensena("buscar", null);
  };

  // -- tocar en una lista -------------------------------------------------------------------

  /* Al volver a algo que vive en el Mac, como este ahora y no como estaba. */
  function alDiaDe(v) {
    return v?.mios ? { ...v, grupos: misGrupos(v, siguiendo) }
      : v?.escuchar ? { ...v, canciones: escucha.todos() }
      : v?.lista || v?.carpeta ? alDiaMia(v) : v;
  }
  /* Una lista o una carpeta como esta ahora; si ya no existe, lo de mas atras. */
  function alDiaMia(v) {
    const suya = vistaDeMia(mias, v.lista || v.carpeta, abc);
    return suya ? { ...v, ...suya } : alDiaDe(v.desde) || null;
  }

  for (const cual of ["buscar", "mias"]) $(`ver-${cual}`).onclick = e => {
    const v = vistas[cual], b = e.target.closest("button");
    if (!b) return;
    const d = b.dataset;
    if ("atras" in d) ensena(cual, alDiaDe(v.desde));
    else if ("programas" in d) misSeguidos(v.tipo);
    else if ("masVideos" in d) masVideos(cual, b);
    else if ("sigue" in d) sigueA(v, b);
    else if ("orden" in d) { porFecha = !porFecha; buscaVideos(v.consulta); }
    else if ("largos" in d && v.fuente) abreFuente(v.fuente.tipo, v.fuente.id, v.desde, cual, !v.largos);
    else if ("largos" in d) { soloLargos = !soloLargos; buscaVideos(v.consulta); }
    else if (d.tema) { $("texto").value = d.tema; busca(); }
    else if (d.abre) {
      const g = v.grupos[d.abre];
      if (g.tipo) return abreFuente(g.tipo, g.id, v, cual);
      carga(async () => {
        const r = await pide(`api/${v.tipo}/${g.id}`);
        return { titulo: r.titulo, entera: true, canciones: r.canciones.map(deCatalogo), desde: v };
      });
    }
    else if (d.suena) ponYa([v.canciones[d.suena]]);
    else if (d.mas) opciones(v.canciones[d.mas], v.lista);
    else if ("todo" in d) ponYa(aLaVista(v));
    else if ("todoCola" in d) { anade(aLaVista(v)); avisa("Añadidas a la cola"); }
    else if (d.mia) abreMia(d.mia, v || null);
    else if ("lupaMias" in d) {
      buscaLista = buscaLista === undefined ? "" : undefined;
      pintaVista(cual);
      $(`ver-${cual}`).querySelector("[data-busca-lista]")?.focus();
    }
    else if ("lupa" in d) {
      if (v.filtro === undefined) v.filtro = ""; else delete v.filtro;
      pintaVista(cual);
      $(`ver-${cual}`).querySelector("[data-filtro]")?.focus();
    }
    else if ("seccion" in d) { artistas = !artistas; pintaVista(cual); $(`ver-${cual}`).scrollTop = 0; }
    else if ("filas" in d) {
      filas = !filas;
      try { localStorage.setItem("listas-filas", filas); } catch { /* sin almacen, hasta que se cierre */ }
      pintaVista(cual);
    }
    else if ("abc" in d) {
      abc = abcAqui = !abc;
      try { localStorage.setItem("listas-abc", abc); } catch { /* sin almacen, hasta que se cierre */ }
      pintaVista(cual);
    }
    else if ("escuchar" in d) ensena("mias", { titulo: "Para escuchar", escuchar: true, canciones: escucha.todos(), desde: null });
    else if ("siguiendo" in d) { ensena("mias", { ...SIGUIENDO, grupos: siguiendo, desde: null }); miraSiguiendo(); }
    else if ("nueva" in d) abreHoja("Nueva", "", opcion("lista", "Lista de canciones") + opcion("carpeta", "Carpeta para juntar listas"), {
      lista: () => pideNombre("Lista nueva", "", "Crear", nombre => crea(nombre, [])),
      carpeta: () => pideNombre("Carpeta nueva", "", "Crear", nombre => crea(nombre, [], { carpeta: true }), "Nombre de la carpeta"),
    });
    else if ("opciones" in d) (v.carpeta ? opcionesCarpeta : opcionesLista)(v);
  };
  for (const cual of ["buscar", "mias"]) {
    $(`ver-${cual}`).addEventListener("input", e => {
      if ("buscaLista" in e.target.dataset) {   // solo las filas: el teclado no se va
        buscaLista = e.target.value;
        $(`ver-${cual}`).querySelector("[data-las-mias]").innerHTML = lasMias();
      }
      if (!("filtro" in e.target.dataset)) return;
      vistas[cual].filtro = e.target.value;
      filtraVista(cual);
    });
    $(`ver-${cual}`).addEventListener("keydown", e => { if (e.key === "Enter" && e.target.matches("[data-filtro], [data-busca-lista]")) e.target.blur(); });
  }

  $("ver-cola").onclick = e => {
    const b = e.target.closest("button");
    if (b?.dataset.quita) quita(Number(b.dataset.quita));
    else if (b?.dataset.salta) suena(Number(b.dataset.salta));
  };
  arrastrable($("ver-cola"), ".venidera", {
    alCoger: () => { arrastrando = true; },
    alSoltar: () => {
      arrastrando = false;
      // La cola ha podido avanzar durante el arrastre: lo que ya suena no se mueve.
      const ids = [...$("ver-cola").querySelectorAll(".venidera")].map(f => Number(f.dataset.id));
      if (tele) return haz("ordena", { ids });
      const pendientes = new Map(cola.slice(actual + 1).map(c => [c.id, c]));
      const orden = ids.map(id => pendientes.get(id)).filter(Boolean);
      orden.forEach(c => pendientes.delete(c.id));
      cola = [...cola.slice(0, actual + 1), ...orden, ...pendientes.values()];
      pintaTodo();
      adelanta();
    },
  });

  // -- las hojas de opciones -------------------------------------------------------------------

  const hoja = $("hoja");
  let alTocar = {};
  function abreHoja(titulo, quien, opcionesHtml, acciones, alEnviar) {
    $("hoja-cuerpo").innerHTML = `<h2>${escapa(titulo)}</h2>${quien ? `<p class="quien">${escapa(quien)}</p>` : ""}${opcionesHtml}`;
    alTocar = acciones;
    $("hoja-cuerpo").onsubmit = e => {
      e.preventDefault();
      const nombre = e.target.querySelector("input").value.trim();
      if (!nombre) return;
      hoja.close();
      alEnviar(nombre);
    };
    delete $("hoja-cuerpo").dataset.es;
    if (!hoja.open) hoja.showModal();
    hoja.scrollTop = 0;
  }
  hoja.onclick = e => {
    if (e.target === hoja) return hoja.close();
    const b = e.target.closest("[data-hace]");
    if (!b) return;
    hoja.close();
    alTocar[b.dataset.hace](b.dataset.id);
  };
  const opcion = (hace, texto, { marca = "", id = "", clase = "", si = false } = {}) =>
    `<button class="opcion ${clase}" data-hace="${hace}" data-id="${escapa(id)}"><span>${escapa(texto)}</span><i class="${si ? "si" : ""}">${marca}</i></button>`;
  const conNombre = (valor, boton, pista = "Nombre de la lista") => `<form><input value="${escapa(valor)}" placeholder="${pista}"
    aria-label="${pista}" maxlength="80" autocomplete="off"><button class="principal">${boton}</button></form>`;

  function opciones(c, lista) {
    const largoYa = escucha.guardado(c);
    abreHoja(c.titulo, c.artista,
      (esLargo(c) ? opcion("luego20", largoYa ? "Quitar de Para escuchar" : "Guardar en Para escuchar") : "") +
      opcion("luego", "Poner a continuación") + opcion("cola", "Añadir al final de la cola") +
      opcion("guarda", "Guardar en una lista") +
      (c.canal && vistas[pagina]?.fuente?.id !== c.canal ? opcion("canal", "Ver el canal") : "") + (c.audio ? "" : opcion("musica", textoMusica(c.clave))) +
      (lista ? opcion("saca", "Quitar de esta lista", { clase: "peligro" }) : ""), {
        luego20: () => paraLuego(c, largoYa),
        luego: () => { aContinuacion(c); avisa("Sonará a continuación"); },
        cola: () => { anade([c]); avisa("Añadida a la cola"); },
        guarda: () => guardaEn(c),
        musica: () => aMusica(c),
        canal: () => abreCanal(c.canal),
        saca: () => cambia(lista, "quitar", { claves: [c.clave] }),
      });
  }

  function guardaEn(c) {
    const mete = async id => { if (await cambia(id, "anadir", { canciones: [ficha(c)] })) avisa("Guardada"); };
    const ya = escucha.guardado(c);
    abreHoja("Guardar en una lista", c.titulo, (esLargo(c)
      ? opcion("luego", "Para escuchar", { marca: ya ? "✓" : escucha.todos().length, si: ya }) : "") + [artistas, !artistas].map(cual => [cual, dondeGuardar(mias, abc, cual)]).map(([cual, suyas]) =>
      (suyas.length && mias.some(l => l.artista) ? `<h3 class="tramo">${SECCION(cual)}</h3>` : "") + suyas.map(l => {
      const esta = l.canciones.some(x => x.clave === c.clave);
      return opcion(esta ? "saca" : "mete", l.de ? `${l.de} › ${l.nombre}` : l.nombre, { id: l.id, marca: esta ? "✓" : l.canciones.length, si: esta });
    }).join("")).join("") + conNombre("", "Crear"), {
      luego: () => paraLuego(c, ya),
      mete: id => {
        const lista = mias.find(l => l.id === id), [repe] = lista ? repetidasEn(lista, [c]) : [];
        if (!repe) return mete(id);
        const { titulo, artista, duracion: dura } = repe.otra;
        abreHoja("Esta canción ya la tienes", `En «${lista.nombre}» ya hay una que parece la misma: ` +
          [titulo, artista, dura && duracion(dura)].filter(Boolean).join(" · "),
          opcion("si", "Ponerla igualmente") + opcion("no", "No ponerla"), { si: () => mete(id), no: () => {} });
      },
      saca: async id => { if (await cambia(id, "quitar", { claves: [c.clave] })) avisa("Quitada de la lista"); },
    }, async nombre => { if (await crea(nombre, [c])) avisa(`Guardada en «${nombre}»`); });
  }

  function opcionesLista(v) {
    abreHoja(v.titulo, cuantas(v.canciones.length),
      (v.canciones.length ? opcion("musica", "Añadir la lista entera a Música") : "") +
      opcion("mueve", "Mover a una carpeta") + otraSeccion(v.lista).boton +
      opcion("nombre", "Cambiar el nombre") + opcion("borra", "Borrar la lista", { clase: "peligro" }), {
        musica: () => listaAMusica(v),
        mueve: () => mueveLista(v), seccion: otraSeccion(v.lista).pasa,
        nombre: () => pideNombre("Cambiar el nombre", v.titulo, "Guardar", nombre => cambia(v.lista, "renombrar", { nombre })),
        borra: () => {
          if (v.canciones.length && !confirm(`¿Borrar «${v.titulo}»? Tiene ${cuantas(v.canciones.length)} y también desaparece del Mac.`)) return;
          cambia(v.lista, "borrar", {});
        },
      });
  }

  /* Pasarla de Mis listas a Mis artistas, o al reves. */
  function otraSeccion(id) {
    const l = mias.find(x => x.id === id), a = !esDeArtistas(mias, l);
    return {
      boton: l.en ? "" : opcion("seccion", `Pasar a ${SECCION(a)}`),
      pasa: async () => {
        if (!await cambia(id, "mover", { artista: a })) return;
        artistas = a;
        avisa(`Está en ${SECCION(a)}`);
      },
    };
  }

  function mueveLista(v) {
    const esta = mias.find(l => l.id === v.lista)?.en || "";
    const lleva = async (en, nombre) => {
      if (en !== esta && await cambia(v.lista, "mover", { en })) avisa(en ? `Está en «${nombre}»` : "Está fuera de las carpetas");
    };
    const carpetas = [artistas, !artistas].flatMap(cual => listasDe(mias, "", abc, cual)).filter(l => l.carpeta);
    abreHoja("Mover a una carpeta", v.titulo, carpetas.map(l => opcion("a", l.nombre, { id: l.id, marca: l.id === esta ? "✓" : "", si: l.id === esta })).join("") +
      (esta ? opcion("fuera", "Sacar de la carpeta") : "") + conNombre("", "Crear", "Carpeta nueva"), {
        a: id => lleva(id, mias.find(l => l.id === id)?.nombre),
        fuera: () => lleva(""),
      }, async nombre => {
        const carpeta = await crea(nombre, [], { carpeta: true });
        if (carpeta) lleva(carpeta.id, nombre);
      });
  }

  function opcionesCarpeta(v) {
    abreHoja(v.titulo, cuantasListas(v.listas.length), opcion("nueva", "Lista nueva aquí dentro") + otraSeccion(v.carpeta).boton +
      opcion("nombre", "Cambiar el nombre") + opcion("borra", "Borrar la carpeta", { clase: "peligro" }), {
        nueva: () => pideNombre("Lista nueva", "", "Crear", nombre => crea(nombre, [], { en: v.carpeta })),
        seccion: otraSeccion(v.carpeta).pasa,
        nombre: () => pideNombre("Cambiar el nombre", v.titulo, "Guardar", nombre => cambia(v.carpeta, "renombrar", { nombre }), "Nombre de la carpeta"),
        borra: () => {
          if (v.listas.length && !confirm(`¿Borrar la carpeta «${v.titulo}»? Las listas que tiene dentro no se borran: se quedan fuera.`)) return;
          cambia(v.carpeta, "borrar", {});
        },
      });
  }

  function pideNombre(titulo, valor, boton, alEnviar, pista) {
    abreHoja(titulo, "", conNombre(valor, boton, pista), {}, alEnviar);
    $("hoja-cuerpo").querySelector("input").focus();
  }

  // -- mis listas, que viven en el Mac ------------------------------------------------------------

  function recibe(d) {
    mias = alRecibir(d.listas);
    deMusicaYa(mias).forEach(c => enMusica.set(c.clave, { como: "hecho" }));
    abc = abcAqui ?? d.abc ?? abc;
    leidas = true;
    d.en_musica?.forEach(c => { if (enMusica.get(c.clave)?.como !== "baja") enMusica.set(c.clave, { como: "hecho" }); });
    if (d.escuchar) { escucha.recibe(d.escuchar); escucha.reintenta(); }
    const v = vistas.mias;
    const mia = v?.lista || v?.carpeta;
    // Buscando dentro, repintar sin que haya cambiado nada esconderia el teclado.
    if (mia && document.activeElement?.matches("[data-filtro]") &&
        JSON.stringify(vistaDeMia(mias, mia, abc)?.canciones) === JSON.stringify(v.canciones)) return;
    if (mia) vistas.mias = alDiaMia(v);
    const buscando = !v && document.activeElement?.matches("[data-busca-lista]");
    if (buscando) repinta($("ver-mias").querySelector("[data-las-mias]"), lasMias());
    else if (!v || mia) pintaVista("mias");
  }
  const lee = () => pide("api/live/listas").then(recibe).catch(() => {});   // el corte ya se avisa arriba

  async function cambia(id, accion, datos) {
    try { recibe(await pide(`api/live/listas/${id}/${accion}`, datos)); return true; }
    catch (error) { avisa(error.message, true); return false; }
  }
  /* Devuelve la lista creada, o null si no ha podido ser. */
  async function crea(nombre, canciones, donde = {}) {
    try {
      const d = await pide("api/live/listas", { nombre, canciones: canciones.map(c => ficha(c)), artista: artistas, ...donde });
      recibe(d);
      return d.resultado;
    } catch (error) { avisa(error.message, true); return null; }
  }
  function abreMia(id, desde = null) {
    const suya = vistaDeMia(mias, id, abc);
    if (suya) ensena("mias", { ...suya, desde });
  }

  // -- anadir a Musica, en el Mac --------------------------------------------------------------------

  function textoMusica(clave, corto = false) {
    const v = enMusica.get(clave);
    if (!v) return corto ? "A Música" : "Añadir a Música en el Mac";
    if (v.como === "baja") return corto ? `${v.pct} %` : `Descargando en el Mac: ${v.pct} %`;
    return corto ? "✓ Música" : "Ya está en Música. Añadir otra vez";
  }

  async function aMusica(c) {
    const v = enMusica.get(c.clave);
    if (v?.como === "baja") return avisa("Ya se está descargando en el Mac");
    if (v && !confirm(`«${c.titulo}» ya la añadiste a Música. ¿La añado otra vez?`)) return;
    avisa("El Mac la está descargando");
    const porque = await llevala(c);
    avisa(porque ? `«${c.titulo}» no ha llegado a Música. ${porque}` : `«${c.titulo}» añadida a Música en el Mac`, Boolean(porque));
  }

  const espera = ms => new Promise(r => setTimeout(r, ms));

  /* Devuelve por que no ha llegado, o nada si ha llegado. */
  async function llevala(c) {
    enMusica.set(c.clave, { como: "baja", pct: 0 });
    pintaReproductor();
    let porque = "";
    try {
      const { id } = await pide("api/live/musica", ficha(c, true));
      for (;;) {
        await espera(2000);
        let v;
        try { v = await pide(`api/live/musica/${id}`); }
        catch (error) { if (error.sinMac) continue; throw error; }   // el Mac sigue aunque no lo oigamos
        if (v.status === "error" || (v.status === "done" && !v.en_musica)) throw new Error(v.error || "");
        if (v.status === "done") break;
        enMusica.set(c.clave, { como: "baja", pct: Math.round(v.progress * 100) });
        pintaReproductor();
      }
      enMusica.set(c.clave, { como: "hecho" });
      lee();
    } catch (error) {
      enMusica.delete(c.clave);
      porque = error.message || "No se ha podido descargar.";
    }
    pintaReproductor();
    return porque;
  }

  async function listaAMusica(v) {
    const faltan = v.canciones.filter(c => !c.audio && !enMusica.has(c.clave));   // los podcasts se quedan aqui
    if (!faltan.length) return avisa("Las canciones de esta lista ya están en Música");
    if (!confirm(`¿Añadir ${cuantas(faltan.length)} de «${v.titulo}» a Música en el Mac? ` +
                 `Deja MegaMusic abierta en el móvil hasta que termine.`)) return;
    let bien = 0;
    for (const [i, c] of faltan.entries()) {
      avisa(`A Música: ${i + 1} de ${faltan.length}`);
      if (!await llevala(c)) bien++;
    }
    const mal = faltan.length - bien;
    avisa(`${cuantas(bien)} en Música` + (mal ? `. ${mal} no ${mal === 1 ? "ha" : "han"} llegado.` : ""), mal > 0);
  }

  // -- los mandos ------------------------------------------------------------------------------------

  $("play").onclick = $("mini-play").onclick = alterna;
  $("next").onclick = $("mini-next").onclick = siguiente;
  $("prev").onclick = previa;
  $("menos").onclick = () => salta(-15);
  $("mas").onclick = () => salta(30);
  $("velocidad").onclick = () => {
    velocidad = otraVelocidad(velocidad);
    if (tele) { haz("ritmo", { valor: velocidad }); return pintaReproductor(); }
    ponVelocidad(audio, cola[actual], velocidad);
    pintaReproductor();
    recuerda();
  };
  $("mini-abre").onclick = () => {
    $("grande").showModal();
    pintaImagen();
    if (deLado.matches && !caja.hidden) { porGirar = true; ponLleno(true); }
  };
  $("grande-cierra").onclick = () => $("grande").close();
  $("grande").addEventListener("close", () => document.body.append($("aviso")));

  /* Deslizar hacia abajo hace lo que la flecha. El reproductor sigue al dedo, y si
   * se suelta pronto vuelve a su sitio. */
  (() => {
    const grande = $("grande");
    const ARRANQUE = 8, BASTA = 130, RAPIDO = .5;   // px, px y px por milisegundo
    let toque = null, yendo = false;

    function mueve(donde, luego) {
      yendo = true;
      const quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;
      grande.style.transition = quieto ? "" : "transform .2s ease-out";
      grande.style.transform = donde;
      setTimeout(() => {
        yendo = false;
        grande.style.transition = grande.style.transform = "";
        luego?.();
      }, quieto ? 0 : 200);
    }

    grande.addEventListener("touchstart", e => {
      // Ni con dos dedos, ni en las barras, ni con el video tumbado a mano, que tiene el abajo a un lado.
      toque = e.touches.length === 1 && !yendo && !girado && grande.scrollTop <= 0 && !e.target.closest("input")
        ? { x: e.touches[0].clientX, y: e.touches[0].clientY, baja: 0, antes: e.timeStamp, ritmo: 0, va: false } : null;
    }, { passive: true });

    grande.addEventListener("touchmove", e => {
      if (!toque) return;
      const dx = e.touches[0].clientX - toque.x, dy = e.touches[0].clientY - toque.y;
      if (!toque.va) {
        if (Math.hypot(dx, dy) < ARRANQUE) return;
        if (dy < Math.abs(dx)) { toque = null; return; }   // va a otra cosa
        toque.va = true;
        toque.y += ARRANQUE;   // que no de un salto al empezar
        grande.style.transition = "";
      }
      e.preventDefault();      // ni se desplaza la pagina ni cuenta como pulsar
      const baja = Math.max(0, e.touches[0].clientY - toque.y);
      toque.ritmo = (baja - toque.baja) / Math.max(1, e.timeStamp - toque.antes);
      toque.baja = baja;
      toque.antes = e.timeStamp;
      grande.style.transform = `translateY(${baja}px)`;
    }, { passive: false });

    const suelta = e => {
      const t = toque;
      toque = null;
      if (!t?.va) return;
      const lanzado = t.ritmo > RAPIDO && e.timeStamp - t.antes < 80;
      if (e.type === "touchend" && (t.baja > BASTA || lanzado)) mueve("translateY(100%)", () => grande.close());
      else mueve("translateY(0)");
    };
    grande.addEventListener("touchend", suelta);
    grande.addEventListener("touchcancel", suelta);
  })();
  hoja.addEventListener("close", () => document.body.append($("aviso")));
  $("guarda").onclick = () => guardaEn(cola[actual]);
  $("musica").onclick = () => aMusica(cola[actual]);
  $("relacionadas").onclick = () => {
    const c = cola[actual], antes = vistas.buscar;
    $("grande").close();
    ve("buscar");
    if (c.audio) return abreFuente("podcasts", programaDe(c), antes?.fuente ? antes.desde : antes);
    carga(async () => ({ titulo: `Como «${c.titulo}»`, relacionadas: true, entera: true,
      canciones: await relacionadas(c), desde: antes?.relacionadas ? antes.desde : antes }));
  };
  $("avance").oninput = $("imagen-avance").oninput = e => {
    moviendo = true;
    e.target.style.setProperty("--p", `${e.target.value / e.target.max * 100}%`);
    $("ahora").textContent = $("imagen-ahora").textContent = duracion(Number(e.target.value));
  };
  $("avance").onchange = $("imagen-avance").onchange = e => {
    moviendo = false;
    if (lleno) ensenaMandos();
    if (tele) { tele.t = Number(e.target.value); tele.cuando = performance.now(); haz("salta", { valor: tele.t }); }
    else if (audio.hasAttribute("src")) audio.currentTime = Number(e.target.value);
    else desdeDonde = Number(e.target.value);
    pintaAvance();
  };
  $("seguir").onchange = e => {
    seguir = e.target.checked;
    if (tele) return haz("seguir", { valor: Number(seguir) });
    recuerda();
    adelanta();
  };
  $("aleatorio").innerHTML = icono("aleatorio");
  $("aleatorio").setAttribute("aria-label", "Aleatorio");
  $("aleatorio").onclick = () => ponAleatorio(!aleatorio);
  $("mi-disco").innerHTML = icono("disco");
  $("mi-disco").onclick = () => ponMiDisco(!deMiDisco);
  $("tele").innerHTML = icono("tele");
  $("tele").onclick = eligeDonde;

  document.addEventListener("visibilitychange", () => {
    pintaImagen();
    if (document.hidden) { escucha.apunta(); return recuerda(); }
    lee();
    miraSiguiendo();
    pintaReproductor();
    miraLaTele();
  });
  addEventListener("pagehide", recuerda);

  recupera();
  $("seguir").checked = seguir;
  pintaVista("buscar");
  pintaVista("mias");
  pintaTodo();
  lee();
  miraSiguiendo();
  miraLaTele();
})();
