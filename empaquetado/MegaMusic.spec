# -*- mode: python ; coding: utf-8 -*-
"""Receta del .app. Se construye con: make app (o pyinstaller empaquetado/MegaMusic.spec)"""

from pathlib import Path

from PyInstaller.utils.hooks import collect_submodules

RAIZ = Path(SPECPATH).parent

analisis = Analysis(
    [str(RAIZ / "empaquetado" / "lanzador.py")],
    pathex=[str(RAIZ / "src")],
    binaries=[
        # config.ffmpeg_dir() lo busca en la raiz de _MEIPASS al estar congelado.
        (str(RAIZ / "vendor" / "ffmpeg"), "."),
    ],
    datas=[
        # La interfaz entera: HTML, CSS, JS y la tipografia.
        (str(RAIZ / "src" / "vinilo" / "static"), "vinilo/static"),
    ],
    hiddenimports=[
        # uvicorn carga esto por nombre en tiempo de ejecucion, asi que el
        # analisis estatico de PyInstaller no lo ve venir.
        "uvicorn.logging",
        "uvicorn.loops.auto",
        "uvicorn.loops.asyncio",
        "uvicorn.protocols.http.auto",
        "uvicorn.protocols.http.h11_impl",
        "uvicorn.protocols.http.httptools_impl",
        "uvicorn.protocols.websockets.auto",
        "uvicorn.protocols.websockets.websockets_impl",
        "uvicorn.lifespan.on",
        "uvicorn.lifespan.off",
        # pywebview elige backend en tiempo de ejecucion.
        "webview.platforms.cocoa",
        # zeroconf, que busca el Chromecast, viene compilado: no se ve lo que importa.
        *collect_submodules("zeroconf"),
    ],
    hookspath=[],
    runtime_hooks=[],
    # Pesan y no se usan: yt-dlp y Pillow las arrastran por si acaso.
    excludes=["tkinter", "matplotlib", "numpy", "pytest", "setuptools"],
    noarchive=False,
)

pyz = PYZ(analisis.pure)

ejecutable = EXE(
    pyz,
    analisis.scripts,
    [],
    exclude_binaries=True,
    name="MegaMusic",
    debug=False,
    strip=False,
    upx=False,          # UPX rompe la firma en arm64
    console=False,      # sin ventana de terminal
    target_arch="arm64",
    codesign_identity=None,   # se firma ad-hoc despues, en el Makefile
    entitlements_file=None,
)

coleccion = COLLECT(
    ejecutable,
    analisis.binaries,
    analisis.datas,
    strip=False,
    upx=False,
    name="MegaMusic",
)

app = BUNDLE(
    coleccion,
    name="MegaMusic.app",
    icon=str(RAIZ / "empaquetado" / "MegaMusic.icns"),
    bundle_identifier="com.vic.megamusic",
    version="0.1.0",
    info_plist={
        "CFBundleName": "MegaMusic",
        "CFBundleDisplayName": "MegaMusic",
        "CFBundleShortVersionString": "0.1.0",
        "NSHighResolutionCapable": True,
        "LSMinimumSystemVersion": "12.0",
        # Para encontrar el Chromecast: macOS pregunta antes de dejar mirar la red de
        # casa, y sin esto ni pregunta.
        "NSLocalNetworkUsageDescription": "Para enviar la música al Chromecast.",
        "NSBonjourServices": ["_googlecast._tcp"],
        # Con ventana nativa vuelve a ser una app normal: sale en el Dock y el
        # rebote se acaba solo, porque ahora si hay una interfaz que registrar.
    },
)
