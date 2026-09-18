"""Expande una URL en tracks individuales sin descargar nada."""

from __future__ import annotations

import re
from urllib.parse import parse_qs, urlparse

from yt_dlp import YoutubeDL

# `extract_flat` evita resolver cada video de una lista uno por uno:
# 40 titulos en aproximadamente un segundo, que es lo que llena el panel.
RESOLVE_OPTS = {
    "extract_flat": "in_playlist",
    "skip_download": True,
    "quiet": True,
    "no_warnings": True,
}

# Las listas se leen por paginas. Cuantos temas trae cada una no se sabe (una
# pagina puede no anadir ninguno), asi que lo unico cierto es por cual va.
# El mensaje real de yt-dlp es "[youtube:tab] RD...: page 3: Downloading API JSON".
_PAGINA = re.compile(r"\bpage (\d+)\b")


class _Contador:
    """Logger de yt-dlp que solo mira los avisos de pagina."""

    def __init__(self, avisa) -> None:
        self.avisa = avisa
        self.paginas = 0

    def debug(self, mensaje: str) -> None:
        encontrado = _PAGINA.search(mensaje or "")
        if not encontrado:
            return
        # El numero que da yt-dlp es mas fiable que ir contando llamadas.
        pagina = int(encontrado.group(1))
        if pagina > self.paginas:
            self.paginas = pagina
            self.avisa(pagina)

    def info(self, mensaje: str) -> None:
        self.debug(mensaje)

    def warning(self, mensaje: str) -> None:
        pass

    def error(self, mensaje: str) -> None:
        pass

WATCH_URL = "https://www.youtube.com/watch?v={}"

# YouTube engancha un mix automatico a cualquier video en cuanto le das al play:
# listas infinitas y generadas al vuelo que nadie quiere enteras. Se reconocen
# por el prefijo del identificador.
PREFIJOS_MIX = ("RD", "TLPQ")

# Un mix no tiene final: YouTube sigue generando temas mientras le pidas paginas.
# Se corta en un numero razonable, que ademas hace la busqueda casi instantanea.
TOPE_MIX = 50


def partes(url: str) -> tuple[str, str]:
    """Devuelve (id_video, id_lista) de una URL de YouTube."""
    try:
        query = parse_qs(urlparse(url).query)
    except ValueError:
        return "", ""
    return (query.get("v", [""])[0], query.get("list", [""])[0])


def es_mix(lista_id: str) -> bool:
    return lista_id.startswith(PREFIJOS_MIX)


def resolve(
    url: str,
    todo: bool = False,
    on_page: "callable | None" = None,
) -> tuple[str, str, list[dict], str]:
    """Devuelve (tipo, titulo_de_la_fuente, tracks, aviso).

    Si la URL es un video con un mix automatico pegado, se queda con el video:
    es lo que el usuario tenia delante al copiar el enlace. `todo=True` fuerza
    expandir el mix igualmente.
    """
    aviso = ""
    opciones = dict(RESOLVE_OPTS)

    _, lista_id = partes(url)
    if lista_id and es_mix(lista_id) and not todo:
        # Cortar aqui evita paginar veinte veces para traer cientos que nadie
        # va a querer, y deja la busqueda en un par de segundos.
        opciones["playlistend"] = TOPE_MIX
        aviso = "mix"

    if on_page:
        opciones["logger"] = _Contador(on_page)
    with YoutubeDL(opciones) as ydl:
        info = ydl.extract_info(url, download=False)

    entries = info.get("entries")
    if entries is None:
        return "video", info.get("title") or "", [_track(info, 1, 1)], aviso

    items = [entry for entry in entries if entry]
    total = len(items)
    tracks = [_track(entry, index, total) for index, entry in enumerate(items, 1)]
    return "playlist", info.get("title") or "", tracks, aviso


def _track(info: dict, position: int, total: int) -> dict:
    video_id = info.get("id") or ""
    url = info.get("webpage_url") or info.get("url") or ""
    # Las entradas planas a veces traen solo el id.
    if not url.startswith("http") and video_id:
        url = WATCH_URL.format(video_id)
    return {
        "video_id": video_id,
        "url": url,
        "title": info.get("title") or "(sin titulo)",
        "position": position,
        "playlist_count": total,
        "duration": info.get("duration"),
    }
