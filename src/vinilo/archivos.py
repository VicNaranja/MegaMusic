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

from mutagen import MutagenError
from mutagen.id3 import ID3

from . import config

FICHERO = config.SUPPORT_DIR / "archivos.json"   # {clave de la cancion: ruta}
# Para las que no llevan caratula dentro: otra del mismo disco que si la lleva.
HERMANAS = config.SUPPORT_DIR / "caratulas.json"


def de(clave: str, donde: Path = FICHERO) -> Path | None:
    """El fichero de esa cancion, si se sabe cual es y sigue en su sitio."""
    try:
        ruta = json.loads(donde.read_text()).get(clave)
        return Path(ruta) if ruta and Path(ruta).is_file() else None
    except (OSError, ValueError, AttributeError):
        return None


def caratula(clave: str) -> tuple[bytes, str] | None:
    """La imagen que lleva dentro ese MP3, o la de otra de su disco, y de que tipo es."""
    for fichero in (de(clave), de(clave, HERMANAS)):
        try:
            fotos = [f.data for f in ID3(fichero).getall("APIC") if f.data] if fichero else []
        except (OSError, MutagenError):
            continue
        if fotos:
            return fotos[0], "image/png" if fotos[0].startswith(b"\x89PNG") else "image/jpeg"
    return None
