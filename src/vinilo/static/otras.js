// Buscar alternativa: otros videos para una cancion de mis listas. Se oyen aqui
// mismo, con su propio <audio>: lo que sonaba espera en pausa y sigue al cerrar.
// Las que vinieron de Musica tienen ademas la del disco: va como un video mas, con
// `disco` y sin `video_id`.
function ventanaDeOtras({ volumen, calla, sigue, cambia, avisa }) {
  const dialogo = $("otras"), lista = $("otras-lista"), texto = $("otras-texto"), barra = $("otras-avance");
  const prueba = new Audio(), caja = $("otras-imagen"), ponImagen = sigueImagen(prueba, caja);
  let c = null;          // la cancion a la que se le busca otro
  let videos = [];
  let probando = "";     // el video que se esta oyendo
  let fallo = "";        // el que no ha sonado
  let turno = 0, busqueda = 0;
  let callada = false;   // si se ha parado lo que sonaba

  const suya = () => c.original || c;   // con la que se compara: la primera que hubo
  const cual = v => v.disco ? "disco" : v.video_id;
  const laDelDisco = () => conRespaldo(c)
    ? [{ disco: true, video_id: "", title: "La de tu disco", uploader: "", duration: suya().duracion }] : [];

  function diferencia(v) {
    const mia = suya().duracion;
    if (!mia || !v.duration) return duracion(v.duration);
    const d = Math.round(v.duration - mia), n = Math.abs(d);
    return `${duracion(v.duration)}, ${n <= 1 ? "igual que la tuya" : `${n < 60 ? `${n} s` : `${Math.round(n / 60)} min`} ${d > 0 ? "más" : "menos"}`}`;
  }

  function pinta() {
    lista.innerHTML = videos.map((v, i) => {
      const esta = v.video_id === c.video_id, suena = cual(v) === probando;
      return `<div class="otra ${esta ? "la-de-ahora" : ""} ${suena ? "probando" : ""}">
        <button class="pulsa" data-prueba="${i}" title="${suena && !prueba.paused ? "Parar" : "Escuchar"}: ${escapa(v.title)}">
          <span class="portada">${img(v.disco ? suCaratula(c) : `https://i.ytimg.com/vi/${v.video_id}/mqdefault.jpg`, 120)}${icono(suena && !prueba.paused ? "pausa" : "suena")}</span>
          <span class="texto">
            <span class="tema">${escapa(v.title)}</span>
            ${v.disco ? "" : `<span class="quien">${escapa(v.uploader)}</span>`}
            ${cual(v) === fallo ? `<span class="mal">No se puede escuchar</span>` : `<span class="quien">${
              [v.disco ? `${duracion(v.duration)} · el archivo que tienes en Música, sin vídeo` : diferencia(v), v.mueve === true ? "vídeo" : v.mueve === false ? "imagen fija" : ""].filter(Boolean).join(" · ")}</span>`}
          </span>
        </button>
        ${esta && !c.duda ? `<span class="ahora-esta">La de ahora</span>`
          : `<button class="secundario" data-usa="${i}">${esta ? "Está bien" : "Usar esta"}</button>`}
      </div>`;
    }).join("");
  }

  function para() {
    turno++;
    probando = "";
    prueba.pause();
    prueba.removeAttribute("src");
    prueba.load();
    ponImagen("", 480);
    $("otras-prueba").hidden = true;
  }

  async function escucha(v) {
    if (cual(v) === probando) return prueba.paused ? prueba.play().catch(() => {}) : prueba.pause();
    para();
    const mio = turno;
    if (calla()) callada = true;
    probando = cual(v);
    fallo = "";
    $("otras-prueba").hidden = false;
    caja.hidden = Boolean(v.disco);
    caja.classList.add("cargando");
    pinta();
    try {
      if (v.disco) {
        prueba.volume = volumen();
        prueba.src = `/${audioDe({ ...c, video_id: "" })}`;
        return await prueba.play();
      }
      const r = await fetch("/api/live/prepara", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: v.video_id, duration: v.duration }) });
      if (!r.ok) throw new Error();
      if (mio !== turno) return;
      prueba.volume = volumen();
      prueba.src = `/${audioDe({ video_id: v.video_id, duracion: v.duration })}`;
      await prueba.play();
      if (mio === turno && porPartes) ponImagen(v.video_id, 480);
    } catch (error) {
      if (mio !== turno || error.name === "AbortError") return;
      para();
      fallo = cual(v);
      pinta();
    }
  }

  async function busca(pregunta = "") {
    const mia = ++busqueda;
    para();
    videos = laDelDisco();   // esta ya, sin esperar a YouTube
    pinta();
    $("otras-estado").textContent = "Buscando en YouTube…";
    $("otras-estado").hidden = false;
    try {
      const { titulo, artista, duracion: dura } = suya();
      const r = await fetch("/api/live/alternativas", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ titulo, artista, duracion: dura ?? null, texto: pregunta }) });
      const d = await r.json();
      if (mia !== busqueda) return;
      if (!r.ok) throw new Error(d.detail || "No he podido buscar en YouTube");
      if (!texto.value) texto.value = d.consulta;
      const disco = videos.find(v => v.disco);
      videos = disco ? [disco, ...d.videos] : d.videos;
      // La de ahora va la primera, aunque no haya salido: con ella se compara.
      if (c.video_id) {
        const esta = videos.find(v => v.video_id === c.video_id) ||
          { video_id: c.video_id, title: c.video || c.titulo, uploader: "", duration: c.duracion };
        videos = [esta, ...videos.filter(v => v !== esta)];
      }
      $("otras-estado").textContent = "No he encontrado nada. Prueba con otras palabras.";
      $("otras-estado").hidden = d.videos.length > 0;
    } catch (error) {
      if (mia !== busqueda) return;
      $("otras-estado").textContent = error.message;
    }
    pinta();
  }

  lista.onclick = async e => {
    const usa = e.target.closest("[data-usa]"), oye = e.target.closest("[data-prueba]");
    if (oye) return escucha(videos[Number(oye.dataset.prueba)]);
    if (!usa) return;
    usa.disabled = true;
    const v = videos[Number(usa.dataset.usa)], misma = v.video_id === c.video_id;
    try {
      await cambia(c, misma ? { ...ficha(c), duda: false }
        : v.disco ? { ...ficha(c), video_id: "", video: "", portada: suCaratula(c), duracion: v.duration, duda: false }
        : conOtroVideo(c, v));
      dialogo.close();
      avisa(misma ? "Anotado: es la buena" : v.disco ? "Ahora suena la de tu disco" : "Cambiada");
    } catch (error) {
      usa.disabled = false;
      $("otras-estado").textContent = error.message;
      $("otras-estado").hidden = false;
    }
  };
  $("otras-busca").onsubmit = e => { e.preventDefault(); busca(texto.value.trim()); };
  $("otras-cierra").onclick = () => dialogo.close();
  dialogo.onclick = e => { if (e.target === dialogo) dialogo.close(); };
  dialogo.onclose = () => {
    busqueda++;
    para();
    if (callada) sigue();
    callada = false;
  };
  ["play", "pause", "ended"].forEach(a => prueba.addEventListener(a, () => { if (dialogo.open) pinta(); }));
  prueba.ontimeupdate = () => {
    barra.max = prueba.duration || 1;
    if (!barra.matches(":active")) barra.value = prueba.currentTime;
    barra.style.setProperty("--hecho", `${100 * prueba.currentTime / (prueba.duration || 1)}%`);
    $("otras-ahora").textContent = duracion(prueba.currentTime) || "0:00";
  };
  barra.onchange = () => { prueba.currentTime = Number(barra.value); };

  return cancion => {
    c = cancion;
    const { titulo, artista, duracion: dura } = suya();
    $("otras-mia").textContent = [artista, titulo, dura && duracion(dura)].filter(Boolean).join(" · ");
    texto.value = "";
    callada = false;
    dialogo.showModal();
    busca();
  };
}
