"""Streaming para el modo Live: suena sin descargar nada a disco.

El navegador no habla con YouTube directamente, sino con este servidor, que le
va pasando los trozos que pide. Asi, si la URL del audio caduca a mitad de una
cancion, se pide otra sin que el reproductor se entere.
"""

from __future__ import annotations

import math
import re
import struct
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Iterator

from yt_dlp import YoutubeDL

from . import buscador

ID_VALIDO = re.compile(r"[A-Za-z0-9_-]{11}")

# YouTube frena las peticiones grandes; a trozos de este tamano va a tope.
TROZO = 1024 * 1024
TIEMPO = 20
# Las URL duran unas seis horas. Se renuevan un poco antes de que caduquen.
MARGEN = 300
VIDA_SIN_FECHA = 3600

OPCIONES = {
    # m4a primero: es lo que WebKit, que es quien pinta la ventana, reproduce
    # sin pegas. Solo https: las listas HLS no se pueden servir a trozos.
    "format": ("bestaudio[ext=m4a][protocol=https]/best[ext=mp4][protocol=https]"
               "/bestaudio[protocol=https]"),
    "noplaylist": True,
    "skip_download": True,
    "quiet": True,
    "no_warnings": True,
}


# La imagen, aparte y muda: la primera para verla en pequeno, la segunda para
# llenar la app y la tercera, para la tele. H.264 porque es lo que WebKit entiende en todos los aparatos.
ALTURAS = (480, 720, 1080)


class NoSuena(RuntimeError):
    """Ese video no se puede reproducir, con un motivo que se puede ensenar."""


@dataclass
class Fuente:
    url: str
    cabeceras: dict
    tipo: str
    duracion: float | None
    caduca: float
    # (posicion, bytes) de las duraciones de la cabecera que hay que borrar.
    sobran: list[tuple[int, int]] | None = field(default=None)
    # Solo la imagen: su altura de verdad y como va comprimida.
    alto: int = 0
    codec: str = ""


class _PorClave:
    """Un cerrojo por clave, para no hacer dos veces a la vez el mismo trabajo.

    Pasa siempre: se adelanta la siguiente cancion y el usuario la pulsa justo
    entonces. La segunda peticion espera a la primera y usa su resultado.
    """

    def __init__(self) -> None:
        self._guardia = threading.Lock()
        self._cerrojos: dict = {}

    def __call__(self, clave) -> threading.Lock:
        with self._guardia:
            return self._cerrojos.setdefault(clave, threading.Lock())


# De cada video, lo que se le saco a YouTube: 0 es el audio y el resto, la imagen
# de esa altura. Va junto porque sale todo de la misma consulta.
_fuentes: dict[str, dict[int, Fuente]] = {}
_cerrojo_fuente = _PorClave()
_hallados: dict[tuple, dict] = {}
_cerrojo_hallado = _PorClave()


def _caducidad(url: str) -> float:
    consulta = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    try:
        return float(consulta["expire"][0]) - MARGEN
    except (KeyError, ValueError, IndexError):
        return time.time() + VIDA_SIN_FECHA


def _imagenes(info: dict) -> dict[int, Fuente]:
    """La mejor imagen que no pase de cada altura."""
    sirven = [f for f in info.get("formats") or []
              if (f.get("vcodec") or "").startswith("avc1") and f.get("acodec") == "none"
              and f.get("protocol") == "https" and f.get("url") and f.get("height")]
    imagenes = {}
    for altura in ALTURAS:
        caben = [f for f in sirven if f["height"] <= altura]
        if caben:
            f = max(caben, key=lambda f: (f["height"], f.get("tbr") or 0))
            imagenes[altura] = Fuente(
                url=f["url"], cabeceras=dict(f.get("http_headers") or {}), tipo="video/mp4",
                duracion=info.get("duration"), caduca=_caducidad(f["url"]),
                alto=f["height"], codec=f["vcodec"])
    return imagenes


def fuente(video_id: str, descarta: str = "", altura: int = 0) -> Fuente:
    """De donde sale el audio de ese video, o su imagen si se pide una altura.

    Recuerda la respuesta mientras valga.

    `descarta` es una URL que acaba de fallar: si es la que hay guardada, se
    pide otra; si ya la ha renovado otra peticion, se aprovecha la nueva.
    """
    if not ID_VALIDO.fullmatch(video_id or ""):
        raise NoSuena("Ese vídeo no existe")
    with _cerrojo_fuente(video_id):
        guardadas = _fuentes.get(video_id) or {}
        guardada = guardadas.get(altura)
        if guardada and guardada.url != descarta and guardada.caduca > time.time():
            return guardada
        if altura and not guardada and guardadas and guardadas[0].caduca > time.time():
            raise NoSuena("Ese vídeo no trae imagen")
        try:
            with YoutubeDL(OPCIONES) as ydl:
                info = ydl.extract_info(
                    f"https://www.youtube.com/watch?v={video_id}", download=False)
        except Exception as error:
            raise NoSuena(f"YouTube no deja reproducirlo: {_motivo(error)}") from error
        if info.get("is_live") or not info.get("url"):
            raise NoSuena("Es una emisión en directo, no una canción")
        nueva = Fuente(
            url=info["url"],
            cabeceras=dict(info.get("http_headers") or {}),
            tipo="audio/mp4" if info.get("ext") in ("m4a", "mp4") else "audio/webm",
            duracion=info.get("duration"),
            caduca=_caducidad(info["url"]),
        )
        nuevas = _fuentes[video_id] = {0: nueva, **_imagenes(info)}
        if altura not in nuevas:
            raise NoSuena("Ese vídeo no trae imagen")
        return nuevas[altura]


def _motivo(error: Exception) -> str:
    """El mensaje de yt-dlp sin colores, prefijos ni instrucciones de consola."""
    texto = re.sub(r"\x1b\[[0-9;]*m", "", str(error))
    texto = re.sub(r"^ERROR:\s*(\[[^\]]+\]\s*)?([A-Za-z0-9_-]{11}:\s*)?", "", texto)
    return texto.split("\n")[0].split(". Use --")[0].strip()[:200]


def encuentra(artista: str, titulo: str, segundos: float | None) -> dict | None:
    """El video de una cancion de catalogo, buscandolo una sola vez."""
    clave = (artista, titulo, segundos)
    with _cerrojo_hallado(clave):
        if clave not in _hallados:
            hallado = buscador.busca(artista, titulo, segundos)
            if not hallado:
                return None  # no se recuerda: puede haber sido un mal momento
            _hallados[clave] = hallado
        return _hallados[clave]


# El mix trae tambien recopilatorios de una hora, que no son una cancion.
LARGO_MAXIMO = 12 * 60
CUANTAS_RELACIONADAS = 40


def relacionadas(video_id: str) -> list[dict]:
    """Lo que YouTube pondria despues de ese video: su mix automatico.

    Va sin sesion, asi que es el mix generico y no el de la cuenta del usuario.
    """
    if not ID_VALIDO.fullmatch(video_id or ""):
        raise NoSuena("Ese vídeo no existe")
    return _mix(video_id, f"RD{video_id}")


def _mix(video_id: str, lista: str) -> list[dict]:
    """Las canciones de una lista automatica de YouTube, sin la de partida."""
    opciones = {**buscador.VER_OPTS, "playlistend": CUANTAS_RELACIONADAS}
    with YoutubeDL(opciones) as ydl:
        mix = ydl.extract_info(
            f"https://www.youtube.com/watch?v={video_id}&list={lista}", download=False)
    return [buscador.normaliza(e) for e in mix.get("entries") or []
            if e and e.get("id") and e["id"] != video_id
            and 0 < (e.get("duration") or 0) <= LARGO_MAXIMO]


def radio(consulta: str) -> list[dict]:
    """La radio de YouTube Music a partir de lo que se escriba.

    Arranca en el primer video que parezca una cancion, que va el primero.
    """
    primera = next((v for v in buscador.busca_libre(consulta, 10)
                    if v["video_id"] and 0 < (v["duration"] or 0) <= LARGO_MAXIMO), None)
    if not primera:
        return []
    return [primera, *_mix(primera["video_id"], f"RDAMVM{primera['video_id']}")]


def _duraciones(cabecera: bytes) -> list[tuple[int, int]]:
    """Donde declara el m4a su duracion total.

    YouTube manda el audio en fragmentos, y cada uno dice cuanto dura; ademas
    la cabecera lleva el total. WebKit suma las dos cosas y cree que la cancion
    dura el doble. En un m4a fragmentado ese total debe ser cero, asi que se
    pone a cero al vuelo: los bytes no cambian de sitio y los saltos siguen
    cuadrando.
    """
    encontradas: list[tuple[int, int]] = []

    def recorre(i: int, fin: int) -> None:
        while i + 8 <= fin:
            largo, nombre = struct.unpack(">I4s", cabecera[i:i + 8])
            if largo < 8 or i + largo > fin:
                return  # cortada o rara: mejor no tocar nada mas
            if nombre in (b"moov", b"trak", b"mdia"):
                recorre(i + 8, i + largo)
            elif nombre in (b"mvhd", b"mdhd", b"tkhd"):
                larga = cabecera[i + 8] == 1   # version 1: fechas y duracion de 64 bits
                # Tras version y fechas va la escala (o el numero de pista mas
                # un hueco, en tkhd) y justo despues, la duracion.
                antes = (16 if larga else 8) + (8 if nombre == b"tkhd" else 4)
                encontradas.append((i + 12 + antes, 8 if larga else 4))
            i += largo

    recorre(0, len(cabecera))
    # Sin fragmentos el total es el unico dato que hay, y entonces es bueno.
    return encontradas if b"mvex" in cabecera[:4096] else []


def _sin_duracion(origen: Fuente, desde: int, datos: bytes) -> bytes:
    if origen.sobran is None and desde == 0 and len(datos) > 4096:
        origen.sobran = _duraciones(datos) if origen.tipo == "audio/mp4" else []
    for posicion, cuantos in origen.sobran or []:
        a, b = max(posicion, desde) - desde, min(posicion + cuantos, desde + len(datos)) - desde
        if a < b:
            datos = datos[:a] + bytes(b - a) + datos[b:]
    return datos


def _pide(origen: Fuente, desde: int, hasta: int) -> tuple[bytes, int]:
    """Un trozo del audio y el tamano total del fichero."""
    peticion = urllib.request.Request(
        origen.url, headers={**origen.cabeceras, "Range": f"bytes={desde}-{hasta}"})
    with urllib.request.urlopen(peticion, timeout=TIEMPO) as respuesta:
        datos = respuesta.read()
        rango = respuesta.headers.get("Content-Range") or ""
    return _sin_duracion(origen, desde, datos), int(rango.rpartition("/")[2])


# YouTube rechaza a veces un trozo suelto (403) y lo da un momento despues. El
# reproductor lleva varios segundos adelantados, asi que da tiempo a insistir.
ESPERAS = (0, 1, 2.5)


def _trozo(video_id: str, desde: int, hasta: int, esperas=ESPERAS,
           altura: int = 0) -> tuple[bytes, int]:
    """Como `_pide`, pero insistiendo con una URL nueva si YouTube la rechaza."""
    origen = fuente(video_id, altura=altura)
    for espera in esperas:
        try:
            return _pide(origen, desde, hasta)
        except urllib.error.HTTPError as error:
            if error.code == 416:
                raise
        except (OSError, ValueError):
            pass
        time.sleep(espera)
        origen = fuente(video_id, descarta=origen.url, altura=altura)
    return _pide(origen, desde, hasta)


# Donde cabe de sobra el indice: el de un video de doce horas ocupa unos 50 KB.
PRINCIPIO = 256 * 1024


def _partes(principio: bytes, total: int) -> tuple[int, list[tuple[int, int, float]]] | None:
    """Lo que ocupa la cabecera y (posicion, bytes, segundos) de cada parte.

    Sale de la caja `sidx`, que YouTube pone delante del audio. Si falta o no
    cuadra con el fichero, no hay indice que valga.
    """
    i = 0
    while i + 8 <= len(principio):
        largo, nombre = struct.unpack(">I4s", principio[i:i + 8])
        if nombre == b"sidx":
            break
        if largo < 8:
            return None
        i += largo
    else:
        return None
    caja = principio[i:i + largo]
    if len(caja) < max(largo, 32):
        return None
    escala, = struct.unpack(">I", caja[16:20])
    larga = caja[8] == 1   # version 1: tiempo y hueco de 64 bits
    hueco, _, cuantas = struct.unpack(">QHH" if larga else ">IHH", caja[28:40] if larga else caja[24:32])
    j = 40 if larga else 32
    if not escala or not cuantas or len(caja) < j + 12 * cuantas:
        return None
    posicion, partes = i + largo + hueco, []
    for tamano, dura, _ in struct.iter_unpack(">III", caja[j:j + 12 * cuantas]):
        if tamano >> 31:
            return None   # apunta a otro indice, no a audio
        partes.append((posicion, tamano, dura / escala))
        posicion += tamano
    return (i, partes) if posicion == total else None


def indice(video_id: str, altura: int = 0) -> str | None:
    """El audio (o la imagen) como lista HLS, para que lo largo empiece a sonar enseguida.

    Con el fichero a secas, WebKit lo lee entero antes de sonar, porque es como
    averigua lo que dura: medio minuto en un video de tres horas. Aqui la lista
    ya dice que hay en cada sitio, y solo pide lo que va a sonar.
    """
    principio, total = _trozo(video_id, 0, PRINCIPIO - 1, esperas=ESPERAS[:2], altura=altura)
    if not fuente(video_id, altura=altura).tipo.endswith("/mp4"):
        return None
    hay = _partes(principio, total)
    if not hay:
        return None
    cabecera, partes = hay
    trozos = video_id if altura else f"../audio/{video_id}"
    lineas = ["#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-PLAYLIST-TYPE:VOD",
              f"#EXT-X-TARGETDURATION:{math.ceil(max(dura for *_, dura in partes))}",
              f'#EXT-X-MAP:URI="{trozos}",BYTERANGE="{cabecera}@0"']
    for posicion, tamano, dura in partes:
        lineas += [f"#EXTINF:{dura:.5f},", f"#EXT-X-BYTERANGE:{tamano}@{posicion}", trozos]
    return "\n".join([*lineas, "#EXT-X-ENDLIST", ""])


def lee_rango(cabecera: str | None) -> tuple[int, int | None]:
    """`bytes=100-200` -> (100, 200); `bytes=100-` -> (100, None).

    Los rangos desde el final (`bytes=-500`) se tratan como el fichero entero,
    que es una respuesta valida y los reproductores no los usan con audio.
    """
    encaja = re.fullmatch(r"bytes=(\d+)-(\d*)", (cabecera or "").strip())
    if not encaja:
        return 0, None
    desde = int(encaja[1])
    hasta = int(encaja[2]) if encaja[2] else None
    if hasta is not None and hasta < desde:
        return 0, None
    return desde, hasta


def abre(video_id: str, desde: int, hasta: int | None,
         altura: int = 0) -> tuple[Iterator[bytes], int, int, str]:
    """Devuelve (trozos, ultimo byte, total, tipo) para responder a un rango.

    El primer trozo se pide ya, antes de contestar: si el video no suena, hay
    que poder decirlo con un error y no con una respuesta cortada.
    """
    limite = desde + TROZO - 1
    # Al empezar no hay nada adelantado: mejor decir pronto que no suena.
    primero, total = _trozo(video_id, desde, limite if hasta is None else min(hasta, limite),
                            esperas=ESPERAS[:2], altura=altura)
    fin = total - 1 if hasta is None else min(hasta, total - 1)

    def trozos() -> Iterator[bytes]:
        yield primero
        siguiente = desde + len(primero)
        while siguiente <= fin:
            datos, _ = _trozo(video_id, siguiente, min(fin, siguiente + TROZO - 1), altura=altura)
            if not datos:
                return
            yield datos
            siguiente += len(datos)

    return trozos(), fin, total, fuente(video_id, altura=altura).tipo
