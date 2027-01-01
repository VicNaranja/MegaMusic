"""Encuentra en YouTube el video que corresponde a una cancion conocida.

Se usa cuando los metadatos vienen de fuera (una playlist de Spotify, por
ejemplo) y hay que localizar el audio. Acertar aqui es lo que decide que la
descarga sea la cancion pedida y no un directo, un karaoke o una hora de mix.
"""

from __future__ import annotations

import re
import unicodedata
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

from yt_dlp import YoutubeDL

CANDIDATOS = 6
# Mas alla de esto no es la misma grabacion, por mucho que el titulo coincida.
TOLERANCIA = 8  # segundos

BUSCAR_OPTS = {
    "extract_flat": True,
    "skip_download": True,
    "quiet": True,
    "no_warnings": True,
}

# Para lo que se ensena tal cual. En espanol, porque si no YouTube traduce los
# titulos al ingles; y con la fecha, que da redondeada («hace 3 meses»).
VER_OPTS = {
    **BUSCAR_OPTS,
    "extractor_args": {"youtube": {"lang": ["es"]}, "youtubetab": {"approximate_date": [""]}},
}

# YouTube abrevia: «hace 9 d», «hace 3 sem.», «hace 1 m» (mes; el minuto es «min»).
_UNIDADES = (("sem", "week"), ("seg", "second"), ("s", "second"), ("min", "minute"),
             ("m", "month"), ("h", "hour"), ("d", "day"), ("a", "year"))


def _en_ingles(texto: str) -> str:
    """«hace 3 meses» -> «3 months ago», que es lo que yt-dlp sabe leer."""
    encaja = re.search(r"hace\s+(\d+)\s*([a-zñí]+)", (texto or "").lower())
    unidad = encaja and next((en for es, en in _UNIDADES if encaja[2].startswith(es)), None)
    return f"{encaja[1]} {unidad}s ago" if unidad else texto


def _ensena_fechas() -> None:
    """Si una version futura de yt-dlp cambia esto por dentro, se queda sin
    fechas, pero se sigue buscando igual."""
    try:
        from yt_dlp.extractor.youtube._base import YoutubeBaseInfoExtractor as Base
        original = Base.extract_relative_time.__func__
    except (ImportError, AttributeError):
        return
    Base.extract_relative_time = classmethod(lambda cls, texto: original(cls, _en_ingles(texto)))


_ensena_fechas()

# Lo que casi nunca se quiere cuando se pide una cancion de catalogo.
_SOSPECHOSAS = (
    "live", "en vivo", "en directo", "directo", "concierto", "cover", "karaoke",
    "instrumental", "remix", "mix", "dj set", "tutorial", "reaccion", "reaction",
    "letra", "lyrics", "8d", "slowed", "sped up", "nightcore", "mashup",
)
_MARCA_OFICIAL = ("- topic", "vevo", "official")


def _limpia(texto: str) -> str:
    """Minusculas y sin acentos, para comparar titulos sin sorpresas."""
    plano = unicodedata.normalize("NFD", (texto or "").lower())
    plano = "".join(c for c in plano if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9 ]+", " ", plano).strip()


def _palabras(texto: str) -> set[str]:
    return {p for p in _limpia(texto).split() if len(p) > 2}


def puntua(candidato: dict, artista: str, titulo: str, segundos: float | None) -> float:
    """Cuanto se parece este video a la cancion buscada. Mas alto es mejor."""
    nombre = candidato.get("title") or ""
    canal = (candidato.get("uploader") or candidato.get("channel") or "")
    duracion = candidato.get("duration")

    plano = _limpia(nombre)
    buscado_titulo, buscado_artista = _palabras(titulo), _palabras(artista)

    # Que aparezcan el titulo y el artista es lo basico.
    nota = 0.0
    if buscado_titulo:
        nota += 3.0 * len(buscado_titulo & _palabras(nombre)) / len(buscado_titulo)
    if buscado_artista:
        coincide_canal = bool(buscado_artista & _palabras(canal))
        nota += 2.0 * len(buscado_artista & _palabras(nombre)) / len(buscado_artista)
        if coincide_canal:
            nota += 1.5   # subido por el propio artista: casi siempre lo correcto

    # La duracion es la senal mas fiable: dos grabaciones distintas rara vez
    # coinciden al segundo, y un directo o un mix se delatan solos.
    if segundos and duracion:
        diferencia = abs(duracion - segundos)
        if diferencia <= 2:
            nota += 4.0
        elif diferencia <= TOLERANCIA:
            nota += 4.0 * (1 - diferencia / TOLERANCIA)
        else:
            nota -= 3.0 + min(diferencia / 60, 4.0)   # muy lejos: descartar

    # Los canales "- Topic" y VEVO son subidas del sello, con el audio limpio.
    if any(marca in canal.lower() for marca in _MARCA_OFICIAL):
        nota += 1.2

    # Palabras que delatan otra cosa, salvo que se pidieran expresamente.
    pedido = plano_pedido = _limpia(f"{artista} {titulo}")
    for palabra in _SOSPECHOSAS:
        if palabra in plano and palabra not in pedido:
            nota -= 2.0
    return nota


def normaliza(entrada: dict) -> dict:
    return {
        "video_id": entrada.get("id") or "",
        "url": entrada.get("url") or f"https://www.youtube.com/watch?v={entrada.get('id')}",
        "title": entrada.get("title") or "",
        "uploader": entrada.get("uploader") or entrada.get("channel") or "",
        "duration": entrada.get("duration"),
        "subido": entrada.get("timestamp"),
        "canal": entrada.get("channel_id") or "",
    }


# YouTube ya no ordena por fecha: se le pide y contesta con lo de siempre. Lo que
# si respeta son sus filtros de esta semana, este mes y este ano.
FILTROS_FECHA = ("EgQIAxAB", "EgQIBBAB", "EgQIBRAB")
# Los mismos, y uno sin fecha, pero solo con videos de mas de veinte minutos.
FILTRO_LARGOS = "EgQQARgC"
FILTROS_FECHA_LARGOS = ("EgYIAxABGAI=", "EgYIBBABGAI=", "EgYIBRABGAI=")
LARGO = 20 * 60


def _pide(donde: str) -> list[dict]:
    with YoutubeDL({**VER_OPTS, "playlistend": 50}) as ydl:
        resultado = ydl.extract_info(donde, download=False)
    # Entre los videos se cuelan canales y listas: no tienen duracion.
    return [normaliza(e) for e in resultado.get("entries") or []
            if e and e.get("id") and e.get("duration")]


def _pagina(consulta: str, filtro: str) -> str:
    return "https://www.youtube.com/results?" + urllib.parse.urlencode(
        {"search_query": consulta, "sp": filtro})


def busca_largos(consulta: str) -> list[dict]:
    """Entrevistas, programas, documentales: lo que se oye como un podcast."""
    consulta = (consulta or "").strip()
    if not consulta:
        return []
    return [v for v in _pide(_pagina(consulta, FILTRO_LARGOS)) if v["duration"] > LARGO]


def busca_recientes(consulta: str, cuantos: int = 100, largos: bool = False) -> list[dict]:
    """Lo que encaja con la consulta, de lo mas nuevo a lo mas viejo."""
    consulta = (consulta or "").strip()
    if not consulta:
        return []
    # La busqueda normal va la ultima, por si de este ano no hay casi nada.
    sitios = [_pagina(consulta, f) for f in (FILTROS_FECHA_LARGOS if largos else FILTROS_FECHA)]
    sitios.append(_pagina(consulta, FILTRO_LARGOS) if largos else f"ytsearch50:{consulta}")
    with ThreadPoolExecutor(max_workers=len(sitios)) as pool:
        pedidas = [pool.submit(_pide, s) for s in sitios]
    videos, fallo = {}, None
    for pedida in pedidas:
        try:
            for v in pedida.result():
                if not largos or v["duration"] > LARGO:
                    videos.setdefault(v["video_id"], v)
        except Exception as error:
            fallo = error   # con las demas sobra
    if fallo and not videos:
        raise fallo
    return sorted(videos.values(), key=lambda v: v["subido"] or 0, reverse=True)[:cuantos]


def busca_libre(consulta: str, cuantos: int = 50) -> list[dict]:
    """Busqueda por texto, tal cual la devuelve YouTube.

    Sin puntuar ni filtrar: aqui el usuario escribe lo que quiere y elige con
    los ojos. Puntuar tiene sentido cuando se busca una cancion concreta de un
    catalogo, no cuando se busca "directos de los 80".
    """
    consulta = (consulta or "").strip()
    if not consulta:
        return []
    with YoutubeDL(VER_OPTS) as ydl:
        resultado = ydl.extract_info(f"ytsearch{cuantos}:{consulta}", download=False)
    # A veces se cuela el propio canal: los videos tienen un id de once letras.
    return [normaliza(e) for e in (resultado.get("entries") or []) if e and len(e.get("id") or "") == 11]


def busca(artista: str, titulo: str, segundos: float | None = None) -> dict | None:
    """Devuelve el mejor candidato de YouTube, o None si ninguno convence."""
    consulta = f"{artista} {titulo}".strip()
    if not consulta:
        return None
    with YoutubeDL(BUSCAR_OPTS) as ydl:
        resultado = ydl.extract_info(f"ytsearch{CANDIDATOS}:{consulta}", download=False)

    mejores = []
    for entrada in resultado.get("entries") or []:
        if not entrada:
            continue
        mejores.append((puntua(entrada, artista, titulo, segundos), entrada))
    if not mejores:
        return None

    mejores.sort(key=lambda par: par[0], reverse=True)
    nota, elegido = mejores[0]
    if nota < 2.0:
        return None  # nada se parece lo bastante: mejor decirlo que bajar basura
    return {
        "video_id": elegido.get("id") or "",
        "url": elegido.get("url") or f"https://www.youtube.com/watch?v={elegido.get('id')}",
        "title": elegido.get("title") or "",
        "uploader": elegido.get("uploader") or elegido.get("channel") or "",
        "duration": elegido.get("duration"),
        "nota": round(nota, 2),
    }
