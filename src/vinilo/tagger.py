"""Escribe los frames ID3v2.4 que lee Musica/iTunes."""

from __future__ import annotations

import io
import urllib.request
from pathlib import Path

from mutagen.id3 import (
    APIC, COMM, GRP1, ID3, ID3NoHeaderError, TALB, TBPM, TCMP, TCOM, TCON,
    TDRC, TIT2, TPE1, TPE2, TPOS, TRCK, TSO2, TSOP, TSOT,
)

ART_SIZE = 600
_UTF8 = 3  # encoding=3 en ID3v2.4


def fetch_artwork(url: str | None, timeout: int = 20) -> bytes | None:
    """Descarga la miniatura y la deja cuadrada. Nunca lanza: la caratula es opcional."""
    if not url:
        return None
    try:
        with urllib.request.urlopen(url, timeout=timeout) as response:
            raw = response.read()
    except Exception:
        return None
    return square_jpeg(raw)


def square_jpeg(raw: bytes, size: int = ART_SIZE) -> bytes | None:
    """Recorta al cuadrado central: las miniaturas de YouTube son 16:9."""
    from PIL import Image

    try:
        image = Image.open(io.BytesIO(raw))
        image.load()
    except Exception:
        return None
    image = image.convert("RGB")
    width, height = image.size
    side = min(width, height)
    left, top = (width - side) // 2, (height - side) // 2
    image = image.crop((left, top, left + side, top + side))
    if side != size:
        image = image.resize((size, size), Image.LANCZOS)
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=88, optimize=True)
    return buffer.getvalue()


def _int(value: object) -> int | None:
    """int() tolerante: los campos numericos llegan a veces como texto libre."""
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return None


def _pair(number: object, total: object) -> str | None:
    """`3/12` cuando se conoce el total, `3` si no."""
    count = _int(number)
    if not count:
        return None
    of = _int(total)
    return f"{count}/{of}" if of else str(count)


def write_tags(path: Path, tags: dict, artwork: bytes | None = None) -> tuple[int, list[str]]:
    """Escribe los frames indicados y devuelve (cuantos, cuales fallaron).

    No lanza nunca por culpa de un valor raro: un tag imposible de escribir
    vale mucho menos que el MP3, asi que se salta el frame y se sigue. Los
    nombres devueltos son los que la interfaz tendra que dejar corregir.
    """
    problems: list[str] = []
    try:
        id3 = ID3(path)
    except ID3NoHeaderError:
        id3 = ID3()
    except Exception:  # cabecera corrupta: se reescribe desde cero
        id3 = ID3()
        problems.append("ID3 ilegible")

    frames = [
        (TIT2, tags.get("title")),
        (TPE1, tags.get("artist")),
        (TPE2, tags.get("album_artist")),
        (TALB, tags.get("album")),
        (TCOM, tags.get("composer")),
        (TCON, tags.get("genre")),
        (TDRC, tags.get("year")),
        (GRP1, tags.get("grouping")),
        (TBPM, tags.get("bpm")),
        (TRCK, _pair(tags.get("track_no"), tags.get("track_total"))),
        (TPOS, _pair(tags.get("disc_no"), tags.get("disc_total"))),
        # Campos de ordenacion: extensiones de Apple, pero iTunes las respeta.
        (TSOT, tags.get("sort_title")),
        (TSOP, tags.get("sort_artist")),
        (TSO2, tags.get("sort_album_artist")),
    ]
    for frame_class, value in frames:
        if value in (None, "", []):
            continue
        name = frame_class.__name__
        try:
            id3.setall(name, [frame_class(encoding=_UTF8, text=[str(value)])])
        except Exception:
            # TDRC rechaza fechas con formato imposible, TBPM texto no numerico.
            problems.append(name)

    try:
        if tags.get("compilation"):
            id3.setall("TCMP", [TCMP(encoding=_UTF8, text=["1"])])
        if tags.get("comment"):
            id3.setall("COMM", [COMM(encoding=_UTF8, lang="spa", desc="", text=[str(tags["comment"])])])
    except Exception:
        problems.append("COMM")
    if artwork:
        try:
            id3.setall("APIC", [APIC(encoding=_UTF8, mime="image/jpeg", type=3, desc="Cover", data=artwork)])
        except Exception:
            problems.append("APIC")

    try:
        id3.save(path, v2_version=4)
    except Exception as error:
        # El MP3 se queda sin tags, pero se queda: la interfaz los pondra luego.
        return 0, problems + [f"no se pudo guardar: {error}"]
    return len(id3), problems


def read_tags(path: Path) -> dict:
    """Lectura inversa, para que el editor muestre lo que hay en disco."""
    try:
        id3 = ID3(path)
    except (ID3NoHeaderError, FileNotFoundError):
        return {}

    def text(frame_id: str) -> str:
        frame = id3.get(frame_id)
        return str(frame.text[0]) if frame and frame.text else ""

    def split_pair(frame_id: str) -> tuple[int | None, int | None]:
        raw = text(frame_id)
        if not raw:
            return None, None
        number, _, total = raw.partition("/")
        return (int(number) if number.isdigit() else None, int(total) if total.isdigit() else None)

    track_no, track_total = split_pair("TRCK")
    disc_no, disc_total = split_pair("TPOS")
    pictures = id3.getall("APIC")
    comments = id3.getall("COMM")
    return {
        "title": text("TIT2"), "artist": text("TPE1"), "album_artist": text("TPE2"),
        "album": text("TALB"), "composer": text("TCOM"), "genre": text("TCON"),
        "year": text("TDRC"), "grouping": text("GRP1"), "bpm": text("TBPM"),
        "track_no": track_no, "track_total": track_total,
        "disc_no": disc_no, "disc_total": disc_total,
        "sort_title": text("TSOT"), "sort_artist": text("TSOP"),
        "sort_album_artist": text("TSO2"),
        "compilation": text("TCMP") == "1",
        "comment": str(comments[0].text[0]) if comments and comments[0].text else "",
        "has_artwork": bool(pictures),
        "artwork_bytes": len(pictures[0].data) if pictures else 0,
    }


def read_artwork(path: Path) -> bytes | None:
    """Los bytes de la caratula embebida, si la hay."""
    try:
        pictures = ID3(path).getall("APIC")
    except Exception:
        return None
    return pictures[0].data if pictures else None
