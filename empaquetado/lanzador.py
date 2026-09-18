"""Punto de entrada del .app: levanta el servidor y abre el navegador."""

import multiprocessing
import sys

from vinilo.api import run

if __name__ == "__main__":
    # Sin esto, cualquier subproceso relanzaria la app entera al congelarla.
    multiprocessing.freeze_support()
    try:
        run(abrir=True)
    except Exception as error:
        # Dentro del .app no hay terminal: al menos que se vea en la Consola.
        print(f"MegaMusic no pudo arrancar: {error}", file=sys.stderr)
        raise
