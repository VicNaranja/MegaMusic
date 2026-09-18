"""Backend HTTP: envuelve la cola y la sirve al navegador.

La logica de verdad esta en `pipeline` y `jobs`; aqui solo hay transporte.
"""

from __future__ import annotations

import asyncio
import subprocess
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import config, naming, tagger
from .jobs import Manager
from .resolver import resolve as resolve_url

STATIC = Path(__file__).parent / "static"

manager = Manager()


@asynccontextmanager
async def lifespan(app: FastAPI):
    await manager.start()
    try:
        yield
    finally:
        await manager.stop()


app = FastAPI(title=config.APP_NAME, lifespan=lifespan)


class ResolveRequest(BaseModel):
    url: str


class Track(BaseModel):
    url: str
    title: str
    video_id: str = ""
    position: int = 1
    playlist_count: int = 1
    duration: float | None = None


class AddRequest(BaseModel):
    """Solo los tracks que el usuario ha marcado, no la lista entera."""

    tracks: list[Track]
    dest: str | None = None
    quality: str = config.DEFAULT_QUALITY
    template: str = naming.DEFAULT_TEMPLATE


class TagsRequest(BaseModel):
    path: str
    tags: dict


class BulkTagsRequest(BaseModel):
    """Un mismo cambio sobre varios ficheros: corregir el artista de un disco entero."""

    paths: list[str]
    tags: dict


@app.get("/api/state")
async def state() -> dict:
    """Todo lo necesario para pintar la pantalla al abrirla o al reconectar."""
    return {
        "items": manager.snapshot(),
        "dest": str(config.DEFAULT_DEST),
        "quality": config.DEFAULT_QUALITY,
        "template": naming.DEFAULT_TEMPLATE,
        "concurrency": manager.concurrency,
    }


@app.post("/api/resolve")
async def resolve(request: ResolveRequest) -> dict:
    """Expande la URL sin descargar nada, para que se pueda elegir antes."""
    try:
        kind, source, tracks = await asyncio.to_thread(resolve_url, request.url)
    except Exception as error:
        raise HTTPException(400, f"No pude leer esa URL: {error}")
    # Un track sin duracion es un video caido: se marca para no poder elegirlo.
    for track in tracks:
        track["available"] = bool(track.get("url")) and track.get("duration") is not None
    return {"type": kind, "source": source, "tracks": tracks}


@app.post("/api/add")
async def add(request: AddRequest) -> dict:
    if not request.tracks:
        raise HTTPException(400, "No has elegido ningun tema")
    dest = Path(request.dest or config.DEFAULT_DEST).expanduser()
    try:
        dest.mkdir(parents=True, exist_ok=True)
    except OSError as error:
        raise HTTPException(400, f"No puedo escribir en {dest}: {error}")
    items = await manager.add(
        [t.model_dump() for t in request.tracks], dest, request.quality, request.template,
    )
    return {"items": items}


@app.post("/api/cancel/{item_id}")
async def cancel(item_id: str) -> dict:
    if not manager.cancel(item_id):
        raise HTTPException(409, "Ese track ya ha empezado o no existe")
    return {"ok": True}


@app.get("/api/tags")
async def read_tags(path: str) -> dict:
    """Lo que hay escrito en el fichero, para que el editor parta de la verdad."""
    file = Path(path)
    if not file.is_file():
        raise HTTPException(404, "No existe ese fichero")
    return tagger.read_tags(file)


@app.post("/api/tags")
async def write_tags(request: TagsRequest) -> dict:
    """Correccion manual: el caso para el que existe el editor."""
    file = Path(request.path)
    if not file.is_file():
        raise HTTPException(404, "No existe ese fichero")
    frames, problems = await asyncio.to_thread(tagger.write_tags, file, request.tags)
    return {"frames": frames, "problems": problems, "tags": tagger.read_tags(file)}


@app.post("/api/tags/bulk")
async def write_tags_bulk(request: BulkTagsRequest) -> dict:
    """Aplica los mismos campos a varios ficheros; informa fichero a fichero."""
    results = []
    for raw in request.paths:
        file = Path(raw)
        if not file.is_file():
            results.append({"path": raw, "ok": False, "problems": ["no existe"]})
            continue
        frames, problems = await asyncio.to_thread(tagger.write_tags, file, request.tags)
        results.append({"path": raw, "ok": not problems, "frames": frames, "problems": problems})
    return {"results": results, "changed": sum(1 for r in results if r["ok"])}


@app.get("/api/artwork")
async def artwork(path: str) -> Response:
    """La caratula ya embebida en el MP3, para pintarla sin volver a la red."""
    file = Path(path)
    if not file.is_file():
        raise HTTPException(404, "No existe ese fichero")
    data = await asyncio.to_thread(tagger.read_artwork, file)
    if not data:
        raise HTTPException(404, "Ese fichero no tiene caratula")
    return Response(content=data, media_type="image/jpeg",
                    headers={"Cache-Control": "no-cache"})


@app.post("/api/choose-folder")
async def choose_folder() -> dict:
    """Selector nativo: el navegador no da rutas absolutas y aqui hacen falta."""
    script = 'POSIX path of (choose folder with prompt "Donde guardo la musica")'
    try:
        done = await asyncio.to_thread(
            subprocess.run, ["osascript", "-e", script],
            capture_output=True, text=True, timeout=120,
        )
    except subprocess.TimeoutExpired:
        raise HTTPException(408, "El selector se quedo abierto demasiado tiempo")
    if done.returncode != 0:
        return {"cancelled": True}  # el usuario le dio a cancelar
    return {"path": done.stdout.strip().rstrip("/")}


@app.websocket("/ws")
async def websocket(socket: WebSocket) -> None:
    await socket.accept()
    channel = manager.subscribe()
    # Estado completo al conectar: asi la pantalla se recupera sola tras una caida.
    await socket.send_json({"kind": "state", "items": manager.snapshot()})
    try:
        while True:
            await socket.send_json(await channel.get())
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        manager.unsubscribe(channel)


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(STATIC / "index.html")


app.mount("/static", StaticFiles(directory=STATIC), name="static")


def run() -> None:
    """Arranca el servidor. Punto de entrada del comando `vinilo-server`."""
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8765, log_level="warning")


if __name__ == "__main__":
    run()
