"""Autorrelleno de tags a partir de lo que devuelve yt-dlp."""

from __future__ import annotations

import re

# Ruido habitual entre parentesis o corchetes en los titulos de YouTube.
_NOISE = re.compile(
    r"""\s*[\(\[]\s*
        (?: official (?: \s* music \s* video | \s* video | \s* audio | \s* visualizer )?
          | video \s* oficial | audio \s* oficial | en \s* vivo
          | lyrics? (?: \s* video )? | letras? | con \s* letra
          | audio | hd | hq | 4k | 8k | remaster (?: ed )? (?: \s* \d{4} )?
          | full \s* album | visualizer | m/?v
        )
        \s*[\)\]]""",
    re.IGNORECASE | re.VERBOSE,
)
_TRAILING = re.compile(r"\s*[-–—|]\s*(?:official\s*(?:video|audio)|lyrics?|video\s*oficial)\s*$", re.I)
_LEADING_NUM = re.compile(r"^\s*\d{1,2}\s*[.\-)]\s+")
_SPLIT = re.compile(r"\s+[-–—]\s+")
_TOPIC = re.compile(r"\s*-\s*Topic$")


def clean_title(raw: str) -> str:
    text = _NOISE.sub("", raw or "")
    text = _TRAILING.sub("", text)
    text = _LEADING_NUM.sub("", text)
    return re.sub(r"\s+", " ", text).strip(" -–—|")


def _year(info: dict) -> str:
    for key in ("release_year", "release_date", "upload_date"):
        value = str(info.get(key) or "")
        if len(value) >= 4 and value[:4].isdigit():
            return value[:4]
    return ""


def autofill(info: dict) -> dict:
    """Prefiere los metadatos limpios de YouTube Music; si no hay, parte el titulo.

    yt-dlp rellena `track`/`artist`/`album` solo en videos que vienen de
    YouTube Music. Cuando estan, el resultado es practicamente perfecto.
    """
    raw_title = info.get("title") or ""
    uploader = _TOPIC.sub("", info.get("uploader") or info.get("channel") or "").strip()

    track = (info.get("track") or "").strip()
    artist = (info.get("artist") or info.get("creator") or "").strip()

    if track and artist:
        title, artist = track, artist.split(",")[0].strip()
    else:
        cleaned = clean_title(raw_title)
        pieces = _SPLIT.split(cleaned, maxsplit=1)
        if len(pieces) == 2 and all(p.strip() for p in pieces):
            artist, title = pieces[0].strip(), pieces[1].strip()
        else:
            title, artist = cleaned or raw_title, artist or uploader

    album = (info.get("album") or "").strip()
    return {
        "title": title,
        "artist": artist or uploader or "Artista desconocido",
        "album_artist": (info.get("album_artist") or "").strip() or artist or uploader,
        # Sin album, agrupar por artista da mejores carpetas que un "Sin album".
        "album": album or f"{artist or uploader} - Individuales".strip(" -"),
        "genre": (info.get("genre") or "").strip(),
        "year": _year(info),
        "track_no": info.get("playlist_index"),
        "track_total": info.get("playlist_count"),
        "disc_no": None,
        "disc_total": None,
        "composer": "",
        "grouping": "",
        "bpm": None,
        "compilation": False,
        # Procedencia: util para volver al original desde Musica.
        "comment": info.get("webpage_url") or info.get("original_url") or "",
        "duration": info.get("duration"),
        "thumbnail": info.get("thumbnail"),
    }
