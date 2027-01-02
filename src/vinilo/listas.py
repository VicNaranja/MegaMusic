"""Las listas de canciones del usuario, para el modo Live.

Guardan la referencia a cada cancion, no el audio. Viven en un JSON junto a los
ajustes y no en el navegador: la ventana nativa olvida su almacenamiento al
cerrarse, y estas listas son lo unico de Live que no se puede volver a buscar.

Por eso aqui, al reves que en el resto de la casa, no poder escribir es un
error que se cuenta: dar por guardado algo que no lo esta seria peor.

Una carpeta es una lista mas, con `carpeta` y sin canciones; lo que lleva dentro
la nombra en su `en`. Van todas seguidas, en el orden que les ha dado el usuario.
Solo hay un nivel: una carpeta no entra en otra.

Las que llevan `artista` salen en Mis artistas, y las demas en Mis listas. Lo que
va dentro de una carpeta no lo lleva: esta donde este ella.
"""

from __future__ import annotations

import json
import os
import time
import uuid
from pathlib import Path

from . import config

FICHERO = config.SUPPORT_DIR / "listas.json"
# Lo que ya se ha mandado a la app Musica, lo ultimo primero. Sirve de listado y
# para no duplicar al volver a mandar una lista a la que se le ha anadido algo.
FICHERO_MUSICA = config.SUPPORT_DIR / "en-musica.json"
# `cola.json` es la de las descargas.
FICHERO_COLA = config.SUPPORT_DIR / "cola-live.json"


class NoEsta(LookupError):
    """La lista pedida no existe."""


def todas() -> list[dict]:
    """Siempre se lee del disco: son pocos datos y asi no hay dos verdades."""
    try:
        return json.loads(FICHERO.read_text())
    except FileNotFoundError:
        return []
    except ValueError:
        # Ilegible: se aparta en vez de dejar que el proximo guardado lo pise.
        os.replace(FICHERO, FICHERO.with_name(f"listas-rotas-{int(time.time())}.json"))
        return []


def _escribe(fichero: Path, datos: list | dict) -> None:
    """Escribe aparte y cambia de golpe: un corte a medias no deja el fichero roto."""
    config.SUPPORT_DIR.mkdir(parents=True, exist_ok=True)
    nuevo = fichero.with_suffix(".tmp")
    nuevo.write_text(json.dumps(datos, ensure_ascii=False))
    os.replace(nuevo, fichero)


def _guarda(listas: list[dict]) -> None:
    _escribe(FICHERO, listas)


def en_musica() -> list[dict]:
    try:
        return json.loads(FICHERO_MUSICA.read_text())
    except (OSError, ValueError):
        return []


def apunta_en_musica(cancion: dict) -> None:
    """Nunca lanza: la cancion ya ha llegado, y olvidarlo solo arriesga repetirla."""
    if not cancion.get("clave"):
        return
    otras = [c for c in en_musica() if c["clave"] != cancion["clave"]]
    try:
        _escribe(FICHERO_MUSICA, [cancion, *otras])
    except OSError:
        pass


def cola() -> dict:
    """Lo que habia en la cola del Mac al cerrar, o nada."""
    try:
        return json.loads(FICHERO_COLA.read_text())
    except (OSError, ValueError):
        return {}   # no es nada que haya que rescatar: se empieza de cero


def guarda_cola(datos: dict) -> None:
    _escribe(FICHERO_COLA, datos)


def _busca(listas: list[dict], lista_id: str) -> dict:
    for lista in listas:
        if lista["id"] == lista_id:
            return lista
    raise NoEsta("Esa lista ya no existe")


def _nombre(texto: str) -> str:
    limpio = " ".join((texto or "").split())[:80]
    if not limpio:
        raise ValueError("La lista necesita un nombre")
    return limpio


def crea(nombre: str, canciones: list[dict], carpeta: bool = False, en: str = "",
         artista: bool = False) -> dict:
    listas = todas()
    lista = {"id": uuid.uuid4().hex[:12], "nombre": _nombre(nombre), "canciones": []}
    if carpeta:
        lista["carpeta"] = True
    else:
        _mete(lista, canciones)
        _pon_en(listas, lista, en)
    if artista and not lista.get("en"):
        lista["artista"] = True
    listas.append(lista)
    _guarda(listas)
    return lista


def renombra(lista_id: str, nombre: str) -> None:
    listas = todas()
    _busca(listas, lista_id)["nombre"] = _nombre(nombre)
    _guarda(listas)


def borra(lista_id: str) -> None:
    """De una carpeta solo se borra ella: lo que tuviera dentro queda fuera."""
    listas = todas()
    borrada = _busca(listas, lista_id)
    listas.remove(borrada)
    for lista in listas:
        if lista.get("en") == lista_id:
            del lista["en"]
            if borrada.get("artista"):
                lista["artista"] = True
    _guarda(listas)


def _pon_en(listas: list[dict], lista: dict, en: str) -> None:
    lista.pop("en", None)
    if not en:
        return
    if lista.get("carpeta"):
        raise ValueError("Una carpeta no puede ir dentro de otra")
    if not _busca(listas, en).get("carpeta"):
        raise ValueError("Eso no es una carpeta")
    lista["en"] = en


def mueve(lista_id: str, en: str = "", antes: str = "", artista: bool | None = None) -> None:
    """La lleva a esa carpeta (o fuera, sin `en`), delante de `antes` o al final.
    Fuera queda en la seccion que se diga o, si no, en la que estaba."""
    listas = todas()
    lista = _busca(listas, lista_id)
    if artista is None:
        artista = bool((_busca(listas, lista["en"]) if lista.get("en") else lista).get("artista"))
    _pon_en(listas, lista, en)
    lista.pop("artista", None)
    if artista and not en:
        lista["artista"] = True
    if antes == lista_id:
        antes = ""
    sitio = _busca(listas, antes) if antes else None
    listas.remove(lista)
    listas.insert(listas.index(sitio) if sitio else len(listas), lista)
    _guarda(listas)


def _mete(lista: dict, canciones: list[dict]) -> int:
    """Anade las que no estuvieran ya. Devuelve cuantas han entrado."""
    if lista.get("carpeta"):
        raise ValueError("Las canciones van en una lista, no en una carpeta")
    hay = {c["clave"] for c in lista["canciones"]}
    nuevas = 0
    for cancion in canciones:
        if cancion["clave"] not in hay:
            hay.add(cancion["clave"])
            lista["canciones"].append(cancion)
            nuevas += 1
    return nuevas


def anade(lista_id: str, canciones: list[dict]) -> int:
    listas = todas()
    nuevas = _mete(_busca(listas, lista_id), canciones)
    _guarda(listas)
    return nuevas


def quita(lista_id: str, claves: list[str]) -> None:
    listas = todas()
    lista = _busca(listas, lista_id)
    lista["canciones"] = [c for c in lista["canciones"] if c["clave"] not in claves]
    _guarda(listas)


def pasa(desde: str, hasta: str, claves: list[str]) -> int:
    """Lleva canciones de una lista a otra, de una vez: o esta en una o en la otra."""
    listas = todas()
    origen, destino = _busca(listas, desde), _busca(listas, hasta)
    if origen is destino:
        return 0
    van = [c for c in origen["canciones"] if c["clave"] in claves]
    _mete(destino, van)
    origen["canciones"] = [c for c in origen["canciones"] if c["clave"] not in claves]
    _guarda(listas)
    return len(van)


def cambia(clave: str, cancion: dict) -> int:
    """Pone una cancion en el sitio de otra, en todas las listas donde este."""
    listas = todas()
    cambiadas = 0
    for lista in listas:
        for i, c in enumerate(lista["canciones"]):
            if c["clave"] != clave:
                continue
            if cancion["clave"] != clave and any(o["clave"] == cancion["clave"] for o in lista["canciones"]):
                raise ValueError(f"Ese vídeo ya está en «{lista['nombre']}»")
            lista["canciones"][i] = cancion
            cambiadas += 1
    if not cambiadas:
        raise NoEsta("Esa canción ya no está en tus listas")
    _guarda(listas)
    return cambiadas


def ordena(lista_id: str, claves: list[str]) -> None:
    """Pone las canciones en ese orden. Las que no se nombren van al final."""
    listas = todas()
    lista = _busca(listas, lista_id)
    puesto = {clave: i for i, clave in enumerate(claves)}
    lista["canciones"].sort(key=lambda c: puesto.get(c["clave"], len(puesto)))
    _guarda(listas)
