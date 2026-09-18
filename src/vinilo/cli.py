"""Vertical fino: una URL -> MP3 etiquetados en disco. Sin interfaz.

Ejercita exactamente las cinco etapas que usara el backend, para despejar el
riesgo de integracion (yt-dlp + ffmpeg + mutagen) antes de tocar el frontend.
"""

from __future__ import annotations

import argparse
import shutil
import sys
import time
from pathlib import Path

from . import config, naming, pipeline
from .resolver import resolve

BAR_WIDTH = 28


def _human_bytes(value: object) -> str:
    try:
        size = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return "?"
    for unit in ("B", "KB", "MB", "GB"):
        if size < 1024:
            return f"{size:.0f}{unit}" if unit == "B" else f"{size:.1f}{unit}"
        size /= 1024
    return f"{size:.1f}TB"


def _bar(fraction: float) -> str:
    filled = max(0, min(BAR_WIDTH, round(fraction * BAR_WIDTH)))
    return "█" * filled + "░" * (BAR_WIDTH - filled)


class Progress:
    """Pinta el progreso en una sola linea, limitado a 4 Hz.

    El throttle no es cosmetico: yt-dlp emite cientos de eventos por segundo y
    el backend tendra que aplicar exactamente el mismo limite antes de enviarlos
    por el WebSocket.
    """

    INTERVAL = 0.25

    def __init__(self) -> None:
        self._last = 0.0

    def __call__(self, event: dict) -> None:
        status = event.get("status")
        if status == "downloading":
            now = time.monotonic()
            if now - self._last < self.INTERVAL:
                return
            self._last = now
            done = event.get("downloaded_bytes") or 0
            total = event.get("total_bytes") or event.get("total_bytes_estimate") or 0
            fraction = (done / total) if total else 0.0
            speed = event.get("speed")
            speed_text = f"{_human_bytes(speed)}/s" if speed else "  --  "
            self._write(f"    {_bar(fraction)} {fraction*100:5.1f}%  {_human_bytes(done)}/{_human_bytes(total)}  {speed_text}")
        elif status == "finished":
            self._write(f"    {_bar(1.0)} 100.0%  descarga completa")
            print()
        elif status == "started":  # postprocessor_hooks
            self._write("    convirtiendo a MP3 con ffmpeg...")

    def _write(self, text: str) -> None:
        sys.stdout.write("\r\x1b[K" + text)
        sys.stdout.flush()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="vinilo",
        description="Descarga el audio de un video o lista de YouTube como MP3 etiquetado.",
    )
    parser.add_argument("url", help="URL de un video o de una lista")
    parser.add_argument("--dest", type=Path, default=config.DEFAULT_DEST,
                        help=f"carpeta de destino (por defecto {config.DEFAULT_DEST})")
    parser.add_argument("--quality", default=config.DEFAULT_QUALITY,
                        help="kbps para MP3, o 0-9 para VBR (0 = V0, ~245 kbps)")
    parser.add_argument("--template", default=naming.DEFAULT_TEMPLATE,
                        help=f"plantilla de ruta (por defecto {naming.DEFAULT_TEMPLATE!r})")
    parser.add_argument("--limit", type=int, default=0, help="procesar solo los N primeros")
    parser.add_argument("--mix", action="store_true",
                        help="expandir el mix automatico en vez de coger solo el video")
    args = parser.parse_args(argv)

    try:
        config.require_ffmpeg()
    except RuntimeError as error:
        print(f"error: {error}", file=sys.stderr)
        return 2

    dest: Path = args.dest.expanduser()
    dest.mkdir(parents=True, exist_ok=True)

    # 1 - resolver
    print(f"[1/5] resolviendo {args.url}")
    kind, source_title, tracks, aviso = resolve(args.url, todo=args.mix)
    if aviso == "mix":
        print("      (la URL traia un mix automatico; solo el video. --mix para la lista entera)")
    if args.limit:
        tracks = tracks[: args.limit]
    label = f"lista «{source_title}»" if kind == "playlist" else "video"
    print(f"      {label}: {len(tracks)} track(s)\n")

    done: list[Path] = []
    failed: list[tuple[str, str]] = []
    warned: list[tuple[str, str]] = []
    for track in tracks:
        head = f"[{track['position']}/{len(tracks)}]" if kind == "playlist" else "[2/5]"
        print(f"{head} {track['title']}")
        try:
            result = pipeline.process(track, dest, args.quality, args.template, Progress())
        except Exception as error:  # una caida no debe tumbar la cola entera
            print(f"    fallo: {type(error).__name__}: {error}")
            failed.append((track["title"], str(error)))
            continue
        art = f", caratula {_human_bytes(result.artwork_bytes)}" if result.artwork_bytes else ", sin caratula"
        print(f"    {result.frames} frames ID3v2.4{art}")
        done.append(result.path)
        for note in result.notes:
            warned.append((track["title"], note))
            print(f"    aviso: {note}")
        print(f"    -> {result.path}\n")

    # limpieza del temporal si quedo vacio
    tmp = dest / config.TMP_DIRNAME
    if tmp.is_dir() and not any(tmp.iterdir()):
        tmp.rmdir()

    print("=" * 60)
    print(f"{len(done)} correcto(s), {len(failed)} con error")
    for title, reason in failed:
        print(f"  x {title}: {reason}")
    if warned:
        print(f"{len(warned)} aviso(s): el MP3 esta en disco, la info puede estar incompleta")
        for title, note in warned:
            print(f"  ! {title}: {note}")
    return 1 if failed and not done else 0


if __name__ == "__main__":
    raise SystemExit(main())
