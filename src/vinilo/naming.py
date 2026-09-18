"""Convierte un juego de tags en una ruta de fichero valida en macOS."""

from __future__ import annotations

import re
import unicodedata
from pathlib import Path

# En APFS solo `/` y NUL son ilegales de verdad, pero `:` es el separador
# historico del Finder y aparece mal en Musica.
_ILLEGAL = re.compile(r"[/:\x00-\x1f]")
_SPACES = re.compile(r"\s+")

# El fichero va suelto en la carpeta elegida: sin arbol de artista y album.
# El numero de pista sigue en los tags ID3, que es de donde lo lee Musica.
DEFAULT_TEMPLATE = "{title}"
# 255 bytes es el limite duro por componente en APFS. Dejamos aire para el
# sufijo de desambiguacion y la extension: " (999).mp3" son 10 bytes.
MAX_COMPONENT = 200


def sanitize(value: object, limit: int = MAX_COMPONENT) -> str:
    # NFC importa: macOS devuelve NFD al listar directorios, y sin normalizar
    # los acentos se duplican al comparar rutas.
    text = unicodedata.normalize("NFC", str(value or ""))
    text = _ILLEGAL.sub("-", text)
    text = _SPACES.sub(" ", text).strip(" .")
    text = _clip_bytes(text, limit)
    return text or "Sin titulo"


def _clip_bytes(text: str, limit: int) -> str:
    """Recorta a `limit` bytes UTF-8, no a `limit` caracteres.

    El limite de APFS es en bytes: 120 caracteres japoneses o con emoji son
    360 bytes y el sistema rechaza el nombre. `errors="ignore"` descarta el
    caracter partido por el corte.
    """
    encoded = text.encode("utf-8")
    if len(encoded) <= limit:
        return text
    return encoded[:limit].decode("utf-8", "ignore").rstrip(" .-")


class _Fields(dict):
    """Un campo que la plantilla pida y no exista se queda en blanco, no revienta."""

    def __missing__(self, key: str) -> str:
        return ""


def build_path(
    dest_root: Path | str,
    tags: dict,
    template: str = DEFAULT_TEMPLATE,
    ext: str = "mp3",
) -> Path:
    """Renderiza la plantilla y sanea cada componente por separado."""
    track = tags.get("track_no")
    artist = tags.get("artist") or "Artista desconocido"
    fields = {
        "title": sanitize(tags.get("title")),
        "artist": sanitize(artist),
        "album_artist": sanitize(tags.get("album_artist") or artist),
        "album": sanitize(tags.get("album") or "Sin album"),
        "genre": sanitize(tags.get("genre") or "Sin genero"),
        "year": sanitize(tags.get("year") or ""),
        # Prefijo vacio cuando no se conoce la pista, para no dejar un "00 " suelto.
        "track_prefix": f"{int(track):02d} " if track else "",
    }
    try:
        rendered = template.format_map(_Fields(fields))
    except (ValueError, IndexError, AttributeError):
        # Plantilla mal escrita por el usuario: no es motivo para perder el MP3.
        rendered = DEFAULT_TEMPLATE.format_map(_Fields(fields))

    parts = [sanitize(part) for part in rendered.split("/") if part.strip()]
    if not parts:
        parts = [sanitize(fields["title"])]
    *folders, stem = parts
    return Path(dest_root, *folders, f"{stem}.{ext}")


def flat_path(dest_root: Path | str, tags: dict, ext: str = "mp3") -> Path:
    """Ruta de ultimo recurso: un solo fichero en la raiz del destino.

    Se usa cuando la ruta con carpetas no se puede crear (nombre demasiado
    largo, permisos, disco raro). Siempre preferible a quedarse sin fichero.
    """
    stem = sanitize(tags.get("title"))
    artist = sanitize(tags.get("artist"))
    if artist and artist != "Sin titulo":
        stem = _clip_bytes(f"{artist} - {stem}", MAX_COMPONENT)
    return Path(dest_root, f"{stem}.{ext}")


def unique_path(path: Path) -> Path:
    """Evita sobrescribir: `tema.mp3` -> `tema (2).mp3`."""
    if not path.exists():
        return path
    for n in range(2, 1000):
        candidate = path.with_name(f"{path.stem} ({n}){path.suffix}")
        if not candidate.exists():
            return candidate
    raise RuntimeError(f"Demasiadas colisiones para {path}")
