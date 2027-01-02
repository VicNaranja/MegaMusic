// Lo que usan igual las pantallas del Mac y la del movil.

const $ = id => document.getElementById(id);

const escapa = s => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const duracion = s => {
  if (!s && s !== 0) return "";
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), dos = n => String(Math.floor(n)).padStart(2, "0");
  return h ? `${h}:${dos(m)}:${dos(s % 60)}` : `${m}:${dos(s % 60)}`;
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
  escucha: "M12 3a9 9 0 0 0-9 9v7a2 2 0 0 0 2 2h4v-8H5v-1a7 7 0 0 1 14 0v1h-4v8h4a2 2 0 0 0 2-2v-7a9 9 0 0 0-9-9z",
  sigue: "M12 22a2 2 0 0 0 2-2h-4a2 2 0 0 0 2 2zM18 16v-5a6 6 0 0 0-4.5-5.8v-.7a1.5 1.5 0 0 0-3 0v.7A6 6 0 0 0 6 11v5l-2 2v1h16v-1z",
  video: "M21 3H3a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5v2h8v-2h5a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 14H3V5h18z",
  amplia: "M7 14H5v5h5v-2H7zM5 10h2V7h3V5H5zM17 17h-3v2h5v-5h-2zM14 5v2h3v3h2V5z",
  reduce: "M5 16h3v3h2v-5H5zM8 8H5v2h5V5H8zM14 19h2v-3h3v-2h-5zM16 8V5h-2v5h5V8z",
  gira: "M7.5 21.5C4.2 19.9 1.9 16.7 1.5 13H0c.5 6.2 5.7 11 12 11l.7 0-3.8-3.8zM16.5 2.5c3.3 1.6 5.6 4.8 6 8.5H24C23.5 4.8 18.3 0 12 0l-.7 0 3.8 3.8zM10.2 1.8a1.5 1.5 0 0 0-2.1 0L1.8 8.1a1.5 1.5 0 0 0 0 2.1l12 12a1.5 1.5 0 0 0 2.1 0l6.3-6.3a1.5 1.5 0 0 0 0-2.1zM14.8 21.2l-12-12 6.4-6.4 12 12z",
  carpeta: "M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8z",
  rejilla: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  filas: "M4 5h4v4H4zM10 6h10v2H10zM4 10h4v4H4zM10 11h10v2H10zM4 15h4v4H4zM10 16h10v2H10z",
  otra: "M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4z",
  seccion: "M16 17v-7h-2v7h-3l4 4 4-4zM9 3 5 7h3v7h2V7h3z",
  lupa: "M15.5 14h-.8l-.3-.3a6.5 6.5 0 1 0-.7.7l.3.3v.8l5 5 1.5-1.5zm-6 0a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z",
  pliega: "M10 6 8.6 7.4l4.6 4.6-4.6 4.6L10 18l6-6z",
  aleatorio: "M10.59 9.17 5.41 4 4 5.41l5.17 5.17zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04z",
  mix: "M2 12a6.5 6.5 0 1 1 13 0a6.5 6.5 0 1 1-13 0zm1.6 0a4.9 4.9 0 1 0 9.8 0a4.9 4.9 0 1 0-9.8 0zM9 12a6.5 6.5 0 1 1 13 0a6.5 6.5 0 1 1-13 0zm1.6 0a4.9 4.9 0 1 0 9.8 0a4.9 4.9 0 1 0-9.8 0zM12 6.5a6.5 6.5 0 0 1 0 11a6.5 6.5 0 0 1 0-11z",
  tele: "M21 3H3a2 2 0 0 0-2 2v3h2V5h18v14h-7v2h7a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zM1 18v3h3a3 3 0 0 0-3-3zM1 14v2a5 5 0 0 1 5 5h2a7 7 0 0 0-7-7zM1 10v2a9 9 0 0 1 9 9h2A11 11 0 0 0 1 10z",
  disco: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 14.5a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9zm0-5.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2z",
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
    duracion: v.duration, video_id: v.video_id, subido: v.subido, canal: v.canal || "",
    portada: v.video_id ? `https://i.ytimg.com/vi/${v.video_id}/mqdefault.jpg` : "",
    // Sin duracion es una emision en directo o un video caido.
    sinVideo: !v.duration,
  };

/* Un episodio llega del servidor casi como se usa aqui. */
const deEpisodio = e => ({ ...e, album: "", video_id: "", tags: null });
const programaDe = c => c?.audio ? Number(c.clave.slice(1).split("-")[0]) : null;
const cuantosEpisodios = n => `${n} ${n === 1 ? "episodio" : "episodios"}`;
/* Lo que se ensena al entrar en esas pestanas sin nada que buscar. */
const MIOS = {
  podcasts: { titulo: "Tus programas", clave: "podcasts", tipo: "podcasts", mios: true },
  canales: { titulo: "Tus canales", clave: "canales", tipo: "canales", mios: true },
};
const SIGUIENDO = { titulo: "Siguiendo", mios: true, siguiendo: true };   // todo junto
const misGrupos = (v, siguiendo) => siguiendo.filter(g => !v.tipo || g.tipo === v.tipo);
const cuantosSigo = siguiendo => {
  const n = siguiendo.filter(g => g.nuevos).length;
  return n ? `<span class="nuevos">${n} con novedades</span>` : "Podcasts y canales";
};
const deFuente = (tipo, d) => tipo === "podcasts" ? d.canciones.map(deEpisodio)
  : d.videos.map(v => ({ ...deYoutube(v), nuevo: v.nuevo }));
const SIN_GRUPOS = v => v.mios ? (v.tipo === "canales"
    ? "Busca un canal por su nombre y dale a Seguir: aquí verás cuándo sube vídeos nuevos."
    : "Busca un programa por su nombre y dale a Seguir: aquí verás cuándo saca episodios nuevos.")
  : v.tipo === "podcasts" ? "No hay ningún programa con ese nombre. Los que solo están en Spotify no salen."
  : v.tipo === "canales" ? "No hay ningún canal con ese nombre."
  : "No hay nada con ese nombre.";
const SIN_LARGOS = v => v.hasta ? "Entre sus últimos vídeos no hay ninguno de más de 20 minutos." : "No tiene vídeos de más de 20 minutos.";

/* Debajo del nombre de lo que se sigue. */
const nuevosDe = g => !g.ultimo ? "" : ` · <span class="${g.nuevos ? "nuevos" : ""}">${
  g.nuevos ? `${g.nuevos} ${g.nuevos === 1 ? "nuevo" : "nuevos"}, ${hace(g.ultimo)}` : `último ${hace(g.ultimo)}`}</span>`;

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
  video_id: !c.tags || c.original || conVideo ? c.video_id || "" : "", tags: c.tags || null,
  ...(c.original ? { original: c.original, video: c.video || "", duda: Boolean(c.duda) } : {}),
  ...(c.audio ? { audio: c.audio } : {}), ...(c.canal ? { canal: c.canal } : {}),
});

/* La misma cancion con el video `v`. Conserva su nombre, salvo que fuera el del
 * propio video, y recuerda siempre la primera: con esa se compara. */
function conOtroVideo(c, v) {
  const nuevo = deYoutube(v), propia = c.tags || c.original?.musica;
  return {
    ...ficha(propia ? c : nuevo), video_id: v.video_id, duracion: v.duration,
    portada: c.tags ? c.portada : nuevo.portada, video: v.title, duda: false,
    original: c.original || { titulo: c.titulo, artista: c.artista || "", duracion: c.duracion ?? null },
  };
}

/* Las listas, como llegan: las que se quedaron sin video se ven, pero no suenan,
 * salvo que vinieran de Musica: esas suenan del disco. */
const alRecibir = listas => {
  listas.forEach(l => l.canciones.forEach(c => {
    if (delDisco(c)) c.portada ||= suCaratula(c);
    else if (c.original && !c.video_id) c.sinVideo = true;
  }));
  return listas;
};
const deMusicaYa = listas => listas.flatMap(l => l.canciones).filter(c => c.original?.musica);

/* Las caratulas de catalogo y de podcasts vienen grandes; en una fila de 40 sobra. */
const portada = (url, lado) => (url || "").replace(/\/\d+x\d+(-|bb)/, `/${lado}x${lado}$1`);

const img = (url, lado) => url
  ? `<img src="${escapa(portada(url, lado))}" alt="" loading="lazy" onerror="this.remove()">` : "";

/* El boton que elige entre el disco y YouTube, en el reproductor. */
function pintaMiDisco(boton, c) {
  boton.hidden = !c || !conRespaldo(c);
  if (boton.hidden) return;
  boton.disabled = !c.video_id;
  boton.setAttribute("aria-pressed", delDisco(c));
  boton.title = !c.video_id ? "Esta solo está en tu disco"
    : deMiDisco ? "Volver a las de YouTube" : "Escuchar las de tu disco";
}

// -- seguir con relacionadas ---------------------------------------------------

// Cuantas se anaden cada vez. Pocas, para que el rumbo lo marque lo que va
// sonando y no la primera cancion de la tarde.
const TANDA = 10;

const llano = s => (s || "").normalize("NFD").toLowerCase().replace(/[(\[].*?[)\]]/g, "")
  .replace(/[^a-z0-9ñ]+/g, " ").trim();

function barajadas(canciones) {
  const sale = [...canciones];
  for (let i = sale.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [sale[i], sale[j]] = [sale[j], sale[i]];
  }
  return sale;
}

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

// -- carpetas de listas, y buscar dentro de una ----------------------------------------

const cuantasListas = n => `${n} ${n === 1 ? "lista" : "listas"}`;
const porNombre = new Intl.Collator("es", { sensitivity: "base", numeric: true }).compare;

/* Las listas van en dos secciones, Mis listas y Mis artistas. Las de dentro de una
 * carpeta estan en la de ella. */
const SECCION = artistas => artistas ? "Mis artistas" : "Mis listas";
const esDeArtistas = (mias, l) => Boolean((l.en ? mias.find(x => x.id === l.en) : l)?.artista);

/* Las que hay en esa carpeta (o sueltas en su seccion, sin ella), por su nombre o
 * como se han puesto. */
const listasDe = (mias, carpeta, abc, artistas = false) => {
  const suyas = mias.filter(l => (l.en || "") === carpeta && (carpeta || Boolean(l.artista) === artistas));
  return abc ? suyas.sort((a, b) => porNombre(a.nombre, b.nombre)) : suyas;
};

/* Todas las que admiten canciones, en el orden en que se ven, con su carpeta. */
const dondeGuardar = (mias, abc, artistas) => listasDe(mias, "", abc, artistas).flatMap(l => l.carpeta
  ? listasDe(mias, l.id, abc).map(h => ({ ...h, de: l.nombre })) : [l]);

/* Lo que se ve al abrir una lista o una carpeta. De una carpeta, sus listas, y
 * sus canciones para ponerlas todas o buscar entre ellas. */
function vistaDeMia(mias, id, abc) {
  const l = mias.find(x => x.id === id);
  if (!l) return null;
  if (!l.carpeta) return { titulo: l.nombre, lista: l.id, entera: true, canciones: l.canciones };
  const listas = listasDe(mias, id, abc), vistas = new Set();
  return { titulo: l.nombre, carpeta: l.id, entera: true, listas,
           canciones: listas.flatMap(x => x.canciones).filter(c => !vistas.has(c.clave) && vistas.add(c.clave)) };
}

/* La caratula de una lista, en grande: una, o cuatro si las hay distintas. La de una
 * carpeta sale de sus listas y lleva una marca. */
function caratula(mias, l, lado) {
  const todas = l.carpeta ? mias.filter(x => x.en === l.id).map(x => x.canciones.find(c => c.portada)) : l.canciones;
  const fotos = [...new Set(todas.map(c => c?.portada).filter(Boolean))];
  const mosaico = fotos.length >= 4;
  return `<span class="portada caratula ${mosaico ? "mosaico" : ""}">${
    fotos.slice(0, mosaico ? 4 : 1).map(f => img(f, mosaico ? lado / 2 : lado)).join("") || icono(l.carpeta ? "carpeta" : "musica")}${
    l.carpeta && fotos.length ? `<i class="es-carpeta">${icono("carpeta")}</i>` : ""}</span>`;
}

const sinTildes = s => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/* Da igual el orden de las palabras, y cada una puede estar en un sitio. */
const filtro = texto => {
  const palabras = sinTildes(texto).split(/\s+/).filter(Boolean);
  return (...donde) => {
    const todo = sinTildes(donde.join(" "));
    return palabras.every(p => todo.includes(p));
  };
};
/* Mis listas por su nombre o el de su carpeta: «camaron leyenda» da con la lista
 * Leyenda de la carpeta Camaron. Si casa la carpeta, sale ella y lo que lleva. */
function buscaMias(mias, texto, abc, artistas) {
  const pasa = filtro(texto);
  return listasDe(mias, "", abc, artistas).flatMap(l => !l.carpeta ? (pasa(l.nombre) ? [l] : [])
    : [...(pasa(l.nombre) ? [l] : []),
       ...listasDe(mias, l.id, abc).filter(h => pasa(h.nombre, l.nombre)).map(h => ({ ...h, de: l.nombre }))]);
}
// -- la misma cancion, aunque venga de otro sitio ----------------------------------------

// Lo que ponen los titulos de YouTube y no dice que cancion es.
const RELLENO = new Set(("official oficial video videoclip clip music hd hq 4k uhd lyrics lyric letra audio visualizer " +
  "remaster remastered remasterizado version original radio edit extended mix mv ft feat featuring con with " +
  "y and e the el la los las de del a").split(" "));
// Esto si: un directo o un remix no es la misma.
const OTRA_VERSION = [/\b(remix|rmx|bootleg|mashup)/, /\b(live|directo|en vivo)\b/, /\bacusti/, /\bacoustic/,
  /\b(karaoke|instrumental)\b/, /\bcover\b/];

function rasgos(c) {
  const plano = s => sinTildes(s).replace(/['’`´]/g, "").replace(/[^\p{L}\p{N}()[\]]+/gu, " ");
  const utiles = s => {
    const todas = s.replace(/[()[\]]/g, " ").split(" ").filter(Boolean);
    const buenas = todas.filter(p => !RELLENO.has(p) && !/^(19|20)\d\d$/.test(p));
    return buenas.length ? buenas : todas;
  };
  const titulo = plano(c.titulo), sinParentesis = titulo.replace(/[([].*?[)\]]/g, " ");
  const artista = utiles(plano(c.artista));
  const nombre = utiles(sinParentesis.trim() ? sinParentesis : titulo);
  const propio = nombre.filter(p => !artista.includes(p));
  return {
    nombre: propio.length ? propio : nombre, artista, junto: (propio.length ? propio : nombre).join(""),
    todo: new Set([...utiles(titulo), ...artista]), video_id: c.video_id,
    version: OTRA_VERSION.map(v => v.test(titulo)).join(),
  };
}

function sonIguales(a, b) {
  if (a.video_id && a.video_id === b.video_id) return true;
  if (!a.junto || !b.junto || a.version !== b.version) return false;
  const suena = (x, y) => x.nombre.every(p => y.todo.has(p));
  // Con el artista y el titulo enteros dentro del otro, lo que sobre es adorno. Salvo que
  // el titulo sea una palabra, que puede salir en el de otra: «Dile», «Dile que te conocí».
  const cabe = (x, y) => x.artista.length && x.junto.length > 3 && suena(x, y) && x.artista.every(p => y.todo.has(p)) &&
    (x.nombre.length > 1 || !x.artista.includes(x.junto) && y.nombre.filter(p => p !== x.junto && !x.artista.includes(p)).length < 2);
  if (cabe(a, b) || cabe(b, a)) return true;
  if (a.junto !== b.junto && !(suena(a, b) && suena(b, a))) return false;
  if (!a.artista.length || !b.artista.length) return true;   // no se sabe de quien es: que decida el usuario
  const de = (x, y) => x.artista.some(p => y.todo.has(p)) || [...y.todo].join("").includes(x.artista.join(""));
  return de(a, b) || de(b, a);
}

/* De las que se van a meter en una lista, las que ya estan en otra version: cada una
 * con la que hay. Las que estan tal cual no cuentan: esas no entran dos veces. */
function repetidasEn(lista, canciones) {
  const claves = new Set(lista.canciones.map(c => c.clave));
  const hay = lista.canciones.map(c => [c, rasgos(c)]);
  return canciones.filter(c => !claves.has(c.clave)).flatMap(c => {
    const suyos = rasgos(c), otra = hay.find(([, r]) => sonIguales(suyos, r));
    return otra ? [{ c, otra: otra[0] }] : [];
  });
}

const pasaCancion = (texto, c) => filtro(texto)(c.titulo, c.artista, c.album);

// -- repintar solo lo que cambia ----------------------------------------------------

/* Como `caja.innerHTML = html`, pero dejando en su sitio lo que ya estaba igual: si se
 * rehacen todas las filas, las caratulas se cargan otra vez y se ve un parpadeo. */
function repinta(caja, html) {
  const nueva = document.createElement("template");   // aqui dentro no se carga nada
  nueva.innerHTML = html;
  igualaHijos(caja, nueva.content);
}

const claveDeFila = n => n.dataset && (n.dataset.clave || n.dataset.fila || n.dataset.deCarpeta);

function iguala(vivo, nuevo) {
  if (vivo.isEqualNode(nuevo)) return;
  for (const { name } of [...vivo.attributes]) if (!nuevo.hasAttribute(name)) vivo.removeAttribute(name);
  for (const { name, value } of nuevo.attributes) if (vivo.getAttribute(name) !== value) vivo.setAttribute(name, value);
  igualaHijos(vivo, nuevo);
}

function igualaHijos(vivo, nuevo) {
  const vienen = new Set([...nuevo.children].map(claveDeFila)), filas = new Map();
  for (const f of [...vivo.children]) {
    const clave = claveDeFila(f);
    if (!clave) continue;
    if (!vienen.has(clave) || filas.has(clave)) f.remove();
    else filas.set(clave, f);
  }
  let sitio = vivo.firstChild;
  const quita = () => { const n = sitio; sitio = n.nextSibling; n.remove(); };
  for (const n of [...nuevo.childNodes]) {
    const clave = claveDeFila(n);
    while (clave && sitio && !claveDeFila(sitio)) quita();   // asi las filas que siguen no se mueven
    const v = clave ? filas.get(clave) : sitio && !claveDeFila(sitio) ? sitio : null;
    filas.delete(clave);
    if (!v || v.nodeName !== n.nodeName) { vivo.insertBefore(n, sitio); continue; }
    if (v === sitio) sitio = v.nextSibling;
    else vivo.insertBefore(v, sitio);
    if (v.nodeType === Node.ELEMENT_NODE) iguala(v, n);
    else if (v.data !== n.data) v.data = n.data;
  }
  while (sitio) quita();
}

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

// -- los podcasts, y los videos largos, que se oyen igual ---------------------------

const LARGO = 20 * 60;
const esLargo = c => Boolean(c) && (Boolean(c.audio) || (!c.tags && (c.segundos || c.duracion || 0) > LARGO));

/* De donde sale el audio de un video. Lo que pasa de diez minutos va por partes:
 * entero, WebKit se lo lee todo antes de empezar a sonar. */
const POR_PARTES = 10 * 60;
const porPartes = document.createElement("audio").canPlayType("application/vnd.apple.mpegurl") !== "";
/* Las que vinieron de Musica tienen detras el fichero del usuario. Suena si no hay
 * video, si YouTube ha fallado o si el usuario prefiere la suya (`local`). */
let deMiDisco = false;     // el interruptor: la suya siempre que este
const conRespaldo = c => !c.audio && Boolean(c.original?.musica);
const delDisco = c => conRespaldo(c) && Boolean(c.local || !c.video_id);
const suCaratula = c => `api/live/caratula/${encodeURIComponent(c.clave)}`;   // la que tenia en Musica
const caratulaDe = c => c && (delDisco(c) ? suCaratula(c) : c.portada);
/* Vuelve a elegir de donde sale, al cambiar el interruptor. Si luego resulta que
 * el archivo no esta, lo dice el servidor. */
function eligeVersion(c) {
  if (conRespaldo(c)) Object.assign(c, { local: deMiDisco, lista: null, segundos: undefined, entero: false });
  return c;
}
/* Por donde seguir en la otra version, que puede ser mas corta. */
const seguirEn = (c, t) => t < ((deMiDisco && c.original.duracion || c.duracion) || Infinity) - 5 ? t : 0;
const queSuene = c => ({ video_id: c.video_id, artist: c.artista, title: c.titulo, duration: c.duracion,
  ...(conRespaldo(c) ? { clave: c.clave, local: deMiDisco } : {}) });
/* Lo que ha contestado el servidor a `queSuene`, si no se ha tocado el interruptor. */
function apuntaVideo(c, d, pedida) {
  if (conRespaldo(c) && pedida !== deMiDisco) return;
  c.video_id = d.video_id;
  c.local = Boolean(d.local);
  c.segundos = d.duration || c.local && c.original.duracion || c.duracion;
}
const vaPorPartes = c => porPartes && !c.audio && !delDisco(c) && Boolean(c.video_id) && !c.entero
  && (c.segundos || c.duracion || 0) > POR_PARTES;
const audioDe = c => delDisco(c) ? `api/live/archivo/${encodeURIComponent(c.clave)}` : vaPorPartes(c)
  ? `api/live/indice/${c.video_id}.m3u8` : `api/live/audio/${c.video_id}`;

/* El video de lo que suena, mudo y siguiendo al audio: abrirlo, cerrarlo o que
 * falle no toca el sonido. Va en `caja`, que dice como esta con las clases
 * `cargando` y `sin-imagen`. */
function sigueImagen(audio, caja) {
  const MARGEN = .04;      // de aqui para abajo no se nota
  const LEJOS = 1;         // a partir de aqui no compensa acelerar: se salta
  const PACIENCIA = 4000;  // parado mas de esto es que se ha atascado
  let puesto = "", videos = [], reloj = 0, paciencia = PACIENCIA;

  const tira = v => { v.onerror = null; v.pause(); v.removeAttribute("src"); v.load(); v.remove(); };

  function crea(direccion) {
    const v = document.createElement("video");
    v.muted = v.playsInline = true;
    v.preload = "auto";
    v.saltoHasta = 0;
    v.vivo = performance.now();
    v.onplaying = () => { v.anduvo = true; };   // los saltos de antes de andar, el iPhone los pierde
    v.onerror = () => {
      videos = videos.filter(otro => otro !== v);
      tira(v);
      if (videos.length) return;       // falla la de mas calidad: sigue la que habia
      // Un corte a mitad se intenta una vez; si no llego a verse, no hay imagen.
      if (v.vista && !v.repetido) { crea(direccion).repetido = true; caja.classList.add("cargando"); return; }
      caja.classList.remove("cargando");
      caja.classList.add("sin-imagen");
    };
    v.direccion = direccion;
    v.src = audio.currentTime > .5 ? `${direccion}#t=${(audio.currentTime + .3).toFixed(1)}` : direccion;
    caja.prepend(v);
    videos.push(v);
    return v;
  }

  function salta(v, adelanto) {
    v.saltoHasta = performance.now() + 1500;
    v.currentTime = Math.min(audio.currentTime + adelanto * audio.playbackRate, v.duration - .1);
  }

  function ajusta(v) {
    /* Sin un toque de por medio, el iPhone no baja nada hasta que se le da a andar:
     * hay que darle aunque este buscando su sitio, y tambien en pausa, hasta que se ve. */
    const anda = !v.vista || !audio.paused && audio.currentTime < (v.duration || Infinity) - .2;
    if (anda && v.paused) v.play().then(() => caja.classList.remove("toca"),
      // Con el ahorro de bateria, solo anda si se toca.
      error => { if (error.name === "NotAllowedError") caja.classList.add("toca"); });
    if (!v.duration || v.seeking || !v.anduvo) return;
    const va = v.currentTime - Math.min(audio.currentTime, v.duration - .1);
    if (audio.paused) {
      if (v.vista && !v.paused) v.pause();
      if (Math.abs(va) > .15 && performance.now() > v.saltoHasta) salta(v, 0);
    } else if (audio.currentTime < v.duration - .2) {
      if (v.readyState < 3 || audio.seeking) return;
      if (Math.abs(va) > LEJOS) { if (performance.now() > v.saltoHasta) salta(v, .3); return; }
      v.playbackRate = audio.playbackRate * (Math.abs(va) < MARGEN ? 1 : 1 - Math.max(-.25, Math.min(.25, va)));
    }
    // La nueva no se ensena hasta que va a la par, y entonces se quita la de antes.
    if (v.readyState >= 2 && Math.abs(va) < .5 && !v.vista && v === videos.at(-1)) {
      v.vista = true;
      v.classList.add("a-la-vista");
      caja.classList.remove("cargando");
      videos.slice(0, -1).forEach(tira);
      videos = [v];
    }
  }

  /* Un video puede quedarse parado sin dar error, por ejemplo si se cae la wifi un
   * momento. Se carga otro, cada vez con mas calma. */
  function vigila() {
    const v = videos.at(-1), ahora = performance.now();
    if (!v) return;
    const espera = v.vista && audio.paused || audio.seeking || audio.readyState < 3 || caja.classList.contains("toca") ||
                   audio.currentTime >= (v.duration || Infinity) - .5;
    if (espera || v.currentTime !== v.iba && !v.seeking) v.vivo = ahora;
    v.iba = v.currentTime;
    if (ahora - v.vivo < paciencia) return;
    paciencia *= 2;
    if (!v.vista) { videos.pop(); tira(v); }   // la que se veia aguanta hasta que llegue la nueva
    crea(v.direccion);
  }

  const ajustaTodos = () => { videos.slice().forEach(ajusta); vigila(); };
  ["play", "pause", "seeked", "ratechange"].forEach(e => audio.addEventListener(e, ajustaTodos));

  /* `base` es de que video; la misma con otra calidad cambia sin fundir a negro. */
  const pon = (base, calidad) => {
    const quiero = base && `${base}/${calidad}`;
    if (quiero === puesto) return;
    const mismo = base && puesto.startsWith(`${base}/`);
    puesto = quiero;
    paciencia = PACIENCIA;
    // Con dos cambios de calidad seguidos solo interesa la que se ve y la ultima.
    const sobran = mismo ? videos.filter(v => !v.vista) : videos;
    sobran.forEach(tira);
    videos = videos.filter(v => !sobran.includes(v));
    clearInterval(reloj);
    caja.classList.remove("sin-imagen", "toca");
    caja.classList.toggle("cargando", Boolean(base) && !videos.length);
    if (!base) return;
    crea(`api/live/imagen/${calidad}/${base}.m3u8`);
    reloj = setInterval(ajustaTodos, 250);
  };
  return Object.assign(pon, { ajusta: ajustaTodos });
}

const cuantosQuedan = n => n ? `${n} ${n === 1 ? "pendiente" : "pendientes"}` : "Podcasts y vídeos largos";
const NADA_QUE_ESCUCHAR = "Guarda aquí podcasts y vídeos largos para oírlos luego: la opción sale al guardar cualquiera de ellos.";

const leQueda = p => {
  if (!p?.t || !p.duracion) return "";
  const min = Math.max(1, Math.round((p.duracion - p.t) / 60)), h = Math.floor(min / 60), m = min % 60;
  return `${min === 1 || min === 60 ? "queda" : "quedan"} ${h ? `${h} h` : ""}${h && m ? " " : ""}${m ? `${m} min` : ""}`;
};

/* Lo que se ve en la fila de un video a medias. Se pinta aparte porque cambia
 * mientras suena, y repintar la fila entera se tragaria clics. */
const quedaDe = c => esLargo(c) ? `<span class="queda" data-queda="${escapa(c.clave)}"></span>` : "";
const rayaDe = c => esLargo(c) ? `<i class="raya" data-raya="${escapa(c.clave)}" hidden><b></b></i>` : "";
function pintaPuntos(de) {
  document.querySelectorAll("[data-queda]").forEach(e => {
    const queda = leQueda(de({ clave: e.dataset.queda }));
    e.textContent = queda && ` · ${queda}`;
  });
  document.querySelectorAll("[data-raya]").forEach(e => {
    const p = de({ clave: e.dataset.raya });
    e.hidden = !p?.t;
    if (p?.t) e.firstChild.style.width = `${Math.min(100, p.t / p.duracion * 100)}%`;
  });
}

const VELOCIDADES = [1, 1.25, 1.5];
const otraVelocidad = v => VELOCIDADES[(VELOCIDADES.indexOf(v) + 1) % VELOCIDADES.length];
const textoVelocidad = v => `${String(v).replace(".", ",")}×`;
/* Las canciones, siempre a la suya. La de fabrica tambien se cambia porque el
 * reproductor vuelve a ella cada vez que carga algo. */
const ponVelocidad = (audio, c, v) => {
  audio.defaultPlaybackRate = audio.playbackRate = esLargo(c) ? v : 1;
};

const mandosDeSistema = acciones => {
  if (!("mediaSession" in navigator)) return;
  for (const [accion, hace] of Object.entries(acciones)) {
    try { navigator.mediaSession.setActionHandler(accion, hace); } catch { /* no la conoce */ }
  }
};

/* Recuerda por donde va cada podcast o video largo, este o no guardado en «Para
 * escuchar»: ahi solo entra lo que se guarda a mano. La verdad esta en el Mac, y la ve
 * tambien el otro aparato; aqui hay una copia para no tener que esperarla.
 *
 * `manda(accion, datos)` habla con el Mac, `vale()` dice si la posicion del audio
 * es de fiar y `alCambiar(otras)` avisa; `otras` es si en «Para escuchar» ha
 * entrado, salido o cambiado de sitio algo, y no solo el segundo por el que va. */
function sigueElPunto({ audio, manda, vale, alCambiar }) {
  const CADA = 15000;
  let lista = [];
  let enCurso = null;              // el largo que esta puesto
  let reloj = 0, mio = 0;          // cuando se apunto aqui por ultima vez
  const sinMandar = new Map();     // lo que el Mac aun no sabe

  const de = c => lista.find(p => p.clave === c?.clave);
  const guardados = () => lista.filter(p => p.guardado);
  const claves = () => guardados().map(p => p.clave).join();

  function pon(nueva) {
    if (JSON.stringify(nueva) === JSON.stringify(lista)) return;
    const antes = claves();
    lista = nueva;
    alCambiar(claves() !== antes);
  }

  function recibe(nueva) {
    const faltan = [...sinMandar.values()].filter(p =>
      !nueva.some(n => n.clave === p.clave && n.cuando >= p.cuando))
      .map(p => ({ ...p, guardado: nueva.find(n => n.clave === p.clave)?.guardado ?? p.guardado }));
    pon([...faltan.filter(p => !p.fin), ...nueva.filter(n => !faltan.some(p => p.clave === n.clave))]);
  }

  async function lleva(p) {
    try {
      const d = await manda("punto", { cancion: ficha(p), t: p.t, cuando: p.cuando });
      if (sinMandar.get(p.clave) === p) sinMandar.delete(p.clave);
      recibe(d.escuchar);
    } catch { /* se queda en sinMandar: `reintenta` lo lleva luego */ }
  }

  function apunta() {
    if (!enCurso || !vale()) return;
    const t = Math.round(audio.currentTime), antes = de(enCurso);
    if (antes ? antes.t === t : t < 30) return;   // abrir y cerrar no es dejar a medias
    reloj = Date.now();
    mio = reloj / 1000;
    const total = enCurso.segundos || enCurso.duracion;
    const p = { ...ficha(enCurso), duracion: total, t, cuando: mio,
                guardado: Boolean(antes?.guardado), fin: t >= total - 60 };
    sinMandar.set(p.clave, p);
    recibe(lista);
    lleva(p);
  }

  // Lo que dice el programa es aproximado, y a veces lleva anuncios de mas o de menos.
  audio.addEventListener("durationchange", () => {
    if (enCurso?.audio && audio.duration > 0 && isFinite(audio.duration)) enCurso.segundos = audio.duration;
  });
  audio.addEventListener("timeupdate", () => { if (Date.now() - reloj > CADA) apunta(); });
  audio.addEventListener("pause", apunta);
  audio.addEventListener("seeked", apunta);

  return {
    de, recibe, apunta,
    todos: guardados,
    guardado: c => Boolean(de(c)?.guardado),
    reintenta: () => [...sinMandar.values()].forEach(lleva),
    /* Se pone otra cosa: apunta la de antes y dice por donde empezar esta. */
    empieza(c) {
      apunta();
      enCurso = esLargo(c) ? c : null;
      reloj = Date.now();
      mio = reloj / 1000;
      return enCurso ? de(c)?.t || 0 : 0;
    },
    deja() { apunta(); enCurso = null; },
    /* Estando en pausa aqui, se ha seguido en el otro aparato: a donde saltar. */
    salto() {
      const p = enCurso && de(enCurso);
      return p && p.cuando > mio && Math.abs(p.t - audio.currentTime) > 3 ? p.t : null;
    },
    async guarda(c) { recibe((await manda("guardar", ficha(c))).escuchar); },
    async quita(c) {
      recibe((await manda("quitar", { claves: [c.clave] })).escuchar);
    },
  };
}
