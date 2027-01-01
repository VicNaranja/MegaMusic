"""Cola de descargas y bus de eventos.

Secuencial por decision: un worker cada vez. YouTube limita el ritmo, la
ganancia en listas normales es pequena y la interfaz se simplifica mucho al
tener un unico track activo. Subir a varios es cambiar `config.DEFAULT_CONCURRENCY`:
el diseno es el mismo, N tareas consumiendo la misma cola.

Lo que no es negociable es el hilo. yt-dlp bloquea, asi que el trabajo va en
`asyncio.to_thread`; si corriera en el event loop, el servidor dejaria de
responder y de emitir progreso durante cada descarga.
"""

from __future__ import annotations

import asyncio
import json
import shutil
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from . import config, listas, naming, pipeline

PENDING, ACTIVE, DONE, ERROR, CANCELLED = "pending", "active", "done", "error", "cancelled"

# Donde se recuerda la cola entre sesiones.
FICHERO_COLA = config.SUPPORT_DIR / "cola.json"
# Lo que sobrevive a cerrar la app. Ni lo pendiente ni lo activo: al volver a
# abrir, encontrarse descargas arrancando solas seria desconcertante.
GUARDABLES = (DONE, ERROR)

# El mismo limite que ya usaba la CLI: yt-dlp emite cientos de eventos por
# segundo y no tiene sentido empujarlos todos por el socket.
THROTTLE = 0.25
# Si un cliente no consume, se descartan los eventos viejos antes que crecer
# sin limite: el progreso caduca solo.
BACKLOG = 64


@dataclass
class Item:
    """Un track en la cola. Lo que la interfaz pinta en una fila."""

    id: str
    url: str
    title: str
    position: int
    total: int
    video_id: str
    dest: Path
    quality: str
    template: str
    status: str = PENDING
    stage: str = ""
    progress: float = 0.0
    speed: float | None = None
    downloaded: int = 0
    size: int = 0
    path: str | None = None
    error: str | None = None
    notes: list[str] = field(default_factory=list)
    tags: dict = field(default_factory=dict)
    # Ficha de catalogo cuando la fuente es Spotify; vacio si viene de YouTube.
    tags_origen: dict = field(default_factory=dict)
    # Si va a la app Musica, la carpeta que ella vigila. None: se queda en dest.
    musica: Path | None = None
    en_musica: bool = False
    cancion: dict = field(default_factory=dict)  # la ficha del modo Live

    def public(self) -> dict[str, Any]:
        """Lo que viaja al navegador: sin rutas internas ni objetos Path."""
        return {
            "id": self.id, "url": self.url, "title": self.title,
            "video_id": self.video_id,
            "position": self.position, "total": self.total,
            "status": self.status, "stage": self.stage,
            "progress": round(self.progress, 4), "speed": self.speed,
            "downloaded": self.downloaded, "size": self.size,
            "path": self.path, "error": self.error,
            "notes": list(self.notes), "tags": dict(self.tags or self.tags_origen),
            "en_musica": self.en_musica,
        }


class Manager:
    """Guarda la cola, la recorre y avisa a quien este suscrito."""

    def __init__(self, concurrency: int = config.DEFAULT_CONCURRENCY) -> None:
        self.concurrency = max(1, concurrency)
        self.items: dict[str, Item] = {}
        self.order: list[str] = []
        self._pending: asyncio.Queue[str] = asyncio.Queue()
        self._subscribers: set[asyncio.Queue] = set()
        self._workers: list[asyncio.Task] = []
        self._loop: asyncio.AbstractEventLoop | None = None

    # -- memoria entre sesiones -------------------------------------------

    def guarda(self) -> None:
        """Deja en disco lo ya descargado, para reencontrarlo al volver."""
        pendiente = [self.items[i].public() for i in self.order
                     if self.items[i].status in GUARDABLES]
        try:
            config.SUPPORT_DIR.mkdir(parents=True, exist_ok=True)
            FICHERO_COLA.write_text(json.dumps(pendiente, ensure_ascii=False))
        except OSError:
            pass  # no poder recordar la cola no debe romper nada

    def recupera(self) -> int:
        """Vuelve a poner en la lista lo que quedo de la sesion anterior.

        Lo que ya no este en disco se descarta: una fila que apunta a un fichero
        borrado desde el Finder no sirve de nada.
        """
        try:
            guardados = json.loads(FICHERO_COLA.read_text())
        except (OSError, ValueError):
            return 0

        for datos in guardados:
            ruta = datos.get("path") or ""
            if not ruta or not Path(ruta).is_file():
                continue
            item = Item(
                id=datos.get("id") or uuid.uuid4().hex[:12],
                url=datos.get("url") or "",
                title=datos.get("title") or "",
                position=datos.get("position") or 1,
                total=datos.get("total") or 1,
                video_id=datos.get("video_id") or "",
                dest=Path(ruta).parent,
                quality=config.DEFAULT_QUALITY,
                template=naming.DEFAULT_TEMPLATE,
                status=datos.get("status") or DONE,
                progress=1.0,
                path=ruta,
                error=datos.get("error"),
                notes=list(datos.get("notes") or []),
                tags=dict(datos.get("tags") or {}),
            )
            self.items[item.id] = item
            self.order.append(item.id)
        return len(self.order)

    # -- ciclo de vida ----------------------------------------------------

    async def start(self) -> None:
        self._loop = asyncio.get_running_loop()
        self.recupera()
        self._workers = [asyncio.create_task(self._worker(n)) for n in range(self.concurrency)]

    async def stop(self) -> None:
        for task in self._workers:
            task.cancel()
        await asyncio.gather(*self._workers, return_exceptions=True)
        self._workers.clear()

    # -- suscripcion ------------------------------------------------------

    def subscribe(self) -> asyncio.Queue:
        channel: asyncio.Queue = asyncio.Queue(maxsize=BACKLOG)
        self._subscribers.add(channel)
        return channel

    def unsubscribe(self, channel: asyncio.Queue) -> None:
        self._subscribers.discard(channel)

    def emit(self, kind: str, **data: Any) -> None:
        """Publica un evento. Corre siempre en el event loop."""
        event = {"kind": kind, **data}
        for channel in list(self._subscribers):
            try:
                channel.put_nowait(event)
            except asyncio.QueueFull:
                # Cliente lento: tiramos lo mas viejo, que es progreso caducado.
                try:
                    channel.get_nowait()
                    channel.put_nowait(event)
                except (asyncio.QueueEmpty, asyncio.QueueFull):
                    pass

    def emit_from_thread(self, kind: str, **data: Any) -> None:
        """Version para el hilo del worker: no se puede tocar el loop directamente."""
        if self._loop is not None:
            self._loop.call_soon_threadsafe(lambda: self.emit(kind, **data))

    # -- API de la cola ---------------------------------------------------

    def snapshot(self) -> list[dict]:
        return [self.items[i].public() for i in self.order]

    async def add(
        self,
        tracks: list[dict],
        dest: Path,
        quality: str = config.DEFAULT_QUALITY,
        template: str = naming.DEFAULT_TEMPLATE,
        musica: Path | None = None,
    ) -> list[dict]:
        """Encola los tracks que el usuario ha elegido. Resolver es cosa aparte."""
        added: list[Item] = []
        for track in tracks:
            item = Item(
                id=uuid.uuid4().hex[:12],
                url=track["url"],
                title=track["title"],
                position=track.get("position") or 1,
                total=track.get("playlist_count") or len(tracks),
                video_id=track.get("video_id") or "",
                tags_origen=track.get("tags") or {},
                dest=Path(dest),
                quality=quality,
                template=template,
                musica=musica,
                cancion=track.get("cancion") or {},
            )
            self.items[item.id] = item
            self.order.append(item.id)
            added.append(item)
            await self._pending.put(item.id)

        payload = [i.public() for i in added]
        self.emit("added", items=payload)
        return payload

    def remove(self, ids: list[str]) -> int:
        """Quita filas de la cola. No borra nada del disco: solo deja de listarlas.

        Lo que aun no ha empezado queda marcado como cancelado ademas, para que
        el worker lo salte cuando le llegue el turno.
        """
        quitados = []
        for item_id in ids:
            item = self.items.get(item_id)
            if item is None:
                continue
            if item.status == PENDING:
                item.status = CANCELLED
            elif item.status == ACTIVE:
                continue  # se esta descargando ahora mismo: no se toca
            self.items.pop(item_id, None)
            if item_id in self.order:
                self.order.remove(item_id)
            quitados.append(item_id)
        if quitados:
            self.emit("removed", ids=quitados)
            self.guarda()
        return len(quitados)

    def finished_ids(self) -> list[str]:
        """Lo ya terminado, para el boton de limpiar."""
        return [i for i in self.order
                if self.items[i].status in (DONE, ERROR, CANCELLED)]

    def removable_ids(self) -> list[str]:
        """Todo menos lo que se esta descargando ahora mismo.

        yt-dlp no se interrumpe limpio, asi que el track activo se queda; lo
        que aun espera turno si se puede tirar.
        """
        return [i for i in self.order if self.items[i].status != ACTIVE]

    def cancel(self, item_id: str) -> bool:
        """Solo cancela lo que aun no ha empezado: yt-dlp no se interrumpe limpio."""
        item = self.items.get(item_id)
        if not item or item.status != PENDING:
            return False
        item.status = CANCELLED
        self.emit("update", item=item.public())
        return True

    # -- el worker --------------------------------------------------------

    def _hook(self, item: Item):
        """Hook de progreso de yt-dlp. Corre en el hilo, no en el loop."""
        last = 0.0

        def report(event: dict) -> None:
            nonlocal last
            status = event.get("status")
            if status == "downloading":
                now = time.monotonic()
                if now - last < THROTTLE:
                    return
                last = now
                done = event.get("downloaded_bytes") or 0
                size = event.get("total_bytes") or event.get("total_bytes_estimate") or 0
                item.stage = "descargando"
                item.downloaded, item.size = done, size
                item.progress = (done / size) if size else 0.0
                item.speed = event.get("speed")
            elif status == "finished":
                item.stage = "convirtiendo"
                item.progress = 1.0
                item.speed = None
            elif status == "started":  # postprocessor
                item.stage = "convirtiendo"
            else:
                return
            self.emit_from_thread("update", item=item.public())

        return report

    async def _worker(self, number: int) -> None:
        while True:
            item_id = await self._pending.get()
            item = self.items.get(item_id)
            try:
                if item is None or item.status == CANCELLED:
                    continue
                await self._run(item)
            except asyncio.CancelledError:
                raise
            except Exception as error:  # nunca dejar morir al worker
                if item is not None:
                    item.status, item.error = ERROR, f"{type(error).__name__}: {error}"
                    self.emit("update", item=item.public())
                    self.guarda()
            finally:
                self._pending.task_done()

    async def _a_musica(self, item: Item, result: pipeline.Result) -> None:
        """Lleva el MP3 recien bajado a la carpeta que vigila Musica.

        Si no se puede (el disco de la biblioteca sin montar, por ejemplo), el
        fichero se queda en la carpeta de descargas y se dice donde.
        """
        try:
            final = naming.unique_path(item.musica / result.path.name)
            result.path = Path(await asyncio.to_thread(
                shutil.move, str(result.path), str(final)))
            result.placed = True
            item.en_musica = True
            listas.apunta_en_musica(item.cancion)
            self.emit("listas")
            result.notes.append("movido a la carpeta de Música")
        except OSError as error:
            result.notes.append(f"no se pudo mover a Música ({error.strerror or error}): "
                                f"está en {result.path.parent}")

    async def _run(self, item: Item) -> None:
        item.status, item.stage = ACTIVE, "resolviendo"
        self.emit("update", item=item.public())

        track = {"url": item.url, "title": item.title,
                 "position": item.position, "playlist_count": item.total,
                 "tags": item.tags_origen or None}
        try:
            result = await asyncio.to_thread(
                pipeline.process, track, item.dest, item.quality, item.template, self._hook(item),
            )
        except Exception as error:
            # Solo se llega aqui si fallo la descarga: todo lo posterior degrada.
            item.status, item.stage = ERROR, ""
            item.error = f"{type(error).__name__}: {error}"
            self.emit("update", item=item.public())
            self.guarda()
            return

        if item.musica:
            await self._a_musica(item, result)

        item.status, item.stage = DONE, ""
        item.progress = 1.0
        item.speed = None
        item.path = str(result.path)
        item.notes = result.notes
        item.tags = result.tags
        # `placed=False` significa que el MP3 existe pero se quedo en el temporal.
        if not result.placed:
            item.notes.append("el fichero se quedo en la carpeta temporal")
        self.emit("update", item=item.public())
        self.guarda()
