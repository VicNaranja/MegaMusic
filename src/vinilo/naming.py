"""Convierte un juego de tags en una ruta de fichero valida en macOS."""

from __future__ import annotations

import re
import unicodedata
from pathlib import Path

# En APFS solo `/` y NUL son ilegales de verdad, pero `:` es el separador
# historico del Finder y aparece mal en Musica.
_ILLEGAL = re.compile(r"[/:\x00-\x1f]")
_SPACES = re.compile(r"\s+")

DEFAULT_TEMPLATE = "{album_artist}/{album}/{track_prefix}{title}"
MAX_COMPONENT = 120  # holgado frente al limite de 255 bytes por componente


def sanitize(value: object, limit: int = MAX_COMPONENT) -> str:
    # NFC importa: macOS devuelve NFD al listar directorios, y sin normalizar
    # los acentos se duplican al comparar rutas.
    text = unicodedata.normalize("NFC", str(value or ""))
    text = _ILLEGAL.sub("-", text)
    text = _SPACES.sub(" ", text).strip(" .")
    if len(text) > limit:
        text = text[:limit].rstrip(" .-")
    return text or "Sin titulo"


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
    parts = [sanitize(part) for part in template.format_map(fields).split("/") if part.strip()]
    *folders, stem = parts
    return Path(dest_root, *folders, f"{stem}.{ext}")


def unique_path(path: Path) -> Path:
    """Evita sobrescribir: `tema.mp3` -> `tema (2).mp3`."""
    if not path.exists():
        return path
    for n in range(2, 1000):
        candidate = path.with_name(f"{path.stem} ({n}){path.suffix}")
        if not candidate.exists():
            return candidate
    raise RuntimeError(f"Demasiadas colisiones para {path}")
