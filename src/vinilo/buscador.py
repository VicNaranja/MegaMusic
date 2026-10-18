"""Encuentra en YouTube el video que corresponde a una cancion conocida.

Se usa cuando los metadatos vienen de fuera (una playlist de Spotify, por
ejemplo) y hay que localizar el audio. Acertar aqui es lo que decide que la
descarga sea la cancion pedida y no un directo, un karaoke o una hora de mix.
"""

from __future__ import annotations

import re
import unicodedata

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


def _normaliza(entrada: dict) -> dict:
    return {
        "video_id": entrada.get("id") or "",
        "url": entrada.get("url") or f"https://www.youtube.com/watch?v={entrada.get('id')}",
        "title": entrada.get("title") or "",
        "uploader": entrada.get("uploader") or entrada.get("channel") or "",
        "duration": entrada.get("duration"),
    }


def busca_libre(consulta: str, cuantos: int = 12) -> list[dict]:
    """Busqueda por texto, tal cual la devuelve YouTube.

    Sin puntuar ni filtrar: aqui el usuario escribe lo que quiere y elige con
    los ojos. Puntuar tiene sentido cuando se busca una cancion concreta de un
    catalogo, no cuando se busca "directos de los 80".
    """
    consulta = (consulta or "").strip()
    if not consulta:
        return []
    with YoutubeDL(BUSCAR_OPTS) as ydl:
        resultado = ydl.extract_info(f"ytsearch{cuantos}:{consulta}", download=False)
    return [_normaliza(e) for e in (resultado.get("entries") or []) if e and e.get("id")]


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
