"""Canales de YouTube: buscarlos, ver sus videos y seguirlos.

Solo la pestana de videos del canal: ni Shorts ni directos.
"""

from __future__ import annotations

import re
import threading
import time
import urllib.parse
from itertools import islice

from yt_dlp import YoutubeDL

from . import buscador
from .seguidos import Seguidos

ID_VALIDO = re.compile(r"UC[A-Za-z0-9_-]{22}")
FILTRO_CANALES = "EgIQAg=="
VIDA = 10 * 60     # segundos que se da por buena la lista de un canal

TANDA = 60         # videos que se ensenan de una vez
# Con «solo largos» puede haber que mirar muchos para juntar unos pocos.
LARGOS_POR_TANDA, MIRADOS_POR_TANDA = 20, 300
# Los que se recuerdan como ya ensenados. YouTube da las fechas redondeadas y no
# sirven para saber que es nuevo: se mira cuales van por delante de estos.
VISTOS = 30

seguidos = Seguidos("canales")


class NoEsta(LookupError):
    """El canal no existe o no tiene videos, con un motivo que se puede ensenar."""


def _foto(entrada: dict) -> str:
    """El avatar, pequeno: el original puede pesar megas."""
    fotos = entrada.get("thumbnails") or []
    foto = next((f for f in fotos if f.get("id") == "avatar_uncropped"), fotos[-1] if fotos else {})
    url = re.sub(r"^//", "https://", foto.get("url") or "")
    return re.sub(r"=s\d+.*$", "=s176-c-k-c0x00ffffff-no-rj", url)


def _seguidores(cuantos: int | None) -> str:
    if not cuantos:
        return "Canal de YouTube"
    for corte, letra in ((1_000_000, " M"), (1_000, " mil")):
        if cuantos >= corte:
            n = f"{cuantos / corte:.1f}".removesuffix(".0") if cuantos < corte * 10 else str(cuantos // corte)
            return f"{n.replace('.', ',')}{letra}{' de' if letra == ' M' else ''} suscriptores"
    return f"{cuantos} suscriptores"


def busca(texto: str) -> list[dict]:
    texto = (texto or "").strip()
    if not texto:
        return []
    donde = "https://www.youtube.com/results?" + urllib.parse.urlencode(
        {"search_query": texto, "sp": FILTRO_CANALES})
    with YoutubeDL({**buscador.VER_OPTS, "playlistend": 30}) as ydl:
        hallados = ydl.extract_info(donde, download=False).get("entries") or []
    return [{"id": c["id"], "tipo": "canales", "titulo": c.get("title") or "",
             "autor": _seguidores(c.get("channel_follower_count")), "portada": _foto(c)}
            for c in hallados if c and ID_VALIDO.fullmatch(c.get("id") or "")]


class _Canal:
    """Un canal a medio leer: YouTube da los videos de 30 en 30, y aqui se
    guardan los que ya han llegado para pedir solo los siguientes."""

    def __init__(self, canal_id: str) -> None:
        self.cuando = time.time()
        self.cerrojo = threading.Lock()
        self.ydl = YoutubeDL(dict(buscador.VER_OPTS))
        try:
            datos = self.ydl.extract_info(
                f"https://www.youtube.com/channel/{canal_id}/videos", download=False, process=False)
        except Exception as error:
            if "does not have a" in str(error):
                raise NoEsta("Este canal no tiene vídeos normales, solo Shorts o directos") from error
            # Cerrado, borrado...: lo explica YouTube, y en espanol.
            if dice := re.search(r"YouTube said: (.+)", str(error)):
                raise NoEsta(dice[1]) from error
            raise
        self.ficha = {"id": canal_id, "tipo": "canales",
                      "titulo": datos.get("channel") or datos.get("uploader") or "Canal",
                      "autor": "Canal de YouTube", "portada": _foto(datos)}
        self._vienen = iter(datos.get("entries") or [])
        self._leidos: list[dict] = []
        self._vistos: set[str] = set()
        self.acabado = False

    def hasta(self, cuantos: int) -> list[dict]:
        """Los primeros `cuantos` videos, pidiendo los que falten."""
        with self.cerrojo:
            while len(self._leidos) < cuantos and not self.acabado:
                tanda = list(islice(self._vienen, cuantos - len(self._leidos)))
                self.acabado = not tanda
                for e in tanda:
                    # Sin duracion es un estreno o un directo; los de socios no suenan.
                    if not e or not e.get("id") or not e.get("duration") or e["id"] in self._vistos \
                            or e.get("availability") in ("subscriber_only", "premium_only", "needs_auth"):
                        continue
                    self._vistos.add(e["id"])
                    self._leidos.append({**buscador.normaliza(e), "uploader": self.ficha["titulo"],
                                         "canal": self.ficha["id"]})
            return self._leidos


_canales: dict[str, _Canal] = {}
_guardia = threading.Lock()
_cerrojos: dict[str, threading.Lock] = {}


def _canal(canal_id: str, al_dia: bool = True) -> _Canal:
    if not ID_VALIDO.fullmatch(canal_id or ""):
        raise NoEsta("Ese canal no existe")
    with _guardia:
        cerrojo = _cerrojos.setdefault(canal_id, threading.Lock())
    with cerrojo:
        canal = _canales.get(canal_id)
        if not canal or (al_dia and time.time() - canal.cuando > VIDA):
            canal = _canales[canal_id] = _Canal(canal_id)
        return canal


def videos(canal_id: str, desde: int = 0, largos: bool = False) -> tuple[dict, list[dict], int | None]:
    """(ficha, videos, por donde seguir). Lo ultimo es None si no hay mas."""
    canal = _canal(canal_id, al_dia=desde == 0)
    if not largos:
        todos = canal.hasta(desde + TANDA + 1)
        return canal.ficha, todos[desde:desde + TANDA], desde + TANDA if len(todos) > desde + TANDA else None
    salen, i = [], desde
    while len(salen) < LARGOS_POR_TANDA and i < desde + MIRADOS_POR_TANDA:
        todos = canal.hasta(i + 30)
        if i >= len(todos):
            return canal.ficha, salen, None
        salen += [v for v in todos[i:i + 30] if v["duration"] > buscador.LARGO]
        i = min(i + 30, len(todos))
    return canal.ficha, salen, i


def primeros(canal_id: str) -> list[str]:
    return [v["video_id"] for v in _canal(canal_id).hasta(VISTOS)[:VISTOS]]


def nuevos(seguido: dict, ids: list[str]) -> list[str]:
    """Los que han salido por delante de lo ultimo que se enseno."""
    vistos = set(seguido["vistos"])
    for i, uno in enumerate(ids):
        if uno in vistos:
            return ids[:i]
    return ids if vistos else []


def mios() -> list[dict]:
    def mira(uno: dict) -> dict:
        ids = primeros(uno["id"])
        ultimo = _canal(uno["id"]).hasta(1)
        return {"nuevos": len(nuevos(uno, ids)), "ultimo": ultimo[0]["subido"] or 0 if ultimo else 0}

    return seguidos.mira(mira)
