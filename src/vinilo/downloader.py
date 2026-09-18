"""Descarga el audio y lo convierte a MP3 con el ffmpeg bundleado."""

from __future__ import annotations

from pathlib import Path
from typing import Callable

from yt_dlp import YoutubeDL

from . import config


def download_audio(
    url: str,
    tmp_dir: Path,
    quality: str = config.DEFAULT_QUALITY,
    on_progress: Callable[[dict], None] | None = None,
) -> dict:
    """Deja un MP3 en `tmp_dir` y devuelve el info dict con `filepath` resuelto."""
    ffmpeg = config.require_ffmpeg()

    options: dict = {
        # Preferimos https: los formatos HLS (m3u8) que YouTube ofrece en
        # algunos videos dan 403 con mucha mas frecuencia.
        "format": "bestaudio[protocol^=https]/bestaudio/best",
        "outtmpl": str(Path(tmp_dir) / "%(id)s.%(ext)s"),
        "ffmpeg_location": str(ffmpeg),
        "postprocessors": [{
            "key": "FFmpegExtractAudio",
            "preferredcodec": "mp3",
            "preferredquality": str(quality),
        }],
        # La lista ya la expandio el resolver: aqui siempre es un video suelto.
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "retries": 3,
        "fragment_retries": 3,
        "extractor_retries": 3,
    }
    if on_progress:
        # Ambos hooks son sincronos y corren en este thread, no en el event loop.
        options["progress_hooks"] = [on_progress]
        options["postprocessor_hooks"] = [on_progress]

    with YoutubeDL(options) as ydl:
        info = ydl.extract_info(url, download=True)

    info["filepath"] = _final_path(info, tmp_dir)
    return info


def _final_path(info: dict, tmp_dir: Path) -> str:
    """Tras el postprocesado la ruta real vive en `requested_downloads`."""
    for download in info.get("requested_downloads") or []:
        path = download.get("filepath") or download.get("_filename")
        if path and Path(path).is_file():
            return path
    # Plan B: el postprocesador solo cambia la extension.
    candidate = Path(tmp_dir) / f"{info.get('id')}.mp3"
    if candidate.is_file():
        return str(candidate)
    raise FileNotFoundError(f"No encuentro el MP3 resultante en {tmp_dir}")
