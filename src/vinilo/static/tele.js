/* Lo que suena, por el Mac o por un Chromecast, con los mandos de un <audio>.
 *
 * Quien lo usa no distingue una salida de otra: play(), pause(), currentTime, los
 * avisos de «ended» o «timeupdate»… Conectado a la tele, cada cosa se le pide al
 * servidor (tele.py), que es quien habla con ella, y lo que ella cuenta vuelve por
 * `recibe`. Lo que se pulsa se da por hecho hasta que conteste, para que los
 * mandos respondan al momento. */
function dosSalidas(el) {
  const AVISOS = ["play", "pause", "seeked", "ended", "timeupdate", "error", "volumechange",
    "loadedmetadata", "durationchange", "ratechange"];
  const ANDA = ["sonando", "espera"];
  const URL_PULSO = URL.createObjectURL(new Blob(["setInterval(() => postMessage(0), 40)"]));

  let aparato = null;       // el Chromecast; sin el, todo va al <audio>
  let cancion = null, n = 0;
  let puesta = false, porPoner = false, parada = true, saltando = false;
  let como = "nada", t = 0, cuando = 0, dura = NaN, ritmo = 1, ritmoPedido = 1;
  let volumen = 1, mudo = false, otroVolumen = null, mandandoVolumen = false;
  let alto = 0;             // de la imagen que se ve alli; 0, solo suena
  let pendientes = 0;       // ordenes sin contestar
  let arranque = null;      // la promesa del play() de lo que esta cargando
  let reloj = 0;

  // Para mezclar hacen falta dos <audio>, y solo en el Mac. En `otro` espera cargada
  // la que viene; al entrar se cambian los papeles y en el se apaga la que se va.
  let otro = null, esperando = "";
  let entrando = false, mezclando = false, nivel = 1, pulso = null;

  const pide = async (ruta, datos) => {
    const r = await fetch(`/api/tele/${ruta}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(datos),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || "La tele no contesta");
    return d;
  };

  const ahora = () => {
    const pasado = como === "sonando" && !parada ? (performance.now() - cuando) / 1000 * ritmo : 0;
    return Math.min(t + pasado, dura || Infinity);
  };
  const fija = (segundo = ahora()) => { t = segundo; cuando = performance.now(); };

  const s = new class extends EventTarget {
    di(tipo, detail) { this.dispatchEvent(new CustomEvent(tipo, { detail })); }

    get aparato() { return aparato; }
    get paused() { return aparato ? parada : el.paused; }
    get duration() { return aparato ? dura : el.duration; }
    get alto() { return aparato && puesta ? alto : 0; }
    get seeking() { return aparato ? saltando : el.seeking; }
    get readyState() { return aparato ? (ANDA.includes(como) ? 4 : 0) : el.readyState; }

    get currentTime() { return !aparato ? el.currentTime : puesta ? ahora() : 0; }
    set currentTime(segundo) {
      if (!aparato) { el.currentTime = segundo; return; }
      if (!puesta) return;
      fija(segundo);
      if (porPoner || como === "cargando") return;
      if (como === "sonando") como = "espera";   // quieta hasta que llegue
      saltando = true;
      this.di("timeupdate");
      const mio = n;
      ordena("salta", segundo).finally(() => {
        if (mio !== n) return;
        saltando = false;
        this.di("seeked");
      });
    }

    get playbackRate() { return aparato ? ritmoPedido : el.playbackRate; }
    set playbackRate(v) {
      if (!aparato) { el.playbackRate = v; return; }
      if (v === ritmoPedido) return;
      ritmoPedido = v;
      if (puesta && !porPoner) ordena("ritmo", v);
    }
    set defaultPlaybackRate(v) { el.defaultPlaybackRate = v; }

    get volume() { return aparato ? volumen : mezclando ? nivel : el.volume; }
    set volume(v) {
      if (!aparato) {
        if (!mezclando) el.volume = v;
        else { nivel = v; this.di("volumechange"); }   // lo aplica la mezcla
        return;
      }
      volumen = v;
      this.di("volumechange");
      mandaVolumen({ volumen: v });
    }
    get muted() { return aparato ? mudo : el.muted; }
    set muted(si) {
      if (!aparato) {
        el.muted = si;
        if (mezclando) { otro.muted = si; this.di("volumechange"); }
        return;
      }
      if (mudo === si) return;
      mudo = si;
      this.di("volumechange");
      mandaVolumen({ mudo: si });
    }

    /* A cuanto suena el Mac, aunque ahora suene la tele. */
    get volumenDelMac() { return el.muted ? 0 : mezclando ? nivel : el.volume; }

    /* Prepara una cancion para el play(). El segundo solo hace falta para la tele:
     * al <audio> se le dice cuando ya sabe lo que dura. */
    carga(c, desde) {
      if (!aparato) { olvida(); el.src = c.audio || `/${audioDe(c)}`; return; }
      n++;
      cancion = c;
      puesta = porPoner = true;
      saltando = false;
      pendientes = 0;
      como = "cargando";
      alto = 0;
      dura = NaN;
      fija(desde);
    }
    get cargada() { return aparato ? puesta : el.hasAttribute("src"); }
    /* Deja de tener nada puesto. */
    vacia() {
      if (!aparato) { olvida(); descarga(el); return; }
      if (puesta && !porPoner) pide("manda", { que: "quita" }).catch(() => {});
      suelta();
    }

    play() {
      if (!aparato) return el.play();
      document.querySelectorAll("audio").forEach(a => a.pause());   // ni el MP3 de las descargas
      if (!porPoner) { para(false); return ordena("sigue"); }
      porPoner = false;
      para(false);
      const mio = n;
      return new Promise((si, no) => {
        arranque = { si, no };
        pide("pon", { ...ficha(cancion, true), duracion: cancion.segundos || cancion.duracion || null,
                      local: delDisco(cancion), portada: caratulaDe(cancion),
                      n, t, ritmo: ritmoPedido })
          .catch(error => { if (mio === n) no(error); });
      });
    }

    pause() {
      if (!aparato) { olvida(); el.pause(); return; }
      corta();
      if (parada) return;
      const sonaba = puesta && ANDA.includes(como);
      para(true);
      if (sonaba) ordena("pausa");
    }

    // -- mezclar una cancion con la siguiente -----------------------------------

    /* Si ese <audio> es uno de los dos de aqui. */
    suyo(a) { return a === el || a === otro; }

    /* Va cargando la que viene, para que pueda entrar en el momento justo. */
    arrima(c) {
      if (aparato || entrando || mezclando || esperando === audioDe(c)) return;
      if (!otro) {
        otro = document.createElement("audio");
        otro.preload = "auto";
        el.after(otro);
        atiende(otro);
      }
      esperando = audioDe(c);
      otro.src = `/${esperando}`;
      otro.defaultPlaybackRate = otro.playbackRate = 1;
    }

    /* Mete la que esperaba mientras se va la que suena. Dice si ha podido: si no,
     * todo sigue como estaba. */
    async mezcla(c, segundos) {
      if (aparato || entrando || mezclando || el.paused) return false;
      if (esperando !== audioDe(c) || otro.readyState < 3) return false;
      entrando = true;
      otro.muted = el.muted;
      otro.volume = 0;
      try { await otro.play(); } catch { olvida(); }
      // Mientras arrancaba se ha podido pausar o poner otra cosa, y eso la suelta.
      if (!entrando) return false;
      nivel = el.volume;
      [el, otro] = [otro, el];
      entrando = false;
      mezclando = true;
      esperando = "";
      const empezo = performance.now();
      // Con la ventana escondida, los relojes de la pagina van a uno por segundo y
      // se oirian los escalones. Los de un Worker, no.
      pulso = new Worker(URL_PULSO);
      pulso.onmessage = () => {
        if (!mezclando) return;
        // Con seno y coseno no se nota un bajon a mitad, como si bajaran en recta.
        const va = Math.min(1, (performance.now() - empezo) / 1000 / segundos) * Math.PI / 2;
        el.volume = nivel * Math.sin(va);
        otro.volume = nivel * Math.max(0, Math.cos(va));
        if (va === Math.PI / 2) olvida();
      };
      return true;
    }

    /* Deja solo lo que esta puesto: corta la mezcla y suelta la que esperaba. */
    olvida() { olvida(); }

    // -- cambiar de salida ------------------------------------------------------

    entra(estado) {
      corta();
      aparato = estado.aparato;
      n = 0;
      suelta();
      ({ volumen, mudo } = estado);
      ritmoPedido = 1;
      olvida();
      descarga(el);
      clearInterval(reloj);
      reloj = setInterval(() => { if (!parada) this.di("timeupdate"); }, 500);
      this.di("volumechange");
    }

    sale() {
      clearInterval(reloj);
      corta();
      suelta();
      aparato = null;
      this.di("volumechange");
    }

    // -- lo que cuenta la tele -----------------------------------------------------

    recibe(d) {
      if (!aparato || d.aparato?.id !== aparato.id) return;
      if (!mandandoVolumen && (d.volumen !== volumen || d.mudo !== mudo)) {
        ({ volumen, mudo } = d);
        this.di("volumechange");
      }
      const acaba = ["fin", "mal", "cerrada"].includes(d.como);
      // Con una orden en el aire, lo que cuenta puede ser de antes de cumplirla.
      if (d.n !== n || !puesta || porPoner || pendientes && !acaba) return;
      const antes = como;
      como = d.como;
      alto = d.alto;
      ritmo = d.ritmo;
      fija(d.t);
      if (d.dura && d.dura !== dura) { dura = d.dura; this.di("durationchange"); }
      if (ANDA.includes(como)) {
        para(false);
        arranque?.si();
        arranque = null;
      } else if (como === "pausa") para(true);   // tambien con el mando de la tele
      else if (acaba && como !== antes) {
        const cargaba = arranque;
        arranque = null;
        if (como === "fin") { para(true); this.di("ended"); }
        else if (como === "mal") {
          if (cargaba) cargaba.no(new DOMException("", "NotSupportedError"));
          else this.di("error");
        } else {
          cargaba?.no(new DOMException("", "AbortError"));
          const segundo = t;
          suelta();
          this.di("cerrada", segundo);
        }
      }
    }
  }();

  function atiende(a) {
    AVISOS.forEach(tipo => a.addEventListener(tipo, () => {
      if (aparato || a !== el || mezclando && tipo === "volumechange") return;
      s.di(tipo);
    }));
  }
  atiende(el);

  function descarga(a) {
    a.pause();
    a.removeAttribute("src");
    a.load();
  }

  function olvida() {
    pulso?.terminate();
    pulso = null;
    if (mezclando) el.volume = nivel;
    if (esperando || mezclando) descarga(otro);
    entrando = mezclando = false;
    esperando = "";
  }

  function para(si) {
    if (parada === si) return;
    fija();
    parada = si;
    s.di(si ? "pause" : "play");
  }

  function corta() {
    arranque?.no(new DOMException("", "AbortError"));
    arranque = null;
  }

  function suelta() {
    puesta = porPoner = saltando = false;
    parada = true;
    como = "nada";
    cancion = null;
    dura = NaN;
    fija(0);
  }

  async function ordena(que, valor = 0) {
    const mio = n;
    pendientes++;
    let d = null;
    try { d = await pide("manda", { que, valor }); }
    catch (error) { s.di("no-contesta", error.message); }
    if (mio !== n) return;
    pendientes--;
    if (d) s.recibe(d);
  }

  /* Al arrastrar salen muchos seguidos: se manda uno y, al volver, el ultimo. */
  async function mandaVolumen(cambio) {
    otroVolumen = { ...otroVolumen, ...cambio };
    if (mandandoVolumen) return;
    mandandoVolumen = true;
    try {
      while (otroVolumen) {
        const v = otroVolumen;
        otroVolumen = null;
        if ("mudo" in v) await pide("manda", { que: "mudo", valor: Number(v.mudo) });
        if ("volumen" in v) await pide("manda", { que: "volumen", valor: v.volumen });
      }
    } catch (error) { otroVolumen = null; s.di("no-contesta", error.message); }
    mandandoVolumen = false;
  }

  return s;
}
