"""El movil como mando de la tele: el envia su cola y el Mac la va poniendo.

Con el iPhone bloqueado su pagina se para, asi que no puede ser ella quien ponga la
siguiente. La cola vive aqui mientras suena en la tele; el movil pide cosas
(`haz`), pregunta como va (`como_va`) y pinta lo que se le contesta.

Hace lo mismo que `movil.js` con la suya: seguir con la que viene, saltarse la que
falla, tirar del archivo del usuario, traer relacionadas y apuntar por donde va cada
podcast.
"""

from __future__ import annotations

import asyncio
import contextlib
import random
import re
import secrets
import time
import unicodedata
from typing import TYPE_CHECKING, Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field

from . import api, escuchar, live, tele   # a este modulo lo cargan tarde, con `api` ya entero

if TYPE_CHECKING:
    from .tele import _Sesion

LARGO = 20 * 60          # como en comun.js: de aqui en adelante se recuerda por donde va
TANDA = 10               # las relacionadas que se anaden cada vez
FALLOS_SEGUIDOS = 3      # tantas seguidas no son cosa de la cancion
CADA = 15                # segundos entre apuntes de por donde va un podcast
PUESTA = ("cargando", "sonando", "espera", "pausa")


def _respaldo(c: dict) -> bool:
    return not c["audio"] and bool((c.get("original") or {}).get("musica"))


def _del_disco(c: dict) -> bool:
    return _respaldo(c) and (c["local"] or not c["video_id"])


def _total(c: dict) -> float:
    return c["segundos"] or c["duracion"] or 0


def _largo(c: dict | None) -> bool:
    return bool(c) and (bool(c["audio"]) or (not c["tags"] and _total(c) > LARGO))


def _llano(texto: str) -> str:
    plano = unicodedata.normalize("NFD", texto or "").lower()
    return re.sub(r"[^a-z0-9ñ]+", " ", re.sub(r"[(\[].*?[)\]]", "", plano)).strip()


def _sin_repetir(videos: list[dict], cola: list[dict]) -> list[dict]:
    """Las relacionadas que no estan ya en la cola, aunque sea con otro video."""
    claves = [(c["video_id"], _llano(c["titulo"]), _llano(c["artista"]), bool(c["tags"])) for c in cola]
    nuevas, titulos = [], set()
    for v in videos:
        t = _llano(v["title"])
        if t in titulos or not v["duration"] or any(
                v["video_id"] == video or t == titulo or (tags and titulo in t and artista in t)
                for video, titulo, artista, tags in claves):
            continue
        titulos.add(t)
        nuevas.append({
            "clave": "y" + v["video_id"], "titulo": v["title"], "video_id": v["video_id"],
            "artista": re.sub(r"( - Topic|VEVO)$", "", v.get("uploader") or ""),
            "duracion": v["duration"], "canal": v.get("canal") or "",
            "portada": f"https://i.ytimg.com/vi/{v['video_id']}/mqdefault.jpg"})
        if len(nuevas) == TANDA:
            break
    return nuevas


class Cola:
    """Lo que suena en la tele por encargo del movil. Todo corre en el event loop."""

    def __init__(self, sesion: _Sesion, seguir: bool, velocidad: float) -> None:
        self.id = secrets.token_hex(8)
        self.sesion = sesion
        self.seguir, self.velocidad = seguir, velocidad
        self.canciones: list[dict] = []
        self.rev = 1              # cambia con la lista: el movil solo la pide si es otra
        self.ultimo_id = 0
        self.aleatorio = False
        self.mi_disco = False    # las que vinieron de Musica, del disco y no de YouTube
        self.en_orden: list[dict] = []   # en aleatorio, lo que viene sin barajar
        self.actual = -1
        self.acabada = False
        self.cargando = False
        self.parada = True        # lo que quiere el usuario, aunque la tele aun no lo haya hecho
        self.desde = 0.0          # por donde empezar lo que no esta puesto
        self.turno = 0            # cada cosa que se pone; es el numero que lleva en la tele
        self.fallos = 0
        self.apuntado = 0.0
        self.listas: dict[int, asyncio.Task] = {}
        self.alargando: asyncio.Task | None = None

    # -- como esta ----------------------------------------------------------------

    @property
    def cancion(self) -> dict | None:
        return self.canciones[self.actual] if 0 <= self.actual < len(self.canciones) else None

    @property
    def puesta(self) -> bool:
        return self.sesion.n == self.turno and self.sesion.como in PUESTA

    def va(self) -> float:
        return self.sesion.va() if self.puesta and not self.cargando else self.desde

    def estado(self, rev: int = 0) -> dict:
        s = self.sesion
        return {"aparato": s.aparato, "cola": self.id, "rev": self.rev, "actual": self.actual,
                "acabada": self.acabada, "cargando": self.cargando, "parada": self.parada,
                "anda": self.puesta and not self.cargando and s.como == "sonando",
                "t": self.va(), "ritmo": s.ritmo, "seguir": self.seguir, "velocidad": self.velocidad,
                "aleatorio": self.aleatorio, "mi_disco": self.mi_disco,
                "volumen": s.volumen, "mudo": s.mudo, "alto": s.alto if self.puesta else 0,
                **({} if rev == self.rev else {
                    "canciones": self.canciones, "orden": [c["id"] for c in self.en_orden]})}

    def _marca(self, c: dict, **cambios) -> None:
        """Cambia algo de una cancion; si es nuevo, el movil tiene que enterarse."""
        if any(c.get(k) != v for k, v in cambios.items()):
            c.update(cambios)
            self.rev += 1

    # -- poner cosas ----------------------------------------------------------------

    def mete(self, canciones: list[dict], sitio: int | None = None) -> None:
        nuevas = []
        for c in canciones:
            self.ultimo_id += 1
            nuevas.append({**SUELTA, **c, "id": self.ultimo_id, "error": "",
                           "local": self.mi_disco and _respaldo(c)})
        self.en_orden = self.en_orden + nuevas if sitio is None else nuevas + self.en_orden
        if self.aleatorio:
            nuevas = random.sample(nuevas, len(nuevas))
        sitio = len(self.canciones) if sitio is None else sitio
        self.canciones[sitio:sitio] = nuevas
        self.rev += 1

    def suena(self, indice: int, t: float | None = None) -> None:
        if not 0 <= indice < len(self.canciones):
            return
        self._apunta()
        if self.sesion.como in ("sonando", "espera"):
            self.sesion._aparte(self.sesion._calla(self.sesion.manda("pausa", 0)))
        self.turno += 1
        self.actual, self.acabada = indice, False
        c = self.cancion
        self._marca(c, error="")
        self.desde = self._punto(c) if t is None else t
        self.cargando, self.parada = True, False
        self.sesion._aparte(self._arranca(c, self.turno))

    async def _arranca(self, c: dict, mio: int) -> None:
        try:
            await self._prepara(c)
        except HTTPException as error:
            if mio == self.turno:
                self._falla(c, str(error.detail))
            return
        if mio != self.turno or self.sesion.cerrada:
            return
        if self.parada:   # lo han pausado mientras se buscaba
            self.cargando = False
            return
        suya = f"api/live/caratula/{c['clave']}" if _del_disco(c) else c["portada"]
        self.sesion.pon({**{k: c[k] for k in ("titulo", "artista", "video_id", "audio", "clave")},
                         "portada": suya, "duracion": _total(c) or None, "local": _del_disco(c)},
                        mio, self.desde, self.velocidad if _largo(c) else 1)

    async def _prepara(self, c: dict) -> None:
        """Averigua el video. Adelantarla y ponerla es el mismo trabajo."""
        if c["audio"]:
            return
        tarea = self.listas.get(c["id"])
        if not tarea or tarea.done() and (tarea.cancelled() or tarea.exception()):
            tarea = self.listas[c["id"]] = asyncio.create_task(self._averigua(c))
        await asyncio.shield(tarea)

    async def _averigua(self, c: dict) -> None:
        pedida = self.mi_disco
        d = await api.prepara(api.SonarRequest(
            video_id=c["video_id"], artist=c["artista"], title=c["titulo"], duration=c["duracion"],
            clave=c["clave"] if _respaldo(c) else "", local=pedida))
        if _respaldo(c) and pedida != self.mi_disco:   # han tocado el interruptor mientras
            return
        local = bool(d.get("local"))
        self._marca(c, video_id=d["video_id"], local=local,
                    segundos=d["duration"] or local and c["original"].get("duracion") or c["duracion"])

    def _falla(self, c: dict, porque: str) -> None:
        self._marca(c, error=porque)
        self.turno += 1   # lo que aun diga la tele de esta ya no cuenta
        self.cargando, self.parada, self.desde = False, True, 0.0
        self.fallos += 1
        if self.fallos < FALLOS_SEGUIDOS and self.actual + 1 < len(self.canciones):
            self.suena(self.actual + 1)
        else:
            self.fallos = 0

    def _adelanta(self) -> None:
        """Prepara la siguiente mientras suena esta, para que entre sin esperas."""
        if self.parada:
            return
        if self.actual + 1 < len(self.canciones):
            self.sesion._aparte(self._calla(self._prepara(self.canciones[self.actual + 1])))
        elif self.seguir:
            self.sesion._aparte(self._alarga())

    @staticmethod
    async def _calla(tarea) -> None:
        with contextlib.suppress(HTTPException):   # ya se dira al tocarle
            await tarea

    async def _alarga(self) -> None:
        c = self.cancion
        if not c or _largo(c) or self.sesion.cerrada:   # tras una charla no pega musica
            return
        if not self.alargando or self.alargando.done():
            self.alargando = asyncio.create_task(self._trae(c))
        await asyncio.shield(self.alargando)

    async def _trae(self, c: dict) -> None:
        # Sin relacionadas se acaba la cola y ya esta.
        with contextlib.suppress(Exception):
            if not c["video_id"]:
                await self._prepara(c)
            videos = await asyncio.to_thread(live.relacionadas, c["video_id"])
            if self.seguir:
                self.mete(_sin_repetir(videos, self.canciones))

    async def _sigue_alargando(self) -> None:
        mio = self.turno
        await self._alarga()
        if mio == self.turno and self.acabada and self.actual + 1 < len(self.canciones):
            self.suena(self.actual + 1)

    # -- lo que cuenta la tele --------------------------------------------------------

    def recibe(self) -> None:
        s = self.sesion
        if s.n != self.turno or not s.n or not self.cancion:
            return
        c = self.cancion
        if c["audio"] and s.dura and s.dura != c["segundos"]:
            self._marca(c, segundos=s.dura)   # lo que dice el programa es aproximado
        if s.como in ("sonando", "espera"):
            empieza, self.cargando = self.cargando, False
            if empieza and self.parada:   # lo pausaron mientras cargaba
                s._aparte(s._calla(s.manda("pausa", 0)))
                return
            self.parada = False
            self.fallos = 0
            if empieza:
                self.apuntado = time.monotonic()
                self._adelanta()
        elif s.como == "pausa":
            self.cargando = False
            if not self.parada:       # tambien con el mando de la tele
                self.parada = True
                self._apunta()
        elif s.como == "fin":
            if not self.acabada:
                self._apunta(s.va())
                self.siguiente()
        elif s.como == "mal":
            if _respaldo(c) and not _del_disco(c):
                self._marca(c, local=True)
                self.suena(self.actual, s.va())
            else:
                self._falla(c, "No se ha podido poner en la tele")
        elif s.como == "cerrada":     # al darle, vuelve por donde iba
            self._apunta(s.va())
            self.turno += 1
            self.cargando, self.parada, self.desde = False, True, s.va()

    # -- los videos largos ---------------------------------------------------------------

    @staticmethod
    def _punto(c: dict) -> float:
        if not _largo(c):
            return 0.0
        return next((p["t"] for p in escuchar.todo() if p["clave"] == c["clave"]), 0) or 0.0

    def _apunta(self, t: float | None = None) -> None:
        """Deja dicho por donde va, para seguir en cualquier aparato."""
        c = self.cancion
        if not _largo(c) or t is None and (not self.puesta or self.cargando):
            return
        self.apuntado = time.monotonic()
        ficha = api.CancionLive(**{**c, "duracion": _total(c) or None}).model_dump()
        with contextlib.suppress(OSError):
            escuchar.apunta(ficha, self.sesion.va() if t is None else t, time.time())
            api.manager.emit("listas")

    def late(self) -> None:
        if self.sesion.como == "sonando" and time.monotonic() - self.apuntado >= CADA:
            self._apunta()

    # -- los mandos ------------------------------------------------------------------------

    def siguiente(self) -> None:
        if self.actual + 1 < len(self.canciones):
            return self.suena(self.actual + 1)
        if self.sesion.como in ("sonando", "espera"):
            self.sesion._aparte(self.sesion._calla(self.sesion.manda("pausa", 0)))
        self.acabada = self.parada = True
        self.cargando = False
        if self.seguir:
            self.sesion._aparte(self._sigue_alargando())

    async def previa(self) -> None:
        if _largo(self.cancion):   # volver al principio sin querer seria perder el sitio
            if self.actual > 0:
                self.suena(self.actual - 1)
        elif self.va() > 3 or self.actual <= 0:
            await self.salta(0)
        else:
            self.suena(self.actual - 1)

    async def sigue(self) -> None:
        if not self.canciones:
            return
        if self.actual < 0:
            self.suena(0)
        elif self.acabada:
            self.suena(min(self.actual + 1, len(self.canciones) - 1))
        elif self.cargando:
            self.parada = False
        elif not self.puesta:
            self.suena(self.actual, self.desde)
        else:
            self.parada = False
            await self.sesion.manda("sigue", 0)

    async def pausa(self) -> None:
        self.parada = True
        if self.puesta and not self.cargando:
            self._apunta()
            await self.sesion.manda("pausa", 0)

    async def salta(self, t: float) -> None:
        if not self.cancion:
            return
        total = _total(self.cancion) or self.sesion.dura
        t = max(0.0, min(t, total - 1) if total else t)
        if self.puesta and not self.cargando:
            self.sesion.t, self.sesion.medida = t, time.monotonic()   # que no se vea volver atras
            await self.sesion.manda("salta", t)
            self._apunta()
        else:
            self.desde = t

    async def ritmo(self, v: float) -> None:
        self.velocidad = v
        if _largo(self.cancion) and self.puesta:
            await self.sesion.manda("ritmo", v)

    async def quita(self, ident: int) -> None:
        i = next((i for i, c in enumerate(self.canciones) if c["id"] == ident), None)
        if i is None:
            return
        era_esta, sonaba = i == self.actual, not self.parada
        if era_esta:
            self._apunta()
        del self.canciones[i]
        self.rev += 1
        if not era_esta:
            self.actual -= i < self.actual
            return self._adelanta()
        if i < len(self.canciones) and sonaba:
            self.actual = -1   # la que habia ya no esta: no hay punto que apuntar
            return self.suena(i)
        self.actual = min(i, len(self.canciones) - 1)
        self.acabada = i >= len(self.canciones) and self.actual >= 0
        await self._calla_todo()

    async def _calla_todo(self) -> None:
        self.turno += 1
        self.cargando, self.parada, self.desde = False, True, 0.0
        await self.sesion.quita()

    async def vacia(self) -> None:
        c = self.cancion
        viva = c and not self.acabada and not c["error"]
        if not viva:
            self._apunta()
        self.canciones = [c] if viva else []
        self.actual, self.acabada = 0 if viva else -1, False
        self.rev += 1
        if not viva:
            await self._calla_todo()

    def baraja(self, si: bool) -> None:
        """Lo que queda por sonar, barajado o de vuelta a como estaba."""
        quedan = self.canciones[self.actual + 1:]
        self.aleatorio = si
        if si:
            self.en_orden = quedan
            quedan = random.sample(quedan, len(quedan))
        else:
            puesto = {c["id"]: i for i, c in enumerate(self.en_orden)}
            quedan = sorted(quedan, key=lambda c: puesto.get(c["id"], len(puesto)))
        self.canciones[self.actual + 1:] = quedan
        self.rev += 1
        self._adelanta()

    async def version(self, si: bool) -> None:
        """La del disco del usuario o la de YouTube, en la que suena y en las demas."""
        c, t = self.cancion, self.va()
        self.mi_disco = si
        for otra in filter(_respaldo, self.canciones):
            self.listas.pop(otra["id"], None)
            otra.update(local=si, segundos=None)
        self.rev += 1
        if not c or not _respaldo(c) or not c["video_id"] or self.acabada:
            return self._adelanta()
        dura = si and c["original"].get("duracion") or c["duracion"]
        t = t if not dura or t < dura - 5 else 0.0
        if not self.parada:
            return self.suena(self.actual, t)
        await self._calla_todo()
        self.desde = t

    def ordena(self, ids: list[int]) -> None:
        """Lo que viene, en ese orden. Lo que no se nombre va detras."""
        puesto = {ident: i for i, ident in enumerate(ids)}
        corte = self.actual + 1
        self.canciones[corte:] = sorted(
            self.canciones[corte:], key=lambda c: puesto.get(c["id"], len(puesto)))
        self.rev += 1
        self._adelanta()


SUELTA = {"album": "", "artista": "", "duracion": None, "portada": None, "video_id": "", "tags": None,
          "audio": "", "canal": "", "original": None, "video": "", "duda": False,
          "local": False, "segundos": None}


# -- lo que usa el movil -----------------------------------------------------------------
# Cuelga de su servidor, detras de su llave (movil.py).

_ultima: dict = {}   # como quedo la cola al soltarse la tele, por si el movil estaba bloqueado


def se_suelta(cola: Cola, motivo: str) -> None:
    """La tele se ha soltado: queda dicho por donde iba, para seguir en el movil."""
    global _ultima
    cola._apunta()
    _ultima = {**cola.estado(), "aparato": None, "motivo": motivo}
    for tarea in (*cola.listas.values(), cola.alargando):
        if tarea and not tarea.done():
            tarea.cancel()


def _mia(ident: str) -> Cola | None:
    cola = tele._sesion.cola if tele._sesion else None
    return cola if cola and cola.id == ident else None


def _en_que_quedo(ident: str) -> dict:
    return _ultima if ident and _ultima.get("cola") == ident else {"aparato": None}


def _quien_la_tiene() -> str:
    return "" if not tele._sesion else "movil" if tele._sesion.cola else "mac"


async def como_va(cola: str = "", rev: int = 0) -> dict:
    mia = _mia(cola)
    return mia.estado(rev) if mia else _en_que_quedo(cola)


async def aparatos() -> dict:
    return {"aparatos": (await tele.aparatos())["aparatos"]}


def _revisa(canciones: list[api.CancionLive]) -> list[dict]:
    sueltas = []
    for c in canciones:
        if c.audio and not c.audio.startswith(("http://", "https://")) or (
                c.video_id and not live.ID_VALIDO.fullmatch(c.video_id)):
            raise HTTPException(400, f"«{c.titulo}» no se puede poner en la tele")
        sueltas.append(c.model_dump())
    return sueltas


class EnviaRequest(BaseModel):
    id: str
    canciones: list[api.CancionLive] = []
    actual: int = -1
    acabada: bool = False
    t: float = Field(0, ge=0)
    sonando: bool = False
    seguir: bool = False
    velocidad: float = Field(1, ge=.5, le=2)
    aleatorio: bool = False
    mi_disco: bool = False
    orden: list[int] = []   # los sitios de `canciones`, sin barajar
    quitar: bool = False    # aunque la este usando otro


class HazRequest(BaseModel):
    cola: str
    que: Literal["sigue", "pausa", "siguiente", "previa", "va", "salta", "volumen", "mudo", "ritmo",
                 "seguir", "aleatorio", "mi_disco",
                 "mete", "quita", "vacia", "ordena"]
    valor: float = 0
    id: int = 0
    ids: list[int] = []
    canciones: list[api.CancionLive] = []
    donde: Literal["ya", "luego", "final"] = "final"
    rev: int = 0


async def envia(request: EnviaRequest) -> dict:
    """Conecta con la tele y sigue alli la cola del movil, por donde iba."""
    canciones = _revisa(request.canciones)
    if (quien := _quien_la_tiene()) and not request.quitar:
        return {"ocupada": quien}
    if quien:
        await tele.suelta("La tele la está usando ahora el móvil")
    s = await tele.abre_sesion(request.id)
    s.cola = cola = Cola(s, request.seguir, request.velocidad)
    cola.mi_disco = request.mi_disco
    cola.mete(canciones)
    # Ya viene barajada.
    cola.aleatorio = request.aleatorio
    cola.en_orden = [cola.canciones[i] for i in request.orden if 0 <= i < len(canciones)]
    if canciones:
        cola.actual = max(-1, min(request.actual, len(canciones) - 1))
        cola.acabada = request.acabada and cola.actual >= 0
        cola.desde = 0.0 if cola.acabada else request.t
    if request.sonando and cola.actual >= 0 and not cola.acabada:
        cola.suena(cola.actual, request.t)
    return cola.estado()


async def haz(request: HazRequest) -> dict:
    """Una orden del movil. Contesta siempre como queda todo."""
    cola = _mia(request.cola)
    if not cola:
        return _en_que_quedo(request.cola)
    que, valor = request.que, request.valor
    try:
        if que in ("sigue", "pausa", "previa", "vacia"):
            await getattr(cola, que)()
        elif que == "siguiente":
            cola.siguiente()
        elif que in ("salta", "ritmo"):
            await getattr(cola, que)(valor)
        elif que == "volumen":
            await cola.sesion.manda("volumen", max(0.0, min(valor, 1.0)))
        elif que == "mudo":
            await cola.sesion.manda("mudo", valor)
        elif que == "va":
            cola.suena(next((i for i, c in enumerate(cola.canciones) if c["id"] == request.id), -1))
        elif que == "quita":
            await cola.quita(request.id)
        elif que == "ordena":
            cola.ordena(request.ids)
        elif que == "mi_disco":
            await cola.version(bool(valor))
        elif que == "aleatorio":
            cola.baraja(bool(valor))
        elif que == "seguir":
            cola.seguir = bool(valor)
            cola._adelanta()
        elif que == "mete":
            nuevas = _revisa(request.canciones)
            cola.mete(nuevas, None if request.donde == "final" else cola.actual + 1)
            if nuevas and request.donde == "ya":
                cola.suena(cola.actual + 1)
            else:
                cola._adelanta()
    except tele.NoContesta as error:
        raise HTTPException(504, str(error))
    return cola.estado(request.rev)


async def suelta(request: HazRequest) -> dict:
    if _mia(request.cola):
        await tele.suelta()
    return {"aparato": None}
