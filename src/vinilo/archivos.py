"""Donde esta en el disco cada cancion que vino de la app Musica.

Sirve de respaldo: si YouTube falla o han quitado el video, suena el fichero del
usuario, y las que no estan en YouTube suenan siempre de ahi.

Las rutas viven aparte y no en `listas.json` a proposito: las listas tambien las
escribe el movil, y este fichero no lo escribe nadie por la red. Asi por mucho que
pidan solo se pueden leer las canciones apuntadas aqui.
"""

from __future__ import annotations

import json
from pathlib import Path

from . import config

FICHERO = config.SUPPORT_DIR / "archivos.json"   # {clave de la cancion: ruta}


def de(clave: str) -> Path | None:
    """El fichero de esa cancion, si se sabe cual es y sigue en su sitio."""
    try:
        ruta = json.loads(FICHERO.read_text()).get(clave)
        return Path(ruta) if ruta and Path(ruta).is_file() else None
    except (OSError, ValueError, AttributeError):
        return None
