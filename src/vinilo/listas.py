"""Las listas de canciones del usuario, para el modo Live.

Guardan la referencia a cada cancion, no el audio. Viven en un JSON junto a los
ajustes y no en el navegador: la ventana nativa olvida su almacenamiento al
cerrarse, y estas listas son lo unico de Live que no se puede volver a buscar.

Por eso aqui, al reves que en el resto de la casa, no poder escribir es un
error que se cuenta: dar por guardado algo que no lo esta seria peor.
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


def crea(nombre: str, canciones: list[dict]) -> dict:
    listas = todas()
    lista = {"id": uuid.uuid4().hex[:12], "nombre": _nombre(nombre), "canciones": []}
    _mete(lista, canciones)
    listas.append(lista)
    _guarda(listas)
    return lista


def renombra(lista_id: str, nombre: str) -> None:
    listas = todas()
    _busca(listas, lista_id)["nombre"] = _nombre(nombre)
    _guarda(listas)


def borra(lista_id: str) -> None:
    listas = todas()
    listas.remove(_busca(listas, lista_id))
    _guarda(listas)


def _mete(lista: dict, canciones: list[dict]) -> int:
    """Anade las que no estuvieran ya. Devuelve cuantas han entrado."""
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


def ordena(lista_id: str, claves: list[str]) -> None:
    """Pone las canciones en ese orden. Las que no se nombren van al final."""
    listas = todas()
    lista = _busca(listas, lista_id)
    puesto = {clave: i for i, clave in enumerate(claves)}
    lista["canciones"].sort(key=lambda c: puesto.get(c["clave"], len(puesto)))
    _guarda(listas)
