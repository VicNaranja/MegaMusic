"""Punto de entrada del .app: servidor en un hilo y ventana nativa en el principal.

La ventana es un WebView del sistema, asi que no se ve barra de direcciones ni
pestanas: por dentro sigue siendo la misma web local, por fuera es una app.
"""

import multiprocessing
import os
import sys
import threading

import webview
from Foundation import NSUserDefaults

from vinilo import api, config, tele

ANCHO, ALTO = 1280, 880
MINIMO = (360, 560)   # por debajo de 900 de ancho, Live se ve como en el movil


def _recuerda_ventana(window) -> None:
    """Deja que macOS guarde el tamano y el sitio de la ventana, y los repone.

    Antes de ensenarla, para que no se vea saltar. Lo lleva el sistema, que
    ademas la recoloca si la pantalla donde estaba ya no esta conectada.
    """
    window.native.setFrameUsingName_("principal")
    window.native.setFrameAutosaveName_("principal")


def main() -> int | None:
    puerto = api.puerto_libre()

    # uvicorn bloquea, y en macOS la ventana tiene que vivir en el hilo
    # principal, asi que el servidor se va a uno secundario. Daemon: cuando se
    # cierra la ventana no queda nada sujetando el proceso.
    threading.Thread(target=api.sirve, args=(puerto,), daemon=True).start()

    if not api.espera_a_escuchar(puerto):
        print("El servidor no llego a arrancar", file=sys.stderr)
        return 1

    ventana = webview.create_window(
        config.APP_NAME,
        f"http://127.0.0.1:{puerto}",
        width=ANCHO, height=ALTO, min_size=MINIMO,
        background_color="#0e0e11",  # evita el fogonazo blanco al abrir
    )
    ventana.events.before_show += _recuerda_ventana
    # Con Cmd+Q el proceso acaba ahi mismo: despues de start() ya no se llega.
    ventana.events.closing += tele.al_cerrar
    webview.start()  # bloquea hasta que se cierra la ventana
    _sal()


def _sal() -> None:
    """Acaba ya, sin que Python se desmonte antes.

    El servidor sigue vivo en su hilo: si uno de sus temporizadores salta con
    Python a medio desmontar, macOS avisa de que la app se ha cerrado
    inesperadamente. Con Cmd+Q tampoco se desmonta nada.
    """
    NSUserDefaults.standardUserDefaults().synchronize()   # el tamano de la ventana
    os._exit(0)


if __name__ == "__main__":
    # Sin esto, cualquier subproceso relanzaria la app entera al congelarla.
    multiprocessing.freeze_support()
    raise SystemExit(main())
