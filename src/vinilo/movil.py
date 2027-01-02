"""Live en el movil, a traves de la wifi de casa o de Tailscale.

El servidor de siempre solo atiende al propio Mac, y asi tiene que seguir: puede
borrar ficheros y abrir carpetas. Para el movil se levanta otro aparte, apagado
de fabrica, que solo sabe buscar, sonar, llevar las listas y mandar a Musica.

Cada movil se da de alta escaneando un QR y recibe su propia llave, que va en la
direccion (`/d/<llave>/`) y no en una cookie: la app anadida a la pantalla de
inicio del iPhone no comparte las cookies de Safari, pero si recuerda la
direccion con la que se guardo.
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import ipaddress
import json
import os
import re
import secrets
import socket
import subprocess
import time
from pathlib import Path

import segno
import uvicorn
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, Response
from pydantic import BaseModel

from . import config, live

# Fijo: el icono del iPhone apunta a esta direccion y no puede ir cambiando.
PUERTO = 8770
STATIC = Path(__file__).parent / "static"
FICHERO = config.SUPPORT_DIR / "moviles.json"
VIDA_CODIGO = 600  # segundos que vale un QR

# Lo unico que se sirve sin llave: la interfaz, que es igual para todos.
ESTATICOS = {
    "movil.js": STATIC / "movil" / "movil.js",
    "movil.css": STATIC / "movil" / "movil.css",
    "comun.js": STATIC / "comun.js",
    "orbitron.woff2": STATIC / "fonts" / "orbitron.woff2",
    "icono-180.png": STATIC / "movil" / "icono-180.png",
}


# -- los dispositivos dados de alta -----------------------------------------

_codigos: dict[str, float] = {}  # codigo del QR -> cuando caduca
_visto: dict[str, float] = {}    # id -> ultima vez, solo en memoria


def _huella(llave: str) -> str:
    """En disco se guarda la huella: con el fichero no basta para entrar."""
    return hashlib.sha256(llave.encode()).hexdigest()


def dispositivos() -> list[dict]:
    try:
        return json.loads(FICHERO.read_text())
    except (OSError, ValueError):
        return []


def _guarda(lista: list[dict]) -> None:
    config.SUPPORT_DIR.mkdir(parents=True, exist_ok=True)
    nuevo = FICHERO.with_suffix(".tmp")
    nuevo.write_text(json.dumps(lista, ensure_ascii=False))
    nuevo.chmod(0o600)
    os.replace(nuevo, FICHERO)


def _codigo_vale(codigo: str) -> bool:
    ahora = time.time()
    for viejo in [c for c, caduca in _codigos.items() if caduca < ahora]:
        del _codigos[viejo]
    return codigo in _codigos


def _da_de_alta(nombre: str) -> str:
    llave = secrets.token_urlsafe(24)
    _guarda([*dispositivos(), {
        "id": secrets.token_hex(6), "nombre": nombre,
        "huella": _huella(llave), "alta": int(time.time()),
    }])
    return llave


def _quien(llave: str) -> dict | None:
    huella = _huella(llave)
    for d in dispositivos():
        if secrets.compare_digest(d["huella"], huella):
            _visto[d["id"]] = time.time()
            return d
    return None


def _con_llave(llave: str) -> None:
    if not _quien(llave):
        raise HTTPException(401, "Este móvil ya no está conectado. Escanea otra vez el QR en el Mac.")


# -- que el Mac no se duerma mientras el movil escucha -------------------------

_vela: subprocess.Popen | None = None
_vela_hasta = 0.0
VELA = 20 * 60


def _despierto() -> None:
    """Aplaza el reposo del Mac. Se renueva sola con cada cancion."""
    global _vela, _vela_hasta
    if time.time() < _vela_hasta - VELA / 2:
        return
    with contextlib.suppress(OSError):
        nueva = subprocess.Popen(["/usr/bin/caffeinate", "-i", "-t", str(VELA), "-w", str(os.getpid())])
        if _vela and _vela.poll() is None:
            _vela.terminate()
            _vela.wait()
        _vela, _vela_hasta = nueva, time.time() + VELA


def _a_dormir() -> None:
    global _vela, _vela_hasta
    if _vela and _vela.poll() is None:
        _vela.terminate()
        _vela.wait()
    _vela, _vela_hasta = None, 0.0


# -- lo que ve el movil ----------------------------------------------------------

def _pagina(titulo: str, cuerpo: str, codigo: int = 200) -> HTMLResponse:
    return HTMLResponse(f"""<!doctype html><html lang="es"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>MegaMusic</title><link rel="stylesheet" href="/estatico/movil.css">
<body class="suelta"><h1 class="logo">Mega<span>Music</span></h1>
<h2>{titulo}</h2>{cuerpo}</body></html>""", status_code=codigo)


def _nombre(request: Request) -> str:
    agente = request.headers.get("user-agent") or ""
    for pista, nombre in (("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android")):
        if pista in agente:
            return nombre
    return "Otro dispositivo"


def _version() -> str:
    """Cambia cuando cambia la interfaz del movil."""
    suma = hashlib.sha256()
    for fichero in (STATIC / "movil" / "index.html", *ESTATICOS.values()):
        suma.update(fichero.read_bytes())
    return suma.hexdigest()[:12]


class _Discreta:
    """Anade cabeceras a todo lo que sale, sin tocar el cuerpo.

    No es un `middleware("http")` porque esos se enredan cuando el movil corta un
    audio a medias, que es lo normal al cambiar de cancion.
    """

    def __init__(self, app, version: str) -> None:
        self.app = app
        self.version = version.encode()

    async def __call__(self, scope, receive, send) -> None:
        async def manda(mensaje):
            if mensaje["type"] == "http.response.start":
                mensaje["headers"] = [
                    *mensaje.get("headers", []),
                    # La llave va en la direccion: que no viaje con las caratulas.
                    (b"referrer-policy", b"no-referrer"),
                    (b"x-content-type-options", b"nosniff"),
                    (b"x-megamusic", self.version),
                ]
            await send(mensaje)

        await self.app(scope, receive, manda if scope["type"] == "http" else send)


def _crea_app() -> FastAPI:
    # Aqui y no arriba: `api` importa este modulo para ofrecer el boton. Global,
    # porque FastAPI resuelve los tipos de las rutas mirando en el modulo.
    global api
    from . import api, mando

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    version = _version()
    app.add_middleware(_Discreta, version=version)

    # El movil guarda la pagina y la abre de ahi: sin el Mac delante, una app de la
    # pantalla de inicio se quedaria en blanco. Lo usual seria un service worker,
    # pero exige https. De ponerse al dia se ocupa ella (`alDia` en movil.js).
    guardable = {"Cache-Control": "private, max-age=31536000"}
    portada = re.sub(r'"(/estatico/[^"]+)"', rf'"\1?v={version}"',
                     (STATIC / "movil" / "index.html").read_text(encoding="utf-8")
                     ).replace("<html ", f'<html data-version="{version}" ', 1)

    @app.get("/estatico/{nombre}")
    async def estatico(nombre: str, v: str = "") -> FileResponse:
        if nombre not in ESTATICOS:
            raise HTTPException(404)
        return FileResponse(ESTATICOS[nombre],
                            headers=guardable if v == version else {"Cache-Control": "no-cache"})

    @app.get("/")
    async def nadie() -> HTMLResponse:
        return _pagina("Falta conectar este móvil",
                       "<p>En el Mac, abre MegaMusic, entra en Ajustes (el engranaje) y escanea el QR.</p>", 401)

    # Ver la pagina no gasta el codigo; pulsar el boton, si. Asi una vista previa
    # del enlace no deja fuera al movil de verdad.
    @app.get("/entrar/{codigo}")
    async def entrar(codigo: str) -> HTMLResponse:
        if not _codigo_vale(codigo):
            return _pagina("Este QR ya no vale",
                           "<p>Solo sirve una vez y durante diez minutos. Saca otro en el Mac.</p>", 410)
        return _pagina("Conectar con tu Mac",
                       '<p>Podrás buscar, escuchar y usar tus listas desde aquí.</p>'
                       '<form method="post"><button class="principal">Conectar</button></form>')

    @app.post("/entrar/{codigo}")
    async def entra(codigo: str, request: Request) -> Response:
        if not _codigo_vale(codigo):
            return _pagina("Este QR ya no vale", "<p>Saca otro en el Mac.</p>", 410)
        del _codigos[codigo]
        return RedirectResponse(f"/d/{_da_de_alta(_nombre(request))}/", status_code=303)

    @app.get("/d/{llave}/")
    async def inicio(llave: str) -> Response:
        if not _quien(llave):
            return _pagina("Este móvil ya no está conectado",
                           "<p>En el Mac, entra en los Ajustes de MegaMusic y escanea otra vez el QR.</p>", 401)
        return HTMLResponse(portada, headers=guardable)

    casa = APIRouter(prefix="/d/{llave}", dependencies=[Depends(_con_llave)])

    # Lo mismo que usa Live en el Mac, y nada mas. Resolver una URL cualquiera se
    # queda fuera a proposito: haria que el Mac pidiera lo que le dijeran.
    for ruta, metodo, hace in (
        ("/api/canciones", "GET", api.busca_canciones),
        ("/api/temas", "GET", api.busca_tema),
        ("/api/youtube", "GET", api.busca_youtube),
        ("/api/radio-youtube", "GET", api.radio_youtube),
        ("/api/radio-deezer", "GET", api.radio_deezer),
        ("/api/podcasts", "GET", api.busca_podcasts),
        ("/api/siguiendo", "GET", api.siguiendo),
        ("/api/canales", "GET", api.busca_canales),
        ("/api/canales/{canal_id}", "GET", api.videos_canal),
        ("/api/canales/{canal_id}/seguir", "POST", api.sigue_canal),
        ("/api/podcasts/{programa_id}", "GET", api.episodios),
        ("/api/podcasts/{programa_id}/seguir", "POST", api.sigue_podcast),
        ("/api/discos", "GET", api.discos),
        ("/api/discos/{disco_id}", "GET", api.canciones_disco),
        ("/api/listas", "GET", api.listas),
        ("/api/listas/{lista_id}", "GET", api.canciones),
        ("/api/live/prepara", "POST", api.prepara),
        ("/api/live/archivo/{clave}", "GET", api.archivo_live),
        ("/api/live/caratula/{clave}", "GET", api.caratula_live),
        ("/api/live/indice/{video_id}.m3u8", "GET", api.indice_live),
        ("/api/live/imagen/{altura}/{video_id}.m3u8", "GET", api.indice_imagen),
        ("/api/live/imagen/{altura}/{video_id}", "GET", api.imagen_live),
        ("/api/live/relacionadas/{video_id}", "GET", api.relacionadas),
        ("/api/live/listas", "GET", api.lee_listas),
        ("/api/live/listas", "POST", api.crea_lista),
        ("/api/live/listas/{lista_id}/renombrar", "POST", api.renombra_lista),
        ("/api/live/listas/{lista_id}/borrar", "POST", api.borra_lista),
        ("/api/live/listas/{lista_id}/mover", "POST", api.mueve_lista),
        ("/api/live/listas/{lista_id}/anadir", "POST", api.anade_a_lista),
        ("/api/live/listas/{lista_id}/quitar", "POST", api.quita_de_lista),
        ("/api/live/escuchar/punto", "POST", api.apunta_punto),
        ("/api/live/escuchar/guardar", "POST", api.guarda_para_luego),
        ("/api/live/escuchar/quitar", "POST", api.quita_para_luego),
        ("/api/tele", "GET", mando.como_va),
        ("/api/tele/aparatos", "GET", mando.aparatos),
        ("/api/tele/envia", "POST", mando.envia),
        ("/api/tele/haz", "POST", mando.haz),
        ("/api/tele/suelta", "POST", mando.suelta),
    ):
        casa.add_api_route(ruta, hace, methods=[metodo])

    @casa.get("/api/live/audio/{video_id}")
    async def audio(video_id: str, request: Request) -> Response:
        await asyncio.to_thread(_despierto)
        return await api.audio_live(video_id, request)

    @casa.get("/api/live/suena")
    async def suena(request: Request, artist: str = "", title: str = "",
                    duration: float | None = None) -> Response:
        """El audio de una cancion de catalogo sin saber aun que video es.

        iOS solo deja empezar a sonar en el mismo instante del toque, y con la
        pantalla bloqueada no hay tiempo de preguntar antes: el movil pide el
        audio ya, y la busqueda se hace aqui mientras espera.
        """
        try:
            hallado = await asyncio.to_thread(live.encuentra, artist, title, duration)
        except Exception as error:
            raise HTTPException(502, f"No pude buscarla en YouTube: {error}")
        if not hallado:
            raise HTTPException(404, "No he encontrado esa canción en YouTube")
        return await audio(hallado["video_id"], request)

    @casa.post("/api/live/musica")
    async def musica(request: api.CancionLive) -> dict:
        return {"id": (await api.a_musica(request))["item"]["id"]}

    @casa.get("/api/live/musica/{item_id}")
    async def como_va(item_id: str) -> dict:
        item = api.manager.items.get(item_id)
        if not item or not item.musica:
            raise HTTPException(404, "Ya no está en la cola de descargas")
        return {"status": item.status, "progress": item.progress, "en_musica": item.en_musica,
                "error": item.error or (item.notes[-1] if item.notes and not item.en_musica else "")}

    app.include_router(casa)
    return app


# -- encender y apagar -----------------------------------------------------------

class _Servidor(uvicorn.Server):
    """Comparte proceso con el principal: las senales son cosa del otro."""

    @contextlib.contextmanager
    def capture_signals(self):
        yield


_servidor: _Servidor | None = None
_tarea: asyncio.Task | None = None


def encendido() -> bool:
    return bool(_servidor and _tarea and not _tarea.done())


async def enciende() -> None:
    """Empieza a atender a la red. Lanza OSError si el puerto esta cogido."""
    global _servidor, _tarea
    if encendido():
        return
    # El socket se abre aqui: si lo hiciera uvicorn y fallara, cerraria la app.
    enchufe = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
    try:
        enchufe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        enchufe.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)  # tambien IPv4
        enchufe.bind(("::", PUERTO))
    except OSError:
        enchufe.close()
        raise
    _servidor = _Servidor(uvicorn.Config(
        _crea_app(), log_level="warning", lifespan="off", timeout_graceful_shutdown=2))
    _tarea = asyncio.create_task(_servidor.serve(sockets=[enchufe]))


async def apaga() -> None:
    global _servidor, _tarea
    _codigos.clear()
    if _servidor and _tarea:
        _servidor.should_exit = True
        with contextlib.suppress(asyncio.CancelledError):
            await _tarea
    _servidor = _tarea = None
    await asyncio.to_thread(_a_dormir)


async def al_abrir() -> None:
    """Si se dejo encendido, vuelve solo. Que falle no impide abrir la app."""
    if config.load_settings().get("movil") is True:
        with contextlib.suppress(OSError):
            await enciende()


# -- el panel del Mac ---------------------------------------------------------------
# Estas rutas cuelgan del servidor de siempre: solo se llega desde el propio Mac.

control = APIRouter(prefix="/api/movil")


class ActivarRequest(BaseModel):
    activo: bool


class CodigoRequest(BaseModel):
    por_ip: bool = False
    fuera: bool = False   # por Tailscale, que llega tambien fuera de casa


class OlvidarRequest(BaseModel):
    id: str


def _maquina() -> str:
    """El nombre del Mac en la red. No cambia aunque cambie su IP."""
    with contextlib.suppress(OSError, subprocess.SubprocessError):
        salida = subprocess.run(["/usr/sbin/scutil", "--get", "LocalHostName"],
                                capture_output=True, text=True, timeout=5)
        if nombre := salida.stdout.strip():
            return f"{nombre}.local"
    return socket.gethostname()


def _ip(hacia: str = "192.0.2.1") -> str:
    """La direccion del Mac en la wifi, para redes que no entienden los `.local`."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect((hacia, 9))  # UDP: no se envia nada, solo elige la salida
        return s.getsockname()[0]


REDES_TAILSCALE = ipaddress.ip_network("100.64.0.0/10")


def _ip_tailscale() -> str:
    """La del Mac en Tailscale, o "" si no esta en marcha. Se sabe por la salida
    que elige hacia su DNS: sin Tailscale, sale por la wifi."""
    with contextlib.suppress(OSError):
        ip = _ip("100.100.100.100")
        if ipaddress.ip_address(ip) in REDES_TAILSCALE:
            return ip
    return ""


def _tailscale() -> str:
    """Como llamar al Mac por Tailscale. Su IP tampoco cambia, si no hay nombre."""
    ip = _ip_tailscale()
    if not ip:
        raise HTTPException(409, "Tailscale no está activado en el Mac")
    with contextlib.suppress(OSError):
        nombre = socket.gethostbyaddr(ip)[0].rstrip(".")
        if nombre.endswith(".ts.net"):
            return nombre
    return ip


def _estado() -> dict:
    return {
        "activo": encendido(), "fuera": bool(_ip_tailscale()),
        "dispositivos": [{"id": d["id"], "nombre": d["nombre"], "alta": d["alta"],
                          "visto": _visto.get(d["id"])} for d in dispositivos()],
    }


@control.get("")
async def estado() -> dict:
    return _estado()


@control.post("/activar")
async def activar(request: ActivarRequest) -> dict:
    if request.activo:
        try:
            await enciende()
        except OSError as error:
            raise HTTPException(409, f"No puedo abrir el acceso en el puerto {PUERTO}: {error.strerror}")
    else:
        await apaga()
    config.save_settings({"movil": request.activo})
    return _estado()


@control.post("/codigo")
async def codigo(request: CodigoRequest) -> dict:
    """Un QR nuevo. El anterior deja de valer."""
    if not encendido():
        raise HTTPException(409, "El acceso desde el móvil está apagado")
    try:
        maquina = await asyncio.to_thread(_tailscale if request.fuera else _ip if request.por_ip else _maquina)
    except OSError:
        raise HTTPException(409, "El Mac no está conectado a ninguna red")
    _codigos.clear()
    nuevo = secrets.token_urlsafe(18)
    _codigos[nuevo] = time.time() + VIDA_CODIGO
    url = f"http://{maquina}:{PUERTO}/entrar/{nuevo}"
    qr = segno.make(url, error="m").svg_inline(omitsize=True, border=4, dark="#0e0e11", light="#ffffff")
    return {"url": url, "qr": qr, "segundos": VIDA_CODIGO}


@control.post("/olvidar")
async def olvidar(request: OlvidarRequest) -> dict:
    _guarda([d for d in dispositivos() if d["id"] != request.id])
    return _estado()
