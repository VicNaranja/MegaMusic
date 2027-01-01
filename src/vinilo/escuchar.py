"""Por donde va cada video largo, y los que se guardan para luego.

Vive en el Mac y no en cada aparato: lo que se deja a medias en uno se sigue en
el otro. Lo ultimo que se ha oido, o guardado, va lo primero.
"""

from __future__ import annotations

import json
import os
import time

from . import config, listas

FICHERO = config.SUPPORT_DIR / "para-escuchar.json"
MAXIMO = 200
# Abrir algo y cerrarlo enseguida no es dejarlo a medias.
EMPEZADO = 30
# Los ultimos segundos son despedida: se da por oido y sale de la lista.
FINAL = 60


def todo() -> list[dict]:
    try:
        return json.loads(FICHERO.read_text())
    except FileNotFoundError:
        return []
    except ValueError:
        # Ilegible: se aparta en vez de dejar que el proximo guardado lo pise.
        os.replace(FICHERO, FICHERO.with_name(f"para-escuchar-roto-{int(time.time())}.json"))
        return []


def _saca(todos: list[dict], clave: str) -> dict | None:
    for i, uno in enumerate(todos):
        if uno["clave"] == clave:
            return todos.pop(i)
    return None


def _pone(todos: list[dict], uno: dict) -> None:
    listas._escribe(FICHERO, [uno, *todos][:MAXIMO])


def apunta(cancion: dict, t: float, cuando: float) -> None:
    """Va por el segundo `t`. `cuando` lo dice quien la oye: un apunte que llega
    tarde, porque el movil se quedo sin wifi, no pisa otro mas nuevo."""
    todos = todo()
    antes = _saca(todos, cancion["clave"])
    if antes and antes["cuando"] > cuando:
        return
    total = cancion.get("duracion") or 0
    if total and t >= total - FINAL:
        if antes:
            listas._escribe(FICHERO, todos)
        return
    if not antes and t < EMPEZADO:
        return
    _pone(todos, {**cancion, "t": round(t), "cuando": min(cuando, time.time()),
                  "guardado": bool(antes and antes["guardado"])})


def guarda(cancion: dict) -> None:
    todos = todo()
    antes = _saca(todos, cancion["clave"])
    _pone(todos, {**cancion, "t": antes["t"] if antes else 0,
                  "cuando": time.time(), "guardado": True})


def quita(claves: list[str]) -> None:
    listas._escribe(FICHERO, [u for u in todo() if u["clave"] not in claves])
