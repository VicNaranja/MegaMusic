"""Rutas y ajustes por defecto. Unico modulo que sabe donde vive ffmpeg."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote, urlparse

APP_NAME = "MegaMusic"
APP_NAME_ANTERIOR = "Vinilo"  # para no perder los ajustes al renombrar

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
    """Falla temprano y con un mensaje util si falta el binario.

    ffprobe no se exige: yt-dlp se apana sin el para lo que hacemos aqui, y son
    49 MB que no merece la pena arrastrar dentro del .app.
    """
    directory = ffmpeg_dir()
    if not (directory / "ffmpeg").is_file():
        raise RuntimeError(
            f"Falta ffmpeg en {directory}.\n"
            "Descarga el build arm64 de osxexperts.net y colocalo ahi."
        )
    return directory


PAPELERA = Path.home() / ".Trash"


def a_la_papelera(fichero: Path) -> Path:
    """Manda un fichero a la papelera del usuario y devuelve donde ha quedado.

    A la papelera y no borrado: equivocarse al borrar es facil, y recuperarlo
    tiene que estar a un clic. Se hace moviendo a mano en vez de pidiendoselo al
    Finder por AppleScript, que exigiria permiso de automatizacion.
    """
    PAPELERA.mkdir(parents=True, exist_ok=True)
    destino = PAPELERA / fichero.name
    if destino.exists():
        # En la papelera ya puede haber uno igual de otra vez.
        raiz, sufijo = destino.stem, destino.suffix
        for n in range(2, 1000):
            destino = PAPELERA / f"{raiz} ({n}){sufijo}"
            if not destino.exists():
                break
    # move y no rename: el fichero puede estar en otro volumen.
    shutil.move(str(fichero), str(destino))
    return destino


def tmp_dir(dest: Path) -> Path:
    """Temporales en la misma particion que el destino: el movimiento final es un rename."""
    path = Path(dest) / TMP_DIRNAME
    path.mkdir(parents=True, exist_ok=True)
    return path


SETTINGS_FILE = SUPPORT_DIR / "settings.json"
SETTINGS_ANTERIOR = Path.home() / "Library" / "Application Support" / APP_NAME_ANTERIOR / "settings.json"

# Donde Musica vigila para importar solo lo que aparezca. El nombre cambia con
# la version y el idioma, asi que se prueban todos los sitios conocidos.
AUTOADD_CANDIDATOS = (
    "Music/Music/Media.localized/Automatically Add to Music.localized",
    "Music/Music/Media.localized/Automatically Add to Music",
    "Music/iTunes/iTunes Media/Automatically Add to iTunes.localized",
    "Music/iTunes/iTunes Media/Automatically Add to iTunes",
)
AUTOADD_POR_DEFECTO = "Music/Music/Media.localized/Automatically Add to Music.localized"


def carpeta_multimedia() -> Path | None:
    """La carpeta multimedia que Musica tiene configurada, sea cual sea.

    Es la fuente de verdad y no tiene por que estar en ~/Music: se puede mover
    a otro disco desde los ajustes de Musica, y entonces adivinar rutas falla.
    """
    try:
        salida = subprocess.run(
            ["defaults", "read", "com.apple.Music", "media-folder-url"],
            capture_output=True, text=True, timeout=10,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    url = salida.stdout.strip()
    if salida.returncode != 0 or not url.startswith("file://"):
        return None
    camino = Path(unquote(urlparse(url).path))
    return camino if camino.is_dir() else None


def detecta_autoadd() -> str:
    """Busca la carpeta de auto-anadir. Devuelve "" si no aparece por ningun lado."""
    multimedia = carpeta_multimedia()
    if multimedia:
        for hijo in multimedia.iterdir():
            nombre = hijo.name.lower()
            if hijo.is_dir() and ("automatically add" in nombre or "automáticamente" in nombre):
                return str(hijo)

    for relativa in AUTOADD_CANDIDATOS:
        camino = Path.home() / relativa
        if camino.is_dir():
            return str(camino)
    # Puede estar traducida: en un sistema en espanol se llama de otra forma.
    for media in (Path.home() / "Music").glob("*/Media.localized"):
        for hijo in media.iterdir():
            nombre = hijo.name.lower()
            if hijo.is_dir() and ("automatically add" in nombre or "automáticamente" in nombre):
                return str(hijo)
    return ""


def sugerencia_autoadd() -> str:
    """Donde crearla si no existe: dentro de la carpeta multimedia real."""
    multimedia = carpeta_multimedia()
    raiz = multimedia if multimedia else Path.home() / "Music" / "Music" / "Media.localized"
    return str(raiz / "Automatically Add to Music.localized")


def load_settings() -> dict:
    """Ajustes guardados, con los valores por defecto rellenados.

    No toca discos externos: lo unico que hace es leer el JSON. La deteccion de
    la carpeta de Musica solo corre la primerisima vez, cuando aun no hay nada
    guardado, y su resultado (aunque sea "") se persiste para no repetirla.
    """
    datos = {}
    for fichero in (SETTINGS_FILE, SETTINGS_ANTERIOR):
        try:
            datos = json.loads(fichero.read_text())
            break  # el del nombre viejo solo se mira si no hay uno nuevo
        except (OSError, ValueError):
            continue  # primera ejecucion o fichero corrupto: se parte de cero
    datos.setdefault("dest", str(DEFAULT_DEST))
    datos.setdefault("quality", DEFAULT_QUALITY)
    # Ojo: aqui NO se comprueba si la carpeta de Musica sigue existiendo. Esto
    # se llama al abrir la app, y mirar un disco externo hace que macOS pida
    # permiso en cada arranque. La carpeta se valida al moverla, que es cuando
    # de verdad importa y cuando el permiso tiene sentido para el usuario.
    if "itunes_dir" not in datos:
        datos["itunes_dir"] = detecta_autoadd()
    return datos


def asegura_detectada() -> dict:
    """Detecta la carpeta de Musica una sola vez y deja el resultado guardado."""
    datos = load_settings()
    if "itunes_dir" not in datos:
        datos = save_settings({"itunes_dir": detecta_autoadd()})
    return datos


def save_settings(cambios: dict) -> dict:
    """Guarda solo las claves conocidas y devuelve los ajustes completos."""
    datos = load_settings()
    for clave in ("dest", "quality", "itunes_dir",
                  "spotify_client_id", "spotify_client_secret"):
        if clave in cambios:
            datos[clave] = str(cambios[clave])
    for clave in ("seguir", "mix", "aleatorio", "movil", "video", "video_grande", "mi_disco",
                  "listas_abc", "listas_filas"):
        if clave in cambios:
            datos[clave] = bool(cambios[clave])
    if "letra" in cambios:
        datos["letra"] = float(cambios["letra"])
    if "calidad_tele" in cambios:
        datos["calidad_tele"] = int(cambios["calidad_tele"])
    if "velocidad" in cambios:
        datos["velocidad"] = float(cambios["velocidad"])
    if "anchos" in cambios:  # vacio: los de fabrica
        datos["anchos"] = {k: int(v) for k, v in cambios["anchos"].items() if k in ("izq", "der")}
    try:
        SUPPORT_DIR.mkdir(parents=True, exist_ok=True)
        SETTINGS_FILE.write_text(json.dumps(datos, indent=2, ensure_ascii=False))
    except OSError:
        pass  # no poder recordar el ajuste no debe romper la descarga
    return datos
