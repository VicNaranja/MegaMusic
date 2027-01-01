"""Podcasts: buscar programas, leer sus episodios y seguirlos.

El directorio es el de Apple, que es publico y no pide clave. De el sale la
direccion del RSS de cada programa, y del RSS, los episodios con su audio. El
audio no pasa por aqui: el reproductor lo pide directamente a quien lo publica.

Los que solo estan en Spotify no tienen RSS, asi que no aparecen.
"""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import os
import re
import threading
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime

from . import config, listas

DIRECTORIO = "https://itunes.apple.com"
PAIS = "ES"
AGENTE = "Mozilla/5.0 (Macintosh)"
TIEMPO = 20

FICHERO = config.SUPPORT_DIR / "podcasts.json"

# Hay programas con miles de episodios: con los ultimos basta.
EPISODIOS = 500
TAMANO_MAXIMO = 60 * 1024 * 1024
VIDA = 10 * 60     # segundos que se da por bueno un RSS ya leido
A_LA_VEZ = 8

ITUNES = "{http://www.itunes.com/dtds/podcast-1.0.dtd}"

_fichas: dict[int, dict] = {}                    # los programas vistos en el directorio
_leidos: dict[int, tuple[float, list[dict]]] = {}
_guardia = threading.Lock()
_cerrojos: dict[int, threading.Lock] = {}


class NoEsta(LookupError):
    """Ese programa no existe o ya no se publica."""


def _get(url: str) -> bytes:
    # urllib tambien abre ficheros del disco: que un RSS no pueda pedirlo.
    if urllib.parse.urlparse(url).scheme not in ("http", "https"):
        raise ValueError("dirección no válida")
    peticion = urllib.request.Request(
        url, headers={"User-Agent": AGENTE, "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(peticion, timeout=TIEMPO) as respuesta:
        datos = respuesta.read(TAMANO_MAXIMO)
    if datos[:2] == b"\x1f\x8b":
        datos = gzip.GzipFile(fileobj=io.BytesIO(datos)).read(TAMANO_MAXIMO)
    return datos


# -- el directorio -----------------------------------------------------------

def _directorio(ruta: str, **parametros) -> list[dict]:
    consulta = urllib.parse.urlencode({"country": PAIS, **parametros})
    programas = []
    for r in json.loads(_get(f"{DIRECTORIO}/{ruta}?{consulta}")).get("results") or []:
        if not r.get("feedUrl") or not r.get("collectionId"):
            continue
        programa = {
            "id": r["collectionId"], "titulo": r.get("collectionName") or "",
            "autor": r.get("artistName") or "",
            "portada": r.get("artworkUrl600") or r.get("artworkUrl100") or "",
            "feed": r["feedUrl"], "temas": r.get("trackCount") or 0,
        }
        _fichas[programa["id"]] = programa
        programas.append(programa)
    return programas


def busca(texto: str) -> list[dict]:
    return _directorio("search", media="podcast", limit=50, term=texto)


def _ficha(programa_id: int) -> dict:
    guardado = next((p for p in seguidos() if p["id"] == programa_id), None)
    if ficha := _fichas.get(programa_id) or guardado:
        return ficha
    hallados = _directorio("lookup", id=programa_id)
    if not hallados:
        raise NoEsta("Ese programa ya no está en el directorio de podcasts")
    return hallados[0]


# -- los episodios --------------------------------------------------------------

def _segundos(texto: str | None) -> int | None:
    """`1:02:03`, `62:03` o `3723`: cada uno lo escribe a su manera."""
    total = 0
    try:
        for parte in (texto or "").strip().split(":"):
            total = total * 60 + int(float(parte))
    except ValueError:
        return None
    return total or None


def _fecha(texto: str | None) -> float | None:
    try:
        return parsedate_to_datetime((texto or "").strip()).timestamp()
    except (ValueError, TypeError, OverflowError):
        return None


def _es_audio(tipo: str, url: str) -> bool:
    if tipo:
        return tipo.startswith("audio")
    return urllib.parse.urlparse(url).path.lower().endswith((".mp3", ".m4a", ".aac"))


def _titulo(texto: str | None, programa: str) -> str:
    """Muchos repiten el nombre del programa delante, y en el movil tapa el resto."""
    limpio = " ".join((texto or "").split())
    corto = re.sub(rf"^{re.escape(programa)}\s*[|:·–—-]\s*", "", limpio, flags=re.IGNORECASE)
    return corto or limpio or "Sin título"


def _lee(programa: dict) -> list[dict]:
    """Los episodios del RSS, del mas nuevo al mas viejo, como canciones de Live."""
    episodios = []
    for item in ET.fromstring(_get(programa["feed"]).strip()).iter("item"):
        adjunto = item.find("enclosure")
        url = (adjunto.get("url") or "").strip() if adjunto is not None else ""
        if not url.lower().startswith(("http://", "https://")) \
                or not _es_audio((adjunto.get("type") or "").lower(), url):
            continue
        # Con el identificador y no con la direccion, que cambia: por el se
        # recuerda por donde va cada uno.
        suyo = (item.findtext("guid") or "").strip() or url
        episodios.append({
            "clave": f"p{programa['id']}-{hashlib.sha1(suyo.encode()).hexdigest()[:16]}",
            "titulo": _titulo(item.findtext("title"), programa["titulo"]),
            "artista": programa["titulo"],
            "duracion": _segundos(item.findtext(f"{ITUNES}duration")),
            # La del programa: las de cada episodio pesan megas y son cientos.
            "portada": programa["portada"],
            "audio": url,
            "subido": _fecha(item.findtext("pubDate")),
        })
    episodios.sort(key=lambda e: e["subido"] or 0, reverse=True)
    vistos: set[str] = set()
    return [e for e in episodios
            if not (e["clave"] in vistos or vistos.add(e["clave"]))][:EPISODIOS]


def episodios(programa_id: int) -> tuple[dict, list[dict]]:
    programa = _ficha(programa_id)
    with _guardia:
        cerrojo = _cerrojos.setdefault(programa_id, threading.Lock())
    with cerrojo:
        leido = _leidos.get(programa_id)
        if not leido or time.time() - leido[0] > VIDA:
            leido = _leidos[programa_id] = (time.time(), _lee(programa))
    return programa, leido[1]


# -- los que se siguen --------------------------------------------------------------

def seguidos() -> list[dict]:
    """Cada uno con `visto`: la fecha del ultimo episodio que ya se ha ensenado."""
    try:
        return json.loads(FICHERO.read_text())
    except FileNotFoundError:
        return []
    except ValueError:
        # Ilegible: se aparta en vez de dejar que el proximo guardado lo pise.
        os.replace(FICHERO, FICHERO.with_name(f"podcasts-rotos-{int(time.time())}.json"))
        return []


def sigue(programa: dict, hasta: float) -> None:
    otros = [p for p in seguidos() if p["id"] != programa["id"]]
    listas._escribe(FICHERO, [*otros, {**programa, "visto": hasta}])


def deja(programa_id: int) -> None:
    listas._escribe(FICHERO, [p for p in seguidos() if p["id"] != programa_id])


def visto(programa_id: int, hasta: float) -> None:
    """Se han ensenado sus episodios: los que habia dejan de ser nuevos."""
    todos = seguidos()
    for programa in todos:
        if programa["id"] == programa_id and hasta > programa["visto"]:
            programa["visto"] = hasta
            listas._escribe(FICHERO, todos)


def ultimo(episodios: list[dict]) -> float:
    return max((e["subido"] or 0 for e in episodios), default=0)


def mios() -> list[dict]:
    """Los programas que se siguen, con lo que tengan de nuevo. Lee sus RSS: va
    fuera del event loop y no escribe nada."""
    def mira(programa: dict) -> dict:
        try:
            _, suyos = episodios(programa["id"])
        except Exception:
            return {**programa, "nuevos": 0, "ultimo": programa["visto"]}  # otro dia sera
        return {**programa, "temas": len(suyos), "ultimo": ultimo(suyos),
                "nuevos": sum((e["subido"] or 0) > programa["visto"] for e in suyos)}

    todos = seguidos()
    if not todos:
        return []
    with ThreadPoolExecutor(max_workers=A_LA_VEZ) as grupo:
        return sorted(grupo.map(mira, todos), key=lambda p: p["ultimo"], reverse=True)
