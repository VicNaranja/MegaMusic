"""Lo que suena en Live, en un Chromecast de casa.

El Chromecast no recibe la musica del Mac: se le da una direccion y se la baja el.
Como no puede ver el servidor de siempre, que solo atiende al propio Mac, mientras
esta conectado se levanta otro aparte, con una llave nueva cada vez y que solo
sirve la cancion que esta puesta.

La cola, lo que va despues y por donde va cada podcast los sigue llevando la
pagina; de aqui le llega como va la tele con el aviso `tele`. Si quien envia es el
movil, la lleva el Mac (mando.py).
"""

from __future__ import annotations

import asyncio
import contextlib
import re
import secrets
import socket
import time
from concurrent.futures import ThreadPoolExecutor
from typing import TYPE_CHECKING, Literal

import pychromecast
import uvicorn
import zeroconf
from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pychromecast.discovery import CastBrowser, SimpleCastListener
from pychromecast.error import PyChromecastError
from pychromecast.models import CastInfo, HostServiceInfo
from pydantic import BaseModel

from . import config, live, movil

if TYPE_CHECKING:
    from .mando import Cola

RECEPTOR = "CC1AD845"            # el reproductor que trae de serie todo Chromecast
REPOSO = (None, "E8C28D3C")      # sin nada puesto: ensenando sus fotos
CALIDADES = (1080, 720, 480)     # lo mas que se pide; cada video llega hasta donde llega
LISTA = "application/vnd.apple.mpegurl"
LARGO = 10 * 60                  # de aqui en adelante, el sonido va por partes

BUSCAR = 4          # segundos que se busca, si no aparece ninguno
ARRANCAR = 45       # lo que se espera a que empiece algo antes de darlo por malo
SIN_CONEXION = 20   # lo que se espera a que vuelva la wifi


class NoContesta(RuntimeError):
    """El aparato no responde."""


_vistos: dict[str, CastInfo] = {}   # los de la ultima busqueda
_sesion: _Sesion | None = None
_cambio = asyncio.Lock()            # conectar y soltar, de uno en uno
_bucle: asyncio.AbstractEventLoop | None = None


def _busca() -> dict[str, CastInfo]:
    """Los aparatos que hay en casa. En cuanto sale uno, espera solo un poco mas."""
    try:
        zc = zeroconf.Zeroconf()
    except OSError:
        return {}   # sin red
    rastreador = CastBrowser(SimpleCastListener(), zc)
    try:
        rastreador.start_discovery()
        fin = time.monotonic() + BUSCAR
        while time.monotonic() < fin:
            time.sleep(.1)
            if rastreador.devices:
                fin = min(fin, time.monotonic() + 1)
        return {str(uuid): info for uuid, info in rastreador.devices.items()}
    finally:
        rastreador.stop_discovery()
        zc.close()


def _ip_hacia(host: str) -> str:
    """La direccion del Mac en la red donde esta ese aparato."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect((host, 9))   # UDP: no se envia nada, solo elige la salida
        return s.getsockname()[0]


class _Sesion:
    """Un Chromecast conectado, de que se conecta a que se suelta."""

    def __init__(self, info: CastInfo) -> None:
        self.aparato = {"id": str(info.uuid), "nombre": info.friendly_name or "Chromecast"}
        self.con_imagen = info.cast_type in (None, "cast")   # los altavoces no tienen
        # Por su direccion y no por su nombre en la red: asi no hay que seguir
        # buscando para poder volver a conectar si se corta.
        self.cast = pychromecast.get_chromecast_from_cast_info(
            CastInfo({HostServiceInfo(info.host, info.port)}, info.uuid, info.model_name,
                     info.friendly_name, info.host, info.port, info.cast_type, info.manufacturer),
            None, retry_wait=3, timeout=10)
        self.host = info.host
        self.hilo = ThreadPoolExecutor(max_workers=1)   # las ordenes, en su orden
        self.llave = secrets.token_urlsafe(18)
        self.servidor = self.tarea = self.latido = None
        self.sueltas: set[asyncio.Task] = set()
        self.cerrada = False
        self.corte = 0.0        # desde cuando no hay conexion
        self.cola: Cola | None = None   # si envia el movil; si no, la lleva la pagina

        self.n = 0              # cada cosa que se pone lleva su numero; lo da la pagina
        self.video_id = ""
        self.listas: dict[int, str] = {}
        self.url = ""
        self.urls: set[str] = set()
        self.como = "nada"
        self.desde = 0.0        # cuando se pidio lo que esta cargando
        self.ha_sonado = False
        self.altura = 0         # la de la imagen que se manda; 0, solo el sonido
        self.alto = 0           # y la que tiene de verdad
        self.codec = ""
        self.limpio = False     # el receptor lo hemos abierto nosotros
        self.cancion: dict = {}
        self.t = 0.0
        self.medida = 0.0       # cuando valia `t`
        self.dura: float | None = None
        self.ritmo = self.ritmo_pedido = 1.0
        self.dentro = False     # el receptor esta abierto
        self.volumen = 1.0
        self.mudo = False

    # -- entrar y salir ----------------------------------------------------------

    async def abre(self) -> None:
        try:
            await self._ordena(lambda: self.cast.wait(10))
            self.ip = _ip_hacia(self.host)
            enchufe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            enchufe.bind((self.ip, 0))
        except (NoContesta, OSError) as error:
            self.cerrada = True
            self.cast.disconnect(timeout=0) if self.cast.socket_client.is_alive() else None
            raise NoContesta(f"«{self.aparato['nombre']}» no contesta") from error
        self.puerto = enchufe.getsockname()[1]
        self.servidor = movil._Servidor(uvicorn.Config(
            self._crea_app(), log_level="warning", lifespan="off", timeout_graceful_shutdown=1))
        self.tarea = asyncio.create_task(self.servidor.serve(sockets=[enchufe]))
        self._aparato(self.cast.status)
        self.cast.register_status_listener(self)
        self.cast.register_connection_listener(self)
        self.cast.media_controller.register_status_listener(self)
        self.latido = asyncio.create_task(self._late())

    async def cierra(self) -> None:
        self.cerrada = True
        if self.latido:
            self.latido.cancel()

        def despide() -> None:
            # Solo si sigue puesto lo nuestro: a lo de otro no se le toca.
            if self.dentro and self.url and not self.corte:
                with contextlib.suppress(PyChromecastError):
                    self.cast.quit_app(timeout=3)
            with contextlib.suppress(TimeoutError):
                self.cast.disconnect(timeout=2)

        await asyncio.get_running_loop().run_in_executor(self.hilo, despide)
        self.hilo.shutdown(wait=False)
        if self.servidor:
            self.servidor.should_exit = True
            with contextlib.suppress(asyncio.CancelledError):
                await self.tarea

    async def _ordena(self, orden):
        try:
            return await asyncio.get_running_loop().run_in_executor(self.hilo, orden)
        except (PyChromecastError, OSError, RuntimeError) as error:
            raise NoContesta(f"«{self.aparato['nombre']}» no contesta") from error

    def _aparte(self, cosa) -> None:
        tarea = asyncio.create_task(cosa)
        self.sueltas.add(tarea)
        tarea.add_done_callback(self.sueltas.discard)

    async def _late(self) -> None:
        while True:
            await asyncio.sleep(5)
            if self.cola:
                self.cola.late()
            if self.corte and time.monotonic() - self.corte > SIN_CONEXION:
                self._fuera(f"Se ha perdido la conexión con «{self.aparato['nombre']}»")
            elif self.como == "cargando" and time.monotonic() - self.desde > ARRANCAR:
                self._falla(self.url)
            elif self.como == "sonando":
                # Si el Mac se duerme, a la tele se le acaba la musica.
                await asyncio.to_thread(movil._despierto)

    # -- lo que dice el aparato ----------------------------------------------------
    # Llega en el hilo de la biblioteca; lo que cuenta pasa al de siempre.

    def _avisa(self, hace, *datos) -> None:
        with contextlib.suppress(RuntimeError):   # la app se esta cerrando
            _bucle.call_soon_threadsafe(hace, *datos)

    def new_cast_status(self, estado) -> None:
        self._avisa(self._aparato, estado)

    def new_connection_status(self, estado) -> None:
        self._avisa(self._conexion, estado.status)

    def load_media_failed(self, _cual: int, _error: int) -> None:
        pass   # ya lo cuenta la respuesta a la orden, que ademas dice de cual es

    def new_media_status(self, s) -> None:
        self._avisa(self._suena, s.content_id, s.player_state, s.idle_reason,
                    s.adjusted_current_time or 0, s.duration, s.playback_rate or 1)

    def _conexion(self, estado: str) -> None:
        if estado == "CONNECTED":
            self.corte = 0.0
        elif not self.corte:
            self.corte = time.monotonic()

    def _aparato(self, estado) -> None:
        if self.cerrada or not estado:
            return
        self.volumen, self.mudo = estado.volume_level, estado.volume_muted
        puesto = self.como in ("sonando", "espera", "pausa")
        if estado.app_id == RECEPTOR:
            self.dentro = True
        elif estado.app_id not in REPOSO:
            # Recien conectado puede haber otra cosa, y se queda hasta que se le da.
            self.dentro = False
            if puesto or self.como in ("cerrada", "fin"):
                return self._fuera(f"En «{self.aparato['nombre']}» han puesto otra cosa")
        elif self.dentro:
            # Se cierra solo tras un rato en pausa, o con el mando de la tele. Se
            # sigue conectado: al darle, vuelve por donde iba.
            self.dentro = False
            if puesto:
                self._pon("cerrada")
        self.emite()

    def _suena(self, url, estado, motivo, t, dura, ritmo) -> None:
        if self.cerrada:
            return
        if url not in self.urls:
            if estado == "PLAYING" and self.como in ("sonando", "pausa"):
                self._fuera(f"En «{self.aparato['nombre']}» han puesto otra cosa")
            return
        if url != self.url or self.como in ("mal", "fin", "cerrada"):
            return   # de lo que habia antes
        if estado == "IDLE":
            if motivo == "FINISHED":
                self._pon("fin")
            elif motivo == "ERROR":
                return self._falla(url)
            elif motivo == "CANCELLED":
                self._pon("cerrada")
            else:
                return
        else:
            self.t, self.medida = t, time.monotonic()
            self.dura, self.ritmo = dura, ritmo
            if estado == "PLAYING" and not self.ha_sonado:
                self.ha_sonado = True
                if ritmo != self.ritmo_pedido:   # se queda con el de lo anterior
                    self._aparte(self._calla(self.manda("ritmo", self.ritmo_pedido)))
            # Hasta que arranca pasa por pausas que no lo son.
            self.como = ("cargando" if not self.ha_sonado else
                         {"PLAYING": "sonando", "PAUSED": "pausa"}.get(estado, "espera"))
        self.emite()

    async def _calla(self, orden) -> None:
        with contextlib.suppress(NoContesta):
            await orden

    def _pon(self, como: str) -> None:
        self.t, self.medida = self.va(), time.monotonic()
        self.como = como

    def _falla(self, url: str) -> None:
        if url != self.url or self.cerrada or self.como in ("mal", "fin", "cerrada"):
            return
        if self.altura and not self.ha_sonado:
            # No todos los aparatos pueden con todo: una calidad menos, o al menos que suene.
            self.desde = time.monotonic()
            menos = next((a for a in CALIDADES if a < min(self.altura, self.alto)), 0)
            self._aparte(self._calla(self._carga(self.n, menos)))
            return
        self._pon("mal")
        self.emite()

    def _fuera(self, motivo: str) -> None:
        if not self.cerrada:
            self._aparte(suelta(motivo, self))

    # -- lo que se le pide -----------------------------------------------------------

    def va(self) -> float:
        anda = (time.monotonic() - self.medida) * self.ritmo if self.como == "sonando" else 0
        return min(self.t + anda, self.dura or float("inf"))

    def estado(self) -> dict:
        return {"aparato": self.aparato, "n": self.n, "como": self.como, "t": self.va(),
                "dura": self.dura, "ritmo": self.ritmo, "volumen": self.volumen, "mudo": self.mudo, "alto": self.alto}

    def emite(self) -> None:
        if self.cerrada:
            return
        if self.cola:
            self.cola.recibe()
        else:
            _emite(self.estado())

    def pon(self, cancion: dict, n: int, t: float, ritmo: float) -> None:
        self.n = n
        self.cancion, self.video_id, self.listas = cancion, cancion["video_id"], {}
        self.url, self.como, self.ha_sonado, self.altura, self.alto = "", "cargando", False, 0, 0
        self.t, self.dura, self.ritmo, self.ritmo_pedido = t, cancion["duracion"], 1.0, ritmo
        self.desde = time.monotonic()
        self._aparte(self._empieza(n))

    async def _empieza(self, n: int) -> None:
        try:
            await self._carga(n, calidad() if self.con_imagen else 0)
        except NoContesta:
            if n == self.n:
                self._pon("mal")
                self.emite()

    async def _carga(self, n: int, altura: int) -> None:
        c = self.cancion
        if c["audio"]:
            altura = 0
            # Con el numero detras, para distinguirlo si se pone dos veces.
            url, tipo = f"{c['audio'].split('#')[0]}#{n}", "audio/mpeg"
        elif c["local"]:
            altura = 0
            url, tipo = f"http://{self.ip}:{self.puerto}/{self.llave}/{n}/archivo/{c['clave']}", "audio/mpeg"
        else:
            quiero = [0, altura] if altura else [0] if (c["duracion"] or 0) > LARGO else []
            listas = await asyncio.gather(*(asyncio.to_thread(_lista, c["video_id"], a) for a in quiero))
            if n != self.n or self.cerrada:
                return
            self.listas = {a: lista for a, lista in zip(quiero, listas) if lista}
            if altura not in self.listas:
                altura = 0
            if altura:
                imagen = live.fuente(c["video_id"], altura=altura)   # ya se ha pedido arriba: no espera
            cual = f"todo/{altura}" if altura else f"indice/{c['video_id']}" if 0 in self.listas else ""
            tipo = LISTA if cual else "audio/mp4"
            cual = f"{cual}.m3u8" if cual else f"audio/{c['video_id']}"
            url = f"http://{self.ip}:{self.puerto}/{self.llave}/{n}/{cual}"
        # Si falla se repite con menos calidad, y eso ya es otra direccion.
        self.altura, self.url = altura, url
        self.alto, self.codec = (imagen.alto, imagen.codec) if altura else (0, "")
        self.urls.add(url)
        datos = {"metadataType": 0 if altura else 3, "title": c["titulo"],
                 "subtitle" if altura else "artist": c["artista"]}
        if c["portada"] and c["local"] and not c["portada"].startswith("http"):   # la del propio archivo
            datos["images"] = [{"url": url.replace("/archivo/", "/caratula/")}]
        elif c["portada"]:
            # La de YouTube que se usa en la app es pequena para una tele.
            datos["images"] = [{"url": re.sub(r"/mqdefault\.jpg$", "/hqdefault.jpg", c["portada"])}]
        trozos = {"hlsSegmentFormat": "fmp4"} | ({"hlsVideoSegmentFormat": "fmp4"} if altura else {})

        def contesta(enviado: bool, respuesta: dict | None) -> None:
            if not enviado or (respuesta or {}).get("type") in (
                    "LOAD_FAILED", "INVALID_REQUEST", "INVALID_PLAYER_STATE", "ERROR"):
                self._avisa(self._falla, url)

        def envia() -> None:
            if n != self.n:
                return
            # Si estaba abierto de antes puede tener algo a medias de un Mac que ya no
            # contesta, y entonces tarda casi un minuto en hacer caso.
            if not self.limpio and self.cast.app_id == RECEPTOR:
                self.cast.quit_app()
            if not self.limpio or self.cast.app_id != RECEPTOR:
                self.cast.start_app(RECEPTOR)
            self.limpio = True
            self.cast.media_controller.play_media(
                url, tipo, current_time=self.t, stream_type="BUFFERED", metadata=datos,
                media_info=trozos if tipo == LISTA else None, callback_function=contesta)

        await self._ordena(envia)

    async def manda(self, que: str, valor: float) -> None:
        mandos = self.cast.media_controller
        if que == "volumen":
            return await self._ordena(lambda: self.cast.set_volume(valor))
        if que == "mudo":
            return await self._ordena(lambda: self.cast.set_volume_muted(bool(valor)))
        if que == "ritmo":
            self.ritmo_pedido = valor
        if self.como not in ("sonando", "espera", "pausa"):
            return
        if que == "salta":
            # A mano: el de la biblioteca echa a andar lo que estuviera en pausa.
            espera = pychromecast.response_handler.WaitResponse(10, "salta")
            await self._ordena(lambda: (mandos.send_message(
                {"type": "SEEK", "currentTime": valor, "mediaSessionId": mandos.status.media_session_id},
                inc_session_id=True, callback_function=espera.callback), espera.wait_response()))
        else:
            await self._ordena({"sigue": mandos.play, "pausa": mandos.pause,
                                "ritmo": lambda: mandos.set_playback_rate(valor)}[que])

    async def quita(self) -> None:
        """Que deje de sonar, sin desconectar."""
        self.n = 0
        habia = self.como in ("cargando", "sonando", "espera", "pausa") and self.url
        self.url, self.como = "", "nada"
        if habia:
            await self._calla(self._ordena(self.cast.media_controller.stop))

    # -- lo que se baja el aparato -------------------------------------------------------

    def _crea_app(self) -> FastAPI:
        from . import api   # aqui: `api` importa este modulo para ofrecer el boton

        app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
        # El reproductor del Chromecast es una pagina web: sin esto no puede leerlo.
        app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"],
                           expose_headers=["Content-Length", "Content-Range", "Accept-Ranges"])

        def mira(llave: str, video_id: str) -> None:
            if not secrets.compare_digest(llave.encode(), self.llave.encode()) or video_id != self.video_id:
                raise HTTPException(404)

        def lista(altura: int) -> Response:
            if altura and altura != self.altura or altura not in self.listas:
                raise HTTPException(404)
            return Response(self.listas[altura], media_type=LISTA, headers={"Cache-Control": "no-store"})

        async def trozos(request: Request, video_id: str, altura: int = 0) -> Response:
            # Antes de empezar pregunta si puede pedir a trozos, y si no se le
            # contesta insiste durante un buen rato.
            if request.method == "HEAD":
                return Response(media_type="video/mp4" if altura else "audio/mp4",
                                headers={"Accept-Ranges": "bytes"})
            return await api._trozos(video_id, request, altura)

        leer = {"methods": ["GET", "HEAD"]}

        @app.api_route("/{llave}/{n}/todo/{altura}.m3u8", **leer)
        async def todo(llave: str, n: int, altura: int) -> Response:
            """Las dos listas juntas: el sonido y la imagen vienen por separado."""
            mira(llave, self.video_id)
            return Response("\n".join([
                "#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-INDEPENDENT-SEGMENTS",
                '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="a",DEFAULT=YES,AUTOSELECT=YES,'
                f'URI="../indice/{self.video_id}.m3u8"',
                f'#EXT-X-STREAM-INF:BANDWIDTH=6000000,CODECS="{self.codec},mp4a.40.2",AUDIO="a"',
                f"../imagen/{altura}/{self.video_id}.m3u8", ""]), media_type=LISTA)

        @app.api_route("/{llave}/{n}/indice/{video_id}.m3u8", **leer)
        async def indice(llave: str, n: int, video_id: str) -> Response:
            mira(llave, video_id)
            return lista(0)

        @app.api_route("/{llave}/{n}/imagen/{altura}/{video_id}.m3u8", **leer)
        async def indice_imagen(llave: str, n: int, altura: int, video_id: str) -> Response:
            mira(llave, video_id)
            return lista(altura)

        @app.api_route("/{llave}/{n}/archivo/{clave}", **leer)
        async def archivo(llave: str, n: int, clave: str) -> Response:
            mira(llave, self.video_id)
            if clave != self.cancion["clave"]:
                raise HTTPException(404)
            return await api.archivo_live(clave)

        @app.api_route("/{llave}/{n}/caratula/{clave}", **leer)
        async def caratula(llave: str, n: int, clave: str) -> Response:
            mira(llave, self.video_id)
            if clave != self.cancion["clave"]:
                raise HTTPException(404)
            return await api.caratula_live(clave)

        @app.api_route("/{llave}/{n}/audio/{video_id}", **leer)
        async def audio(llave: str, n: int, video_id: str, request: Request) -> Response:
            mira(llave, video_id)
            return await trozos(request, video_id)

        @app.api_route("/{llave}/{n}/imagen/{altura}/{video_id}", **leer)
        async def imagen(llave: str, n: int, altura: int, video_id: str, request: Request) -> Response:
            mira(llave, video_id)
            if altura not in self.listas:
                raise HTTPException(404)
            return await trozos(request, video_id, altura)

        return app


def calidad() -> int:
    """La que se ha elegido para la tele."""
    elegida = config.load_settings().get("calidad_tele")
    return elegida if elegida in CALIDADES else 720


def _lista(video_id: str, altura: int) -> str | None:
    """La lista por partes, o nada si ese video no la trae o no tiene imagen."""
    with contextlib.suppress(live.NoSuena, OSError, ValueError):
        return live.indice(video_id, altura)
    return None


# -- conectar y soltar ------------------------------------------------------------------

SIN_TELE = {"aparato": None}


def _emite(estado: dict) -> None:
    from . import api

    api.manager.emit("tele", **estado)


async def suelta(motivo: str = "", cual: _Sesion | None = None, del_mac: bool = False) -> dict:
    """Desconecta. Con `motivo` no lo ha pedido nadie, y hay que contarlo.

    Con `del_mac`, solo si no la esta usando el movil. Se mira aqui dentro porque
    puede estar conectando en este momento."""
    global _sesion
    async with _cambio:
        s = _sesion
        if not s or cual and s is not cual or del_mac and s.cola:
            return SIN_TELE
        _sesion = None
        adios = {**SIN_TELE, "motivo": motivo, "t": s.va(), "como": s.como}
        if s.cola:
            from . import mando

            mando.se_suelta(s.cola, motivo)
        s.cerrada = True
        if not s.cola:
            _emite(adios)   # antes de despedirse, que tarda: el sonido vuelve ya al Mac
        await s.cierra()
        return adios


def al_cerrar() -> None:
    """Al cerrar la ventana, desde el hilo principal: que la tele no se quede sonando."""
    if _sesion and _bucle:
        with contextlib.suppress(Exception):
            asyncio.run_coroutine_threadsafe(suelta(), _bucle).result(6)


# -- lo que usa la pagina ------------------------------------------------------------------
# Cuelga del servidor de siempre: solo se llega desde el propio Mac.

control = APIRouter(prefix="/api/tele")


class ConectaRequest(BaseModel):
    id: str


class PonRequest(BaseModel):
    titulo: str
    artista: str = ""
    portada: str | None = None
    duracion: float | None = None
    video_id: str = ""
    audio: str = ""
    clave: str = ""
    local: bool = False   # del disco del usuario, no de YouTube
    n: int
    t: float = 0
    ritmo: float = 1


class MandaRequest(BaseModel):
    que: Literal["sigue", "pausa", "salta", "volumen", "mudo", "ritmo", "quita"]
    valor: float = 0


def _conectada() -> _Sesion:
    if not _sesion or _sesion.cola:
        raise HTTPException(409, "Ya no estás conectado a la tele")
    return _sesion


@control.get("")
async def como_va() -> dict:
    return _sesion.estado() if _sesion and not _sesion.cola else SIN_TELE


@control.get("/aparatos")
async def aparatos() -> dict:
    hallados = await asyncio.to_thread(_busca)
    _vistos.update(hallados)
    return {"aparatos": sorted(
        ({"id": i, "nombre": c.friendly_name or c.model_name or "Chromecast"} for i, c in hallados.items()),
        key=lambda a: a["nombre"].casefold()), "calidad": calidad(),
        "movil": bool(_sesion and _sesion.cola)}   # la esta usando el


async def abre_sesion(ident: str) -> _Sesion:
    """Conecta con ese aparato, soltando el que hubiera."""
    global _sesion, _bucle
    info = _vistos.get(ident)
    if not info:
        raise HTTPException(404, "Ya no veo ese aparato. Búscalo otra vez.")
    await suelta()
    _bucle = asyncio.get_running_loop()
    async with _cambio:
        s = _Sesion(info)
        try:
            await s.abre()
        except NoContesta as error:
            raise HTTPException(504, str(error))
        _sesion = s
        return s


@control.post("/conecta")
async def conecta(request: ConectaRequest) -> dict:
    if _sesion and _sesion.cola:
        await suelta("La tele la está usando ahora el Mac")
    return (await abre_sesion(request.id)).estado()


@control.post("/suelta")
async def desconecta() -> dict:
    """La pagina lo pide tambien al cargarse: lo que haya puesto el movil, sigue."""
    return await suelta(del_mac=True)


@control.post("/pon", status_code=202)
async def pon(request: PonRequest) -> dict:
    s = _conectada()
    if request.audio and not request.audio.startswith(("http://", "https://")):
        raise HTTPException(400, "Eso no se puede poner en la tele")
    if not request.audio and not request.local and not live.ID_VALIDO.fullmatch(request.video_id):
        raise HTTPException(400, "Ese vídeo no existe")
    s.pon(request.model_dump(), request.n, request.t, request.ritmo)
    return s.estado()


@control.post("/manda")
async def manda(request: MandaRequest) -> dict:
    s = _conectada()
    try:
        await (s.quita() if request.que == "quita" else s.manda(request.que, request.valor))
    except NoContesta as error:
        raise HTTPException(504, str(error))
    return s.estado()
