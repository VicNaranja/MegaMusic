"""El trayecto de un track: descargar, convertir, etiquetar y colocar.

Lo comparten la CLI y el backend a proposito: la interfaz no debe poder
comportarse distinto de lo que ya esta probado en la linea de comandos.

Regla de la casa: solo la descarga puede dar un track por perdido. En cuanto
el MP3 existe, ningun problema de metadatos impide que llegue al destino.
"""

from __future__ import annotations

import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

from . import config, metadata, naming, tagger
from .downloader import download_audio


@dataclass
class Result:
    """Lo que quedo de un track ya procesado."""

    path: Path
    tags: dict
    frames: int = 0
    artwork_bytes: int = 0
    notes: list[str] = field(default_factory=list)
    # False cuando no se pudo mover y el MP3 sigue en la carpeta temporal.
    placed: bool = True


def autofill(info: dict, track: dict, notes: list[str]) -> dict:
    """Tags automaticos, con un minimo garantizado si el autorrelleno falla."""
    # yt-dlp trae estas claves puestas a None cuando `noplaylist` corta la lista,
    # asi que setdefault no las rellenaria: hay que mirar el valor, no la clave.
    if not info.get("playlist_index"):
        info["playlist_index"] = track.get("position")
    if not info.get("playlist_count"):
        info["playlist_count"] = track.get("playlist_count")
    try:
        return metadata.autofill(info)
    except Exception as error:
        notes.append(f"autorrelleno fallido ({type(error).__name__}), tags minimos")
        return {
            "title": info.get("title") or track.get("title") or info.get("id") or "Sin titulo",
            "artist": info.get("uploader") or "Artista desconocido",
            "thumbnail": info.get("thumbnail"),
        }


def place(temp_path: Path, dest: Path, tags: dict, template: str, notes: list[str]) -> tuple[Path, bool]:
    """Mueve el MP3 al destino probando tres rutas en cascada.

    Nunca lanza: en este punto el MP3 ya existe y perderlo de vista seria el
    peor resultado posible. Devuelve (ruta, si_se_movio).
    """
    for candidate in (
        lambda: naming.build_path(dest, tags, template=template),
        lambda: naming.flat_path(dest, tags),
        lambda: Path(dest, f"{temp_path.stem}.mp3"),
    ):
        try:
            final = naming.unique_path(candidate())
            final.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(temp_path), str(final))
            return final, True
        except Exception as error:
            notes.append(f"ruta descartada ({type(error).__name__}: {error})")
    notes.append("no se pudo mover: el MP3 se queda en la carpeta temporal")
    return temp_path, False


def process(
    track: dict,
    dest: Path,
    quality: str = config.DEFAULT_QUALITY,
    template: str = naming.DEFAULT_TEMPLATE,
    on_progress: Callable[[dict], None] | None = None,
) -> Result:
    """Etapas 2 a 5 para un unico track. Bloqueante: llamar en un hilo."""
    tmp = config.tmp_dir(dest)
    notes: list[str] = []

    # 2 - descargar (y 3 - convertir, que hace el postprocesador de yt-dlp)
    info = download_audio(track["url"], tmp, quality=quality, on_progress=on_progress)
    temp_path = Path(info["filepath"])

    # 4 - etiquetar
    tags = autofill(info, track, notes)
    artwork = tagger.fetch_artwork(tags.get("thumbnail"))
    try:
        frames, problems = tagger.write_tags(temp_path, tags, artwork)
    except Exception as error:  # red de seguridad: write_tags ya no deberia lanzar
        frames, problems = 0, [f"{type(error).__name__}: {error}"]
    notes.extend(f"tag {problem}" for problem in problems)

    # 5 - colocar
    final, placed = place(temp_path, dest, tags, template, notes)
    return Result(
        path=final,
        tags=tags,
        frames=frames,
        artwork_bytes=len(artwork) if artwork else 0,
        notes=notes,
        placed=placed,
    )
