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

from . import config, metadata, naming, tagger
from .downloader import download_audio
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


def _autofill(info: dict, track: dict, notes: list[str]) -> dict:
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


def _place(temp_path: Path, dest: Path, tags: dict, template: str, notes: list[str]) -> Path:
    """Mueve el MP3 al destino. Si la ruta con carpetas no se puede crear,
    cae a un fichero plano en la raiz; y si tampoco, lo deja donde este.

    Lo que nunca hace es lanzar: en este punto el MP3 ya existe y perderlo de
    vista seria el peor resultado posible.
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
            return final
        except Exception as error:
            notes.append(f"ruta descartada ({type(error).__name__}: {error})")
    notes.append("no se pudo mover: el MP3 se queda en la carpeta temporal")
    return temp_path


def process(track: dict, dest: Path, quality: str, template: str) -> tuple[Path, list[str]]:
    """Etapas 2 a 5 para un unico track.

    Solo la descarga puede dar un track por perdido. En cuanto el MP3 existe,
    ningun problema de metadatos impide que acabe en el destino: los tags y la
    ruta ordenada son mejoras, no requisitos.
    """
    tmp = config.tmp_dir(dest)
    notes: list[str] = []

    # 2 - descargar (y 3 - convertir, que hace el postprocesador de yt-dlp)
    info = download_audio(track["url"], tmp, quality=quality, on_progress=Progress())
    temp_path = Path(info["filepath"])

    # 4 - etiquetar
    tags = _autofill(info, track, notes)
    artwork = tagger.fetch_artwork(tags.get("thumbnail"))
    try:
        written, problems = tagger.write_tags(temp_path, tags, artwork)
    except Exception as error:  # red de seguridad: write_tags ya no deberia lanzar
        written, problems = 0, [f"{type(error).__name__}: {error}"]
    notes.extend(f"tag {problem}" for problem in problems)
    art_note = f", caratula {_human_bytes(len(artwork))}" if artwork else ", sin caratula"
    print(f"    {written} frames ID3v2.4{art_note}")

    # 5 - colocar
    return _place(temp_path, dest, tags, template, notes), notes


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
    kind, source_title, tracks = resolve(args.url)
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
            final, notes = process(track, dest, args.quality, args.template)
        except Exception as error:  # una caida no debe tumbar la cola entera
            print(f"    fallo: {type(error).__name__}: {error}")
            failed.append((track["title"], str(error)))
            continue
        done.append(final)
        for note in notes:
            warned.append((track["title"], note))
            print(f"    aviso: {note}")
        print(f"    -> {final}\n")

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
