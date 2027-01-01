"""Lo que se sigue, para avisar cuando traiga algo nuevo: podcasts y canales.

Cada cosa va en su fichero, junto a las listas, y cada entrada lleva su `id` y lo
que haga falta para saber que se ha ensenado ya.
"""

from __future__ import annotations

import json
import os
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Callable

from . import config, listas

A_LA_VEZ = 8


class Seguidos:
    def __init__(self, nombre: str) -> None:
        self.fichero = config.SUPPORT_DIR / f"{nombre}.json"

    def todos(self) -> list[dict]:
        try:
            return json.loads(self.fichero.read_text())
        except FileNotFoundError:
            return []
        except ValueError:
            # Ilegible: se aparta en vez de dejar que el proximo guardado lo pise.
            os.replace(self.fichero, self.fichero.with_name(
                f"{self.fichero.stem}-roto-{int(time.time())}.json"))
            return []

    def uno(self, cual) -> dict | None:
        return next((s for s in self.todos() if s["id"] == cual), None)

    def pone(self, nuevo: dict) -> None:
        listas._escribe(self.fichero, [*(s for s in self.todos() if s["id"] != nuevo["id"]), nuevo])

    def quita(self, cual) -> None:
        listas._escribe(self.fichero, [s for s in self.todos() if s["id"] != cual])

    def cambia(self, cual, **campos) -> None:
        """Nada si ya no se sigue, o si ya estaba asi."""
        todos = self.todos()
        for uno in todos:
            if uno["id"] == cual and any(uno.get(k) != v for k, v in campos.items()):
                uno.update(campos)
                listas._escribe(self.fichero, todos)

    def mira(self, hace: Callable[[dict], dict]) -> list[dict]:
        """Cada uno con `nuevos` y `ultimo`, que los pone `hace`. Pregunta fuera,
        asi que va lejos del event loop, y no escribe nada."""
        def prueba(uno: dict) -> dict:
            try:
                return {**uno, **hace(uno)}
            except Exception:
                return {**uno, "nuevos": 0, "ultimo": 0}   # otro dia sera

        todos = self.todos()
        if not todos:
            return []
        with ThreadPoolExecutor(max_workers=A_LA_VEZ) as grupo:
            return list(grupo.map(prueba, todos))
