"""Backend HTTP: envuelve la cola y la sirve al navegador.

La logica de verdad esta en `pipeline` y `jobs`; aqui solo hay transporte.
"""

from __future__ import annotations

import asyncio
import subprocess
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import config, naming, tagger
from .jobs import Manager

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


class AddRequest(BaseModel):
    url: str
    dest: str | None = None
    quality: str = config.DEFAULT_QUALITY
    template: str = naming.DEFAULT_TEMPLATE


class TagsRequest(BaseModel):
    path: str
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


@app.post("/api/add")
async def add(request: AddRequest) -> dict:
    dest = Path(request.dest or config.DEFAULT_DEST).expanduser()
    try:
        dest.mkdir(parents=True, exist_ok=True)
    except OSError as error:
        raise HTTPException(400, f"No puedo escribir en {dest}: {error}")
    try:
        return await manager.add(request.url, dest, request.quality, request.template)
    except Exception as error:
        raise HTTPException(400, f"No pude resolver esa URL: {error}")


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
