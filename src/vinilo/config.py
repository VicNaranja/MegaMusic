"""Rutas y ajustes por defecto. Unico modulo que sabe donde vive ffmpeg."""

from __future__ import annotations

import sys
from pathlib import Path

APP_NAME = "Vinilo"

PROJECT_ROOT = Path(__file__).resolve().parents[2]
SUPPORT_DIR = Path.home() / "Library" / "Application Support" / APP_NAME
DEFAULT_DEST = Path.home() / "Downloads"

TMP_DIRNAME = ".vinilo-tmp"
DEFAULT_QUALITY = "320"
DEFAULT_CONCURRENCY = 1  # secuencial: subir a 3 es cambiar este numero


def ffmpeg_dir() -> Path:
    """`Contents/Resources` dentro del .app; `vendor/` en desarrollo."""
    if getattr(sys, "frozen", False):
        return Path(sys._MEIPASS)  # type: ignore[attr-defined]
    return PROJECT_ROOT / "vendor"


def require_ffmpeg() -> Path:
    """Falla temprano y con un mensaje util si faltan los binarios."""
    directory = ffmpeg_dir()
    missing = [name for name in ("ffmpeg", "ffprobe") if not (directory / name).is_file()]
    if missing:
        raise RuntimeError(
            f"Falta {' y '.join(missing)} en {directory}.\n"
            "Descarga los builds arm64 de osxexperts.net y colocalos ahi."
        )
    return directory


def tmp_dir(dest: Path) -> Path:
    """Temporales en la misma particion que el destino: el movimiento final es un rename."""
    path = Path(dest) / TMP_DIRNAME
    path.mkdir(parents=True, exist_ok=True)
    return path
