// Lo que usan igual las pantallas del Mac y la del movil.

const $ = id => document.getElementById(id);

const escapa = s => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const duracion = s => {
  if (!s && s !== 0) return "";
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, "0")}`;
};

/* Hace cuanto se subio un video. YouTube lo da redondeado, asi que aqui tambien. */
const hace = segundos => {
  if (!segundos) return "";
  const dias = Math.floor((Date.now() / 1000 - segundos) / 86400);
  const di = (n, uno, varios) => `hace ${n} ${n === 1 ? uno : varios}`;
  return dias < 1 ? "hoy" : dias < 2 ? "ayer" : dias < 14 ? di(dias, "día", "días")
    : dias < 60 ? di(Math.round(dias / 7), "semana", "semanas")
    : dias < 365 ? di(Math.round(dias / 30.4), "mes", "meses")
    : di(Math.floor(dias / 365), "año", "años");
};

const cuantas = n => `${n} ${n === 1 ? "canción" : "canciones"}`;

const PARECE_URL = /^(https?:\/\/|www\.)|^spotify:/i;

const ICONOS = {
  suena: "M8 5v14l11-7z",
  pausa: "M6 5h4v14H6zM14 5h4v14h-4z",
  volumen: "M3 9v6h4l5 5V4L7 9zM16.5 12A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4z",
  mudo: "M3 9v6h4l5 5V4L7 9zM21 9.4 19.6 8 17 10.6 14.4 8 13 9.4l2.6 2.6L13 14.6l1.4 1.4 2.6-2.6 2.6 2.6 1.4-1.4-2.6-2.6z",
  guarda: "M14 10H3v2h11zM14 6H3v2h11zM18 14v-4h-2v4h-4v2h4v4h2v-4h4v-2zM3 16h7v-2H3z",
  musica: "M12 3v10.55A4 4 0 1 0 14 17V7h4V3z",
};
const icono = nombre => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONOS[nombre]}"/></svg>`;

// -- las canciones -----------------------------------------------------------

const deCatalogo = c => ({
  clave: "d" + c.deezer_id, titulo: c.title, artista: c.artist, album: c.album,
  duracion: c.duration, portada: c.thumbnail, video_id: "", tags: c,
});

const deYoutube = v => v.tags ? { ...deCatalogo(v.tags), video_id: v.video_id, sinVideo: !v.available }
  : {
    clave: "y" + v.video_id, titulo: v.title,
    artista: (v.uploader || "").replace(/( - Topic|VEVO)$/, ""), album: "",
    duracion: v.duration, video_id: v.video_id, subido: v.subido,
    portada: v.video_id ? `https://i.ytimg.com/vi/${v.video_id}/mqdefault.jpg` : "",
    // Sin duracion es una emision en directo o un video caido.
    sinVideo: !v.duration,
  };

/* Una radio, venga de donde venga, como una vista que se puede poner entera. */
const deRadio = (tipo, texto, d) => ({
  titulo: `Radio de ${d.artista || `«${texto}»`}`, entera: true,
  canciones: tipo === "radio-youtube" ? d.videos.map(deYoutube) : d.canciones.map(deCatalogo),
});

/* Lo que se guarda de una cancion. El video de las de catalogo no se guarda:
 * si un dia lo borran de YouTube, se busca otro y ya esta. */
const ficha = (c, conVideo = false) => ({
  clave: c.clave, titulo: c.titulo, artista: c.artista || "", album: c.album || "",
  duracion: c.duracion ?? null, portada: c.portada || null,
  video_id: !c.tags || conVideo ? c.video_id || "" : "", tags: c.tags || null,
});

/* Las caratulas de catalogo vienen a 1000 px; en una fila de 40 sobran. */
const portada = (url, lado) => (url || "").replace(/\/\d+x\d+-/, `/${lado}x${lado}-`);

const img = (url, lado) => url
  ? `<img src="${escapa(portada(url, lado))}" alt="" loading="lazy" onerror="this.remove()">` : "";

// -- seguir con relacionadas ---------------------------------------------------

// Cuantas se anaden cada vez. Pocas, para que el rumbo lo marque lo que va
// sonando y no la primera cancion de la tarde.
const TANDA = 10;

const llano = s => (s || "").normalize("NFD").toLowerCase().replace(/[(\[].*?[)\]]/g, "")
  .replace(/[^a-z0-9ñ]+/g, " ").trim();

/* Las que no estan ya en la cola. La misma cancion vuelve en otros videos: la
 * letra, el directo de la tele... */
function sinRepetir(todas, cola) {
  const nuevas = [];
  const esta = x => {
    const t = llano(x.titulo);
    return cola.some(c => c.video_id === x.video_id || llano(c.titulo) === t ||
      (c.tags && t.includes(llano(c.titulo)) && t.includes(llano(c.artista))));
  };
  for (const x of todas) {
    if (nuevas.length === TANDA) break;
    if (!esta(x) && !nuevas.some(n => llano(n.titulo) === llano(x.titulo))) nuevas.push(x);
  }
  return nuevas;
}

const TEMAS = { titulo: "Géneros y ambientes", temas: [
  ["Géneros", ["Pop", "Pop español", "Rock", "Rock español", "Reggaeton", "Flamenco", "Rumba",
               "Salsa", "Bachata", "Rap", "Indie", "Electrónica", "House", "Disco", "Soul", "Funk",
               "Jazz", "Blues", "Country", "Reggae", "Heavy metal", "Clásica", "Boleros", "Copla"]],
  ["Épocas", ["Años 60", "Años 70", "Años 80", "Años 90", "Años 2000", "Movida madrileña"]],
  ["Ambientes", ["Fiesta", "Verano", "Para correr", "Para conducir", "Para cocinar", "Romántica",
                 "Relajante", "Para concentrarse", "Canciones tristes", "Boda", "Navidad", "Infantil"]],
] };

// -- arrastrar filas para ordenarlas ---------------------------------------------

/* Con eventos de puntero y no con el arrastre de HTML5: asi funciona igual en el
 * navegador, en la ventana nativa y con el dedo. */
const arrastrable = (caja, filas, { alCoger, alSoltar }) => caja.addEventListener("pointerdown", e => {
  const asa = e.target.closest("[data-asa]");
  if (!asa || e.button !== 0) return;
  e.preventDefault();
  const enMano = asa.closest(filas);
  alCoger();
  enMano.classList.add("en-mano");

  const mueve = ev => {
    const borde = caja.getBoundingClientRect();
    if (ev.clientY < borde.top + 30) caja.scrollTop -= 12;
    if (ev.clientY > borde.bottom - 30) caja.scrollTop += 12;
    const otras = [...caja.querySelectorAll(`${filas}:not(.en-mano)`)];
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
    enMano.classList.remove("en-mano");
    alSoltar();
  };
  addEventListener("pointermove", mueve);
  addEventListener("pointerup", suelta);
  addEventListener("pointercancel", suelta);
});
