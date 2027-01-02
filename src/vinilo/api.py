"""Backend HTTP: envuelve la cola y la sirve al navegador.

La logica de verdad esta en `pipeline` y `jobs`; aqui solo hay transporte.
"""

from __future__ import annotations

import asyncio
import os
import shutil
import socket
import subprocess
import threading
import time
import urllib.error
import webbrowser
from contextlib import asynccontextmanager, contextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from concurrent.futures import ThreadPoolExecutor

from . import alternativas, archivos, buscador, canales, config, deezer, escuchar, listas as mis_listas, live, movil, naming, podcasts, spotify, tagger, tele
from .jobs import Manager
from .resolver import resolve as resolve_url

STATIC = Path(__file__).parent / "static"

manager = Manager()


@asynccontextmanager
async def lifespan(app: FastAPI):
    await manager.start()
    await movil.al_abrir()
    try:
        yield
    finally:
        await tele.suelta()
        await movil.apaga()
        await manager.stop()


app = FastAPI(title=config.APP_NAME, lifespan=lifespan)


class CancionRequest(BaseModel):
    """Una cancion de catalogo a la que aun hay que buscarle el video."""

    tags: dict
    # Opcional: sin esto, probar obligaba a cambiar el ajuste guardado, con el
    # riesgo de dejar el destino del usuario apuntando a otro sitio.
    dest: str | None = None


class SonarRequest(BaseModel):
    """Lo que hace falta para que suene: el video, o la cancion para buscarlo."""

    video_id: str = ""
    artist: str = ""
    title: str = ""
    duration: float | None = None
    clave: str = ""   # solo las que vinieron de Musica: por si hay que tirar del disco
    local: bool = False   # esas, del disco siempre que este el archivo


class CancionLive(BaseModel):
    """Una cancion tal como la maneja el modo Live, y como se guarda en una lista."""

    clave: str
    titulo: str
    artista: str = ""
    album: str = ""
    duracion: float | None = None
    portada: str | None = None
    video_id: str = ""
    # La ficha de catalogo; no la hay si la cancion salio de buscar en YouTube.
    tags: dict | None = None
    # Solo los episodios de podcast: de donde sale. Se lo pide el reproductor
    # a quien lo publica; este servidor nunca abre esa direccion.
    audio: str = ""
    # Solo los videos de YouTube: de que canal es.
    canal: str = ""
    # Solo si su video se ha elegido aparte: con que cancion se compara (titulo,
    # artista, duracion; `musica` si vino de la app Musica), como se llama el
    # video, y si falta que el usuario diga que es ese.
    original: dict | None = None
    video: str = ""
    duda: bool = False


class ListaRequest(BaseModel):
    nombre: str
    canciones: list[CancionLive] = []
    # Al crearla: si es una carpeta de listas o, si no, en cual va.
    carpeta: bool = False
    en: str = ""
    artista: bool = False   # en Mis artistas, y no en Mis listas


class MoverRequest(BaseModel):
    en: str = ""      # la carpeta; vacio, fuera de todas
    antes: str = ""   # la lista que le queda detras; vacio, al final
    artista: bool | None = None   # a que seccion; sin decirlo, no cambia


class PasarRequest(BaseModel):
    desde: str
    claves: list[str]


class CancionesRequest(BaseModel):
    canciones: list[CancionLive]


class SeguirRequest(BaseModel):
    sigue: bool


class AlternativasRequest(BaseModel):
    titulo: str
    artista: str = ""
    duracion: float | None = None
    texto: str = ""   # lo que se busca, si no es eso


class CambiarRequest(BaseModel):
    clave: str
    cancion: CancionLive


class ClavesRequest(BaseModel):
    claves: list[str]


class PuntoRequest(BaseModel):
    """Por que segundo va un video largo, y a que hora se oyo."""

    cancion: CancionLive
    t: float
    cuando: float


class ResolveRequest(BaseModel):
    url: str
    # El usuario ha pedido expresamente expandir el mix que traia la URL.
    todo: bool = False


class Track(BaseModel):
    url: str
    title: str
    video_id: str = ""
    position: int = 1
    playlist_count: int = 1
    duration: float | None = None
    # Relleno solo cuando la fuente es Spotify: manda sobre lo que diga YouTube.
    tags: dict | None = None


class AddRequest(BaseModel):
    """Solo los tracks que el usuario ha marcado, no la lista entera."""

    tracks: list[Track]
    dest: str | None = None
    quality: str = config.DEFAULT_QUALITY
    template: str = naming.DEFAULT_TEMPLATE


class TagsRequest(BaseModel):
    path: str
    tags: dict


class SettingsRequest(BaseModel):
    dest: str | None = None
    quality: str | None = None
    itunes_dir: str | None = None
    # Modo Live: al acabarse la cola, seguir con canciones relacionadas.
    seguir: bool | None = None
    aleatorio: bool | None = None  # barajar lo que entra en la cola del Mac
    mix: bool | None = None  # enlazar cada cancion con la siguiente, solo en el Mac
    # Ancho en px de las columnas laterales de Live; {} vuelve a los de fabrica.
    anchos: dict[str, float] | None = None
    letra: float | None = None  # 1 es el tamano normal
    velocidad: float | None = None  # solo la de los videos largos
    listas_abc: bool | None = None  # mis listas por su nombre, y no como se han puesto
    listas_filas: bool | None = None  # mis listas en filas, y no con las caratulas en grande
    calidad_tele: int | None = None  # la altura del video en el Chromecast
    video: bool | None = None  # ver en la cola el video de lo que suena
    mi_disco: bool | None = None  # las que vinieron de Musica, del disco y no de YouTube
    video_grande: bool | None = None  # y llenando la ventana, cuando es estrecha


class MoveRequest(BaseModel):
    path: str


class MoveManyRequest(BaseModel):
    paths: list[str]


class RemoveRequest(BaseModel):
    ids: list[str]


class BulkTagsRequest(BaseModel):
    """Un mismo cambio sobre varios ficheros: corregir el artista de un disco entero."""

    paths: list[str]
    tags: dict


@app.get("/api/state")
async def state() -> dict:
    """Todo lo necesario para pintar la pantalla al abrirla o al reconectar."""
    ajustes = config.load_settings()
    return {
        "items": manager.snapshot(),
        "dest": ajustes["dest"],
        "quality": ajustes["quality"],
        "itunes_dir": ajustes["itunes_dir"],
        # Vacia a proposito: calcularla mira el disco de la biblioteca y eso
        # dispara el permiso de macOS. Se pide solo al pulsar el boton.
        "itunes_sugerida": "",
        "template": naming.DEFAULT_TEMPLATE,
        "concurrency": manager.concurrency,
    }


@app.post("/api/settings")
async def settings(request: SettingsRequest) -> dict:
    """Los ajustes se recuerdan entre sesiones; el destino ya no se pierde."""
    return config.save_settings(request.model_dump(exclude_none=True))


@app.get("/api/itunes/sugerencia")
async def sugerencia() -> dict:
    """Donde crear la carpeta. Mira el disco, asi que solo cuando se pregunta."""
    return {"path": config.sugerencia_autoadd(), "detectada": config.detecta_autoadd()}


@app.post("/api/itunes/crear")
async def crear_autoadd() -> dict:
    """Crea la carpeta de auto-anadir cuando Musica todavia no la ha creado.

    Pasa si nunca se importo un fichero local. Musica la vigila igual en cuanto
    existe, siempre que este activado copiar a la carpeta multimedia.
    """
    carpeta = Path(config.sugerencia_autoadd())
    try:
        carpeta.mkdir(parents=True, exist_ok=True)
    except OSError as error:
        raise HTTPException(400, f"No pude crearla: {error}")
    return config.save_settings({"itunes_dir": str(carpeta)})


def _carpeta_musica() -> Path:
    """La carpeta de auto-anadir, ya validada. Lanza si no se puede usar."""
    carpeta = Path(config.load_settings()["itunes_dir"] or "")
    if not carpeta.name:
        raise HTTPException(400, "No has configurado la carpeta de Musica")
    if not carpeta.is_dir():
        # Lo normal es que el disco de la biblioteca no este montado.
        raise HTTPException(400, f"La carpeta configurada no existe: {carpeta}")
    return carpeta


async def _mueve(origen: Path, carpeta: Path) -> Path:
    final = naming.unique_path(carpeta / origen.name)
    # Puede cruzar de disco (biblioteca en un volumen externo), asi que move.
    await asyncio.to_thread(shutil.move, str(origen), str(final))
    return final


@app.post("/api/itunes/mover")
async def mover_a_itunes(request: MoveRequest) -> dict:
    """Mueve el MP3 a la carpeta que Musica vigila. Ella se encarga del resto."""
    origen = Path(request.path)
    if not origen.is_file():
        raise HTTPException(404, "Ese fichero ya no esta donde estaba")
    try:
        final = await _mueve(origen, _carpeta_musica())
    except OSError as error:
        raise HTTPException(400, f"No pude moverlo: {error}")
    return {"path": str(final)}


@app.post("/api/itunes/mover-varios")
async def mover_varios(request: MoveManyRequest) -> dict:
    """Lo mismo para una seleccion. Un fichero que falle no detiene a los demas."""
    carpeta = _carpeta_musica()  # se valida una vez, no una por fichero
    resultados = []
    for raw in request.paths:
        origen = Path(raw)
        if not origen.is_file():
            resultados.append({"path": raw, "ok": False, "error": "ya no esta donde estaba"})
            continue
        try:
            final = await _mueve(origen, carpeta)
        except OSError as error:
            resultados.append({"path": raw, "ok": False, "error": str(error)})
            continue
        resultados.append({"path": raw, "ok": True, "final": str(final)})
    return {"results": resultados, "moved": sum(1 for r in resultados if r["ok"])}


# Varias busquedas a la vez: son consultas sueltas y de una en una una lista
# de cincuenta tardaria un minuto largo.
BUSQUEDAS_A_LA_VEZ = 6


def _empareja(canciones: list[dict], avisa) -> list[dict]:
    """Busca en YouTube el video de cada cancion de Spotify."""
    total = len(canciones)
    hechas = 0

    def una(par):
        indice, cancion = par
        hallado = buscador.busca(cancion["artist"], cancion["title"], cancion.get("duration"))
        return indice, cancion, hallado

    tracks: list[dict | None] = [None] * total
    with ThreadPoolExecutor(max_workers=BUSQUEDAS_A_LA_VEZ) as pool:
        for indice, cancion, hallado in pool.map(una, enumerate(canciones)):
            hechas += 1
            avisa(hechas, total)
            tracks[indice] = {
                "video_id": hallado["video_id"] if hallado else "",
                "url": hallado["url"] if hallado else "",
                "title": f"{cancion['artist']} - {cancion['title']}".strip(" -"),
                "position": indice + 1,
                "playlist_count": total,
                "duration": cancion.get("duration"),
                # Lo que de verdad aporta Spotify: la ficha de catalogo.
                "tags": cancion,
                # Sin candidato no hay nada que bajar; la interfaz lo atenua.
                "available": bool(hallado),
                "encontrado": {
                    "titulo": hallado["title"], "canal": hallado["uploader"],
                    "duracion": hallado["duration"], "nota": hallado["nota"],
                } if hallado else None,
            }
    return [t for t in tracks if t]


@app.get("/api/youtube")
async def busca_youtube(q: str, cuantos: int = 50, orden: str = "", largos: bool = False) -> dict:
    """Busqueda libre en YouTube: lo que devuelva, para elegir a ojo."""
    try:
        if orden == "fecha":
            videos = await asyncio.to_thread(buscador.busca_recientes, q, largos=largos)
        elif largos:
            videos = await asyncio.to_thread(buscador.busca_largos, q)
        else:
            videos = await asyncio.to_thread(buscador.busca_libre, q, cuantos)
    except Exception as error:
        raise HTTPException(502, f"No pude buscar en YouTube: {error}")
    return {"videos": _videos(videos)}


def _videos(videos: list[dict]) -> list[dict]:
    return [{
        "video_id": v["video_id"], "url": v["url"], "title": v["title"],
        "uploader": v["uploader"], "duration": v["duration"],
        "subido": v.get("subido"), "canal": v.get("canal") or "",
        "position": i + 1, "playlist_count": len(videos),
        "available": bool(v["url"]),
    } for i, v in enumerate(videos)]


@app.get("/api/radio-youtube")
async def radio_youtube(q: str) -> dict:
    """La radio de YouTube Music para una cancion o un artista."""
    try:
        return {"videos": _videos(await asyncio.to_thread(live.radio, q))}
    except Exception as error:
        raise HTTPException(502, f"No pude poner la radio de YouTube: {error}")


@app.get("/api/radio-deezer")
async def radio_deezer(q: str) -> dict:
    """La radio de Deezer para un artista, o para quien canta una cancion."""
    try:
        artista, canciones = await asyncio.to_thread(deezer.radio, q)
    except Exception as error:
        raise HTTPException(502, f"No pude poner la radio de Deezer: {error}")
    return {"artista": artista, "canciones": canciones}


@app.get("/api/podcasts")
async def busca_podcasts(q: str) -> dict:
    """Programas del directorio, por nombre."""
    try:
        return {"listas": await asyncio.to_thread(podcasts.busca, q)}
    except Exception as error:
        raise HTTPException(502, f"No pude buscar podcasts: {error}")


@app.get("/api/siguiendo")
async def siguiendo() -> dict:
    """Los podcasts y canales que se siguen, y lo que trae de nuevo cada uno."""
    programas, suyos = await asyncio.gather(
        asyncio.to_thread(podcasts.mios), asyncio.to_thread(canales.mios))
    return {"listas": sorted([*programas, *suyos], key=lambda s: s["ultimo"], reverse=True)}


async def _episodios(programa_id: int) -> tuple[dict, list[dict]]:
    try:
        return await asyncio.to_thread(podcasts.episodios, programa_id)
    except podcasts.NoEsta as error:
        raise HTTPException(404, str(error))
    except Exception as error:
        raise HTTPException(502, f"No pude leer los episodios: {error}")


def _vistos(seguidos, cual, **campos) -> None:
    """Se han ensenado. Si no se puede apuntar, seguiran saliendo como nuevos."""
    try:
        seguidos.cambia(cual, **campos)
    except OSError:
        pass


@app.get("/api/podcasts/{programa_id}")
async def episodios(programa_id: int) -> dict:
    """Los episodios de un programa. Si se sigue, desde ahora cuentan como vistos."""
    programa, suyos = await _episodios(programa_id)
    seguido = podcasts.seguidos.uno(programa_id)
    if seguido:
        _vistos(podcasts.seguidos, programa_id, visto=max(seguido["visto"], podcasts.ultimo(suyos)))
    return {"titulo": programa["titulo"], "sigue": bool(seguido), "canciones": [
        {**e, "nuevo": bool(seguido) and (e["subido"] or 0) > seguido["visto"]} for e in suyos]}


@app.post("/api/podcasts/{programa_id}/seguir")
async def sigue_podcast(programa_id: int, request: SeguirRequest) -> dict:
    try:
        if request.sigue:
            programa, suyos = await _episodios(programa_id)
            podcasts.seguidos.pone({**programa, "visto": podcasts.ultimo(suyos)})
        else:
            podcasts.seguidos.quita(programa_id)
    except OSError as error:
        raise HTTPException(500, f"No he podido guardarlo: {error}")
    return await siguiendo()


@app.get("/api/canales")
async def busca_canales(q: str) -> dict:
    """Canales de YouTube, por nombre."""
    try:
        return {"listas": await asyncio.to_thread(canales.busca, q)}
    except Exception as error:
        raise HTTPException(502, f"No pude buscar canales: {error}")


async def _del_canal(hace, *datos):
    try:
        return await asyncio.to_thread(hace, *datos)
    except canales.NoEsta as error:
        raise HTTPException(404, str(error))
    except Exception as error:
        raise HTTPException(502, f"No pude leer el canal: {error}")


@app.get("/api/canales/{canal_id}")
async def videos_canal(canal_id: str, desde: int = 0, largos: bool = False) -> dict:
    """Los videos de un canal, del mas nuevo al mas viejo y por tandas."""
    ficha, videos, hasta = await _del_canal(canales.videos, canal_id, max(desde, 0), largos)
    seguido, nuevos = canales.seguidos.uno(canal_id), set()
    if seguido and not desde:
        ids = await _del_canal(canales.primeros, canal_id)
        nuevos = set(canales.nuevos(seguido, ids))
        if ids:
            _vistos(canales.seguidos, canal_id, vistos=ids)
    return {"titulo": ficha["titulo"], "sigue": bool(seguido), "hasta": hasta, "videos": [
        {**v, "nuevo": v["video_id"] in nuevos} for v in _videos(videos)]}


@app.post("/api/canales/{canal_id}/seguir")
async def sigue_canal(canal_id: str, request: SeguirRequest) -> dict:
    try:
        if request.sigue:
            ids = await _del_canal(canales.primeros, canal_id)
            ficha, _, _ = await _del_canal(canales.videos, canal_id)
            canales.seguidos.pone({**ficha, "vistos": ids})
        else:
            canales.seguidos.quita(canal_id)
    except OSError as error:
        raise HTTPException(500, f"No he podido guardarlo: {error}")
    return await siguiendo()


@app.get("/api/canciones")
async def busca_canciones(q: str, limite: int = 50) -> dict:
    """Canciones sueltas del catalogo, para el modo Live."""
    try:
        return {"canciones": await asyncio.to_thread(deezer.busca_canciones, q, limite)}
    except Exception as error:
        raise HTTPException(502, f"No pude buscar canciones: {error}")


@app.get("/api/temas")
async def busca_tema(q: str, limite: int = 100) -> dict:
    """Canciones de un genero, una epoca o cualquier palabra clave."""
    try:
        return {"canciones": await asyncio.to_thread(deezer.busca_tema, q, limite)}
    except Exception as error:
        raise HTTPException(502, f"No pude buscar canciones de eso: {error}")


@app.get("/api/listas")
async def listas(q: str, limite: int = 24) -> dict:
    """Listas publicas que encajan con lo que se escriba."""
    try:
        return {"listas": await asyncio.to_thread(deezer.busca_listas, q, limite)}
    except Exception as error:
        raise HTTPException(502, f"No pude buscar listas: {error}")


@app.get("/api/discos")
async def discos(q: str, limite: int = 24) -> dict:
    """Discos que encajan con lo que se escriba."""
    try:
        return {"listas": await asyncio.to_thread(deezer.busca_discos, q, limite)}
    except Exception as error:
        raise HTTPException(502, f"No pude buscar discos: {error}")


@app.get("/api/discos/{disco_id}")
async def canciones_disco(disco_id: str) -> dict:
    """Canciones de un disco, ya con album, ano, genero y numero de pista."""
    try:
        titulo, temas = await asyncio.to_thread(deezer.lee_disco, disco_id)
    except Exception as error:
        raise HTTPException(502, f"No pude leer ese disco: {error}")
    return {"titulo": titulo, "canciones": temas}


@app.get("/api/listas/{lista_id}")
async def canciones(lista_id: str) -> dict:
    """Canciones de una lista. No se busca nada en YouTube todavia: con listas
    de cien temas eso serian treinta segundos de espera para ver un listado."""
    try:
        titulo, temas = await asyncio.to_thread(deezer.lee_lista, lista_id)
    except Exception as error:
        raise HTTPException(502, f"No pude leer esa lista: {error}")
    return {"titulo": titulo, "canciones": temas}


@app.post("/api/listas/encolar")
async def encola_cancion(request: CancionRequest) -> dict:
    """Busca el video de una cancion de catalogo y la mete en la cola."""
    tags = dict(request.tags)
    # La ficha completa (pista, ano, genero) solo se pide de lo que se descarga.
    tags = await asyncio.to_thread(deezer.completa, tags)

    hallado = await asyncio.to_thread(
        buscador.busca, tags.get("artist", ""), tags.get("title", ""), tags.get("duration"))
    if not hallado:
        raise HTTPException(404, "No he encontrado esa canción en YouTube")

    ajustes = config.load_settings()
    dest = Path(request.dest or ajustes["dest"]).expanduser()
    dest.mkdir(parents=True, exist_ok=True)
    items = await manager.add([{
        "url": hallado["url"],
        "video_id": hallado["video_id"],
        "title": f"{tags.get('artist','')} - {tags.get('title','')}".strip(" -"),
        "position": 1,
        "playlist_count": 1,
        "tags": tags,
    }], dest, ajustes["quality"], naming.DEFAULT_TEMPLATE)
    # Mismas claves que en el emparejado en bloque: una sola forma de leerlo.
    return {"items": items, "encontrado": {
        "titulo": hallado["title"], "canal": hallado["uploader"],
        "duracion": hallado["duration"], "nota": hallado["nota"],
    }}


@app.post("/api/resolve")
async def resolve(request: ResolveRequest) -> dict:
    """Expande la URL sin descargar nada, para que se pueda elegir antes."""
    # El contador corre en el hilo del resolve y publica por el socket, que es
    # lo unico que la pagina tiene abierto mientras espera la respuesta.
    def pagina(n: int) -> None:
        # Solo el numero de pagina: multiplicarlo por un tamano supuesto daba
        # cifras infladas (2200 "temas" para una lista de 527).
        manager.emit_from_thread("resolviendo", paginas=n)

    manager.emit("resolviendo", paginas=0)

    # Spotify va por otro camino: de ahi salen metadatos, no videos.
    if spotify.es_spotify(request.url):
        try:
            tipo, fuente, canciones = await asyncio.to_thread(spotify.lee, request.url)
            def avisa(hechas: int, total: int) -> None:
                manager.emit_from_thread("emparejando", hechas=hechas, total=total)
            tracks = await asyncio.to_thread(_empareja, canciones, avisa)
        except spotify.SinCredenciales as error:
            raise HTTPException(400, str(error))
        except Exception as error:
            raise HTTPException(400, f"No pude leer esa lista de Spotify: {error}")
        finally:
            manager.emit("resuelto")
        sin_video = sum(1 for t in tracks if not t["available"])
        return {"type": tipo, "source": fuente, "tracks": tracks,
                "aviso": "spotify", "sin_video": sin_video}

    try:
        kind, source, tracks, aviso = await asyncio.to_thread(
            resolve_url, request.url, request.todo, pagina)
    except Exception as error:
        raise HTTPException(400, f"No pude leer esa URL: {error}")
    finally:
        # Pase lo que pase, la pagina deja de esperar.
        manager.emit("resuelto")

    # Un track sin duracion es un video caido: se marca para no poder elegirlo.
    for track in tracks:
        track["available"] = bool(track.get("url")) and track.get("duration") is not None
    return {"type": kind, "source": source, "tracks": tracks, "aviso": aviso}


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


@app.post("/api/items/quitar")
async def quitar(request: RemoveRequest) -> dict:
    """Saca filas de la cola sin tocar los ficheros descargados."""
    return {"removed": manager.remove(request.ids)}


@app.post("/api/items/borrar")
async def borrar(request: RemoveRequest) -> dict:
    """Quita de la cola y manda los ficheros a la papelera.

    Distinto de /quitar, que solo deja de listarlos. Aqui se tocan los MP3, por
    eso van a la papelera y no se borran: recuperarlos tiene que ser un clic.
    """
    resultados = []
    for item_id in request.ids:
        item = manager.items.get(item_id)
        if item is None:
            resultados.append({"id": item_id, "ok": False, "error": "ya no está en la cola"})
            continue
        if item.status == "active":
            resultados.append({"id": item_id, "ok": False, "error": "se está descargando"})
            continue
        if item.path and Path(item.path).is_file():
            try:
                await asyncio.to_thread(config.a_la_papelera, Path(item.path))
            except OSError as error:
                resultados.append({"id": item_id, "ok": False, "error": str(error)})
                continue
        resultados.append({"id": item_id, "ok": True})

    # De la cola solo salen los que se han podido llevar.
    borrados = [r["id"] for r in resultados if r["ok"]]
    manager.remove(borrados)
    return {"results": resultados, "borrados": len(borrados)}


@app.post("/api/items/limpiar")
async def limpiar(todo: bool = False) -> dict:
    """Vacia la cola. Por defecto solo lo terminado; con `todo`, tambien la espera.

    Nunca se lleva el track que se esta descargando: cortarlo a medias dejaria
    un fichero incompleto en la carpeta temporal.
    """
    ids = manager.removable_ids() if todo else manager.finished_ids()
    # Contar antes de quitar: dentro del dict, remove() ya habria vaciado order.
    quedan = len(manager.order) - len(ids)
    return {"removed": manager.remove(ids), "quedan": quedan}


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


def _mp3_existente(ruta: str) -> Path:
    """Valida que sea un MP3 que esta de verdad ahi antes de servirlo o abrirlo."""
    fichero = Path(ruta)
    if fichero.suffix.lower() != ".mp3" or not fichero.is_file():
        raise HTTPException(404, "No existe ese MP3")
    return fichero


@app.get("/api/audio")
async def audio(path: str) -> FileResponse:
    """Sirve el MP3 para poder escucharlo sin salir de la aplicacion.

    FileResponse manda Accept-Ranges, que es lo que necesita el reproductor
    del navegador para poder saltar por la cancion en vez de tragarsela entera.
    """
    fichero = _mp3_existente(path)
    return FileResponse(fichero, media_type="audio/mpeg", filename=fichero.name)


@app.post("/api/live/prepara")
async def prepara(request: SonarRequest) -> dict:
    """Deja una cancion lista para sonar y devuelve que video es.

    Se llama al pulsarla y tambien con la siguiente de la cola, para que al
    llegar su turno arranque sin esperas. Con `local`, lo que hay que poner es el
    fichero del usuario.
    """
    respaldo = {"video_id": request.video_id, "duration": None, "local": True}
    if request.clave and not request.video_id:
        await archivo_live(request.clave)   # si no esta, lo dice
        return respaldo
    if request.clave and request.local and await asyncio.to_thread(archivos.de, request.clave):
        return respaldo
    try:
        return await _averigua(request)
    except HTTPException:
        if request.clave and await asyncio.to_thread(archivos.de, request.clave):
            return respaldo
        raise


async def _averigua(request: SonarRequest) -> dict:
    video_id = request.video_id
    try:
        if not video_id:
            hallado = await asyncio.to_thread(
                live.encuentra, request.artist, request.title, request.duration)
            if not hallado:
                raise HTTPException(404, "No he encontrado esa canción en YouTube")
            video_id = hallado["video_id"]
        origen = await asyncio.to_thread(live.fuente, video_id)
    except HTTPException:
        raise
    except live.NoSuena as error:
        raise HTTPException(409, str(error))
    except Exception as error:
        raise HTTPException(502, f"No pude buscarla en YouTube: {error}")
    return {"video_id": video_id, "duration": origen.duracion}


@app.get("/api/live/relacionadas/{video_id}")
async def relacionadas(video_id: str) -> dict:
    """Canciones parecidas a la que suena, segun el mix de YouTube."""
    try:
        return {"videos": await asyncio.to_thread(live.relacionadas, video_id)}
    except Exception as error:
        raise HTTPException(502, f"No pude buscar canciones relacionadas: {error}")


@contextmanager
def _youtube_contesta():
    """Convierte los tropiezos con YouTube en una respuesta que se entienda."""
    try:
        yield
    except live.NoSuena as error:
        raise HTTPException(409, str(error))
    except urllib.error.HTTPError as error:
        raise HTTPException(416 if error.code == 416 else 502, f"YouTube responde {error.code}")
    except (OSError, ValueError) as error:
        raise HTTPException(502, f"Se ha cortado la conexión con YouTube: {error}")


async def _lista(video_id: str, altura: int = 0) -> Response:
    with _youtube_contesta():
        lista = await asyncio.to_thread(live.indice, video_id, altura)
    if not lista:
        raise HTTPException(404, "Ese vídeo no viene por partes")
    return Response(lista, media_type="application/vnd.apple.mpegurl",
                    headers={"Cache-Control": "no-store"})


async def _trozos(video_id: str, request: Request, altura: int = 0) -> Response:
    desde, hasta = live.lee_rango(request.headers.get("range"))
    with _youtube_contesta():
        trozos, fin, total, tipo = await asyncio.to_thread(live.abre, video_id, desde, hasta, altura)
    return StreamingResponse(trozos, status_code=206, media_type=tipo, headers={
        "Accept-Ranges": "bytes",
        "Content-Range": f"bytes {desde}-{fin}/{total}",
        "Content-Length": str(fin - desde + 1),
        "Cache-Control": "no-store",
    })


@app.get("/api/live/indice/{video_id}.m3u8")
async def indice_live(video_id: str) -> Response:
    """Lo largo, por partes. Si ese video no trae indice, se dice.

    Redirigir a su audio no vale: WebKit lo sigue tratando como una lista y se
    queda sin duracion y sin saltos. Lo pide a secas el reproductor.
    """
    return await _lista(video_id)


@app.get("/api/live/audio/{video_id}")
async def audio_live(video_id: str, request: Request) -> Response:
    """Pasa el audio de YouTube al reproductor segun lo va pidiendo."""
    return await _trozos(video_id, request)


@app.get("/api/live/archivo/{clave}")
async def archivo_live(clave: str) -> Response:
    """El fichero del usuario, para las que no estan en YouTube o han fallado."""
    fichero = await asyncio.to_thread(archivos.de, clave)
    if not fichero:
        raise HTTPException(404, "No encuentro su archivo. ¿Está conectado el disco de la música?")
    return FileResponse(fichero, media_type="audio/mpeg", headers={"Cache-Control": "no-store"})


@app.get("/api/live/caratula/{clave}")
async def caratula_live(clave: str) -> Response:
    """La caratula que el usuario tenia en Musica, para las que suenan de su disco."""
    foto = await asyncio.to_thread(archivos.caratula, clave)
    if not foto:
        raise HTTPException(404, "Ese archivo no lleva carátula")
    return Response(foto[0], media_type=foto[1], headers={"Cache-Control": "private, max-age=86400"})


def _altura(altura: int) -> int:
    if altura not in live.ALTURAS:
        raise HTTPException(404, "No hay imagen de ese tamaño")
    return altura


@app.get("/api/live/imagen/{altura}/{video_id}.m3u8")
async def indice_imagen(altura: int, video_id: str) -> Response:
    """La imagen del video, sin sonido: la app la pone a la par del audio."""
    return await _lista(video_id, _altura(altura))


@app.get("/api/live/imagen/{altura}/{video_id}")
async def imagen_live(altura: int, video_id: str, request: Request) -> Response:
    return await _trozos(video_id, request, _altura(altura))


def _con_listas(hace, *datos) -> dict:
    """Aplica un cambio a las listas y devuelve como quedan todas.

    Corre en el event loop a proposito: los cambios van de uno en uno y no hay
    forma de que dos escrituras se pisen.
    """
    try:
        resultado = hace(*datos)
    except mis_listas.NoEsta as error:
        raise HTTPException(404, str(error))
    except ValueError as error:
        raise HTTPException(400, str(error))
    except OSError as error:
        raise HTTPException(500, f"No he podido guardar la lista: {error}")
    manager.emit("listas")  # si el cambio viene del movil, que se vea en el Mac
    return {"listas": mis_listas.todas(), "resultado": resultado}


def _sueltas(canciones: list[CancionLive]) -> list[dict]:
    return [c.model_dump() for c in canciones]


@app.get("/api/live/listas")
async def lee_listas() -> dict:
    ajustes = config.load_settings()
    return {"listas": mis_listas.todas(), "abc": ajustes.get("listas_abc") is True,
            "filas": ajustes.get("listas_filas") is True, "seguir": ajustes.get("seguir") is True,
            "mix": ajustes.get("mix") is True, "aleatorio": ajustes.get("aleatorio") is True,
            "anchos": ajustes.get("anchos") or {}, "letra": ajustes.get("letra") or 1,
            "velocidad": ajustes.get("velocidad") or 1, "video": ajustes.get("video") is True,
            "video_grande": ajustes.get("video_grande") is True,
            "mi_disco": ajustes.get("mi_disco") is True,
            "en_musica": mis_listas.en_musica(), "escuchar": escuchar.todo()}


def _con_escuchar(hace, *datos) -> dict:
    """Como `_con_listas`, para lo que esta a medias."""
    try:
        hace(*datos)
    except OSError as error:
        raise HTTPException(500, f"No he podido guardarlo: {error}")
    manager.emit("listas")
    return {"escuchar": escuchar.todo()}


@app.post("/api/live/escuchar/punto")
async def apunta_punto(request: PuntoRequest) -> dict:
    return _con_escuchar(escuchar.apunta, request.cancion.model_dump(), request.t, request.cuando)


@app.post("/api/live/escuchar/guardar")
async def guarda_para_luego(request: CancionLive) -> dict:
    return _con_escuchar(escuchar.guarda, request.model_dump())


@app.post("/api/live/escuchar/quitar")
async def quita_para_luego(request: ClavesRequest) -> dict:
    return _con_escuchar(escuchar.quita, request.claves)


class ColaRequest(BaseModel):
    canciones: list[CancionLive] = []
    actual: int = -1
    acabada: bool = False
    t: float = 0
    orden: list[int] = []  # en aleatorio, los puestos de lo que viene sin barajar


@app.get("/api/live/cola")
async def lee_cola() -> dict:
    """La cola del Mac, para que siga ahi al volver a abrir. El movil guarda la suya."""
    return mis_listas.cola()


@app.post("/api/live/cola")
async def guarda_cola(request: ColaRequest) -> dict:
    try:
        mis_listas.guarda_cola(request.model_dump())
    except OSError as error:
        raise HTTPException(500, f"No he podido guardar la cola: {error}")
    return {}


@app.post("/api/live/listas")
async def crea_lista(request: ListaRequest) -> dict:
    return _con_listas(mis_listas.crea, request.nombre, _sueltas(request.canciones),
                       request.carpeta, request.en, request.artista)


@app.post("/api/live/listas/{lista_id}/renombrar")
async def renombra_lista(lista_id: str, request: ListaRequest) -> dict:
    return _con_listas(mis_listas.renombra, lista_id, request.nombre)


@app.post("/api/live/listas/{lista_id}/borrar")
async def borra_lista(lista_id: str) -> dict:
    return _con_listas(mis_listas.borra, lista_id)


@app.post("/api/live/listas/{lista_id}/mover")
async def mueve_lista(lista_id: str, request: MoverRequest) -> dict:
    return _con_listas(mis_listas.mueve, lista_id, request.en, request.antes, request.artista)


@app.post("/api/live/listas/{lista_id}/anadir")
async def anade_a_lista(lista_id: str, request: CancionesRequest) -> dict:
    return _con_listas(mis_listas.anade, lista_id, _sueltas(request.canciones))


@app.post("/api/live/listas/{lista_id}/traer")
async def trae_a_lista(lista_id: str, request: PasarRequest) -> dict:
    return _con_listas(mis_listas.pasa, request.desde, lista_id, request.claves)


@app.post("/api/live/listas/{lista_id}/quitar")
async def quita_de_lista(lista_id: str, request: ClavesRequest) -> dict:
    return _con_listas(mis_listas.quita, lista_id, request.claves)


@app.post("/api/live/listas/{lista_id}/ordenar")
async def ordena_lista(lista_id: str, request: ClavesRequest) -> dict:
    return _con_listas(mis_listas.ordena, lista_id, request.claves)


@app.post("/api/live/alternativas")
async def busca_alternativas(request: AlternativasRequest) -> dict:
    try:
        videos = await asyncio.to_thread(alternativas.busca, request.artista, request.titulo,
                                         request.duracion, request.texto)
    except Exception as error:
        raise HTTPException(502, f"No he podido buscar en YouTube: {error}")
    return {"videos": videos,
            "consulta": request.texto or alternativas.consulta(request.artista, request.titulo)}


@app.post("/api/live/cambiar")
async def cambia_cancion(request: CambiarRequest) -> dict:
    return _con_listas(mis_listas.cambia, request.clave, request.cancion.model_dump())


@app.post("/api/live/musica")
async def a_musica(request: CancionLive) -> dict:
    """Descarga la cancion y la deja en la app Musica, todo de una vez."""
    if request.audio:   # se buscaria en YouTube y llegaria cualquier cosa
        raise HTTPException(400, "Los episodios de podcast no se mandan a Música")
    if (request.original or {}).get("musica") and not request.video_id:
        raise HTTPException(400, "Esa ya la tienes en Música")
    # La carpeta se valida antes de bajar nada: mirar un disco externo que este
    # dormido puede tardar, asi que fuera del event loop.
    carpeta = await asyncio.to_thread(_carpeta_musica)
    tags = request.tags
    video_id = request.video_id
    if tags:
        tags = await asyncio.to_thread(deezer.completa, tags)
    if not video_id:
        try:
            # El mismo video que suena en Live, no otro parecido.
            hallado = await asyncio.to_thread(
                live.encuentra, request.artista, request.titulo, request.duracion)
        except Exception as error:
            raise HTTPException(502, f"No pude buscarla en YouTube: {error}")
        if not hallado:
            raise HTTPException(404, "No he encontrado esa canción en YouTube")
        video_id = hallado["video_id"]

    ajustes = config.load_settings()
    dest = Path(ajustes["dest"]).expanduser()
    try:
        dest.mkdir(parents=True, exist_ok=True)
    except OSError as error:
        raise HTTPException(400, f"No puedo escribir en {dest}: {error}")
    items = await manager.add([{
        "url": f"https://www.youtube.com/watch?v={video_id}",
        "video_id": video_id,
        "title": f"{request.artista} - {request.titulo}".strip(" -"),
        "position": 1,
        "playlist_count": 1,
        "tags": tags,
        # El video de las de catalogo no se recuerda, igual que en las listas.
        "cancion": {**request.model_dump(), "video_id": "" if request.tags else video_id},
    }], dest, ajustes["quality"], naming.DEFAULT_TEMPLATE, musica=carpeta)
    return {"item": items[0]}


@app.post("/api/revelar")
async def revelar(request: MoveRequest) -> dict:
    """Abre el Finder con el fichero seleccionado."""
    fichero = _mp3_existente(request.path)
    try:
        await asyncio.to_thread(
            subprocess.run, ["open", "-R", str(fichero)],
            capture_output=True, timeout=15,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise HTTPException(500, f"No pude abrir el Finder: {error}")
    return {"ok": True}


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


app.include_router(movil.control)
app.include_router(tele.control)
app.mount("/static", StaticFiles(directory=STATIC), name="static")


PUERTO_PREFERIDO = 8765
# Donde se anota en que puerto quedo escuchando, para que un segundo arranque
# sepa encontrarla en vez de levantar otra copia.
FICHERO_PUERTO = config.SUPPORT_DIR / "puerto"

# Referencia al servidor en marcha. La app se cierra cerrando su ventana, que
# es lo que espera cualquiera en macOS: no hace falta apagarla desde la web.
servidor: "object | None" = None


def puerto_libre(preferido: int = PUERTO_PREFERIDO) -> int:
    """El de siempre si esta libre; si no, uno que de el sistema.

    Dentro del .app no hay terminal donde leer un "address already in use", asi
    que fallar por el puerto no es una opcion.
    """
    for candidato in (preferido, 0):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as prueba:
            prueba.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                prueba.bind(("127.0.0.1", candidato))
            except OSError:
                continue
            return prueba.getsockname()[1]
    raise RuntimeError("No hay ningun puerto libre en localhost")


def ya_arrancada() -> str:
    """URL de la instancia que ya este corriendo, o "" si no hay ninguna.

    Sin esto, cada doble clic levantaria otra copia peleandose por el puerto.
    """
    try:
        puerto = int(FICHERO_PUERTO.read_text().strip())
    except (OSError, ValueError):
        return ""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as prueba:
        prueba.settimeout(0.4)
        if prueba.connect_ex(("127.0.0.1", puerto)) != 0:
            return ""  # el fichero quedo de una ejecucion anterior
    return f"http://127.0.0.1:{puerto}"


def sirve(puerto: int) -> None:
    """Levanta uvicorn en este hilo. La ventana nativa ocupa el principal."""
    global servidor
    import uvicorn

    try:
        config.SUPPORT_DIR.mkdir(parents=True, exist_ok=True)
        FICHERO_PUERTO.write_text(str(puerto))
    except OSError:
        pass  # no poder anotarlo solo afecta al segundo arranque

    servidor = uvicorn.Server(uvicorn.Config(
        app, host="127.0.0.1", port=puerto, log_level="warning",
        # Sin esto, un WebSocket abierto retiene el cierre indefinidamente.
        timeout_graceful_shutdown=2,
    ))
    servidor.run()


def espera_a_escuchar(puerto: int, segundos: float = 10.0) -> bool:
    """Bloquea hasta que el servidor acepta conexiones."""
    limite = time.monotonic() + segundos
    while time.monotonic() < limite:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as prueba:
            if prueba.connect_ex(("127.0.0.1", puerto)) == 0:
                return True
        time.sleep(0.05)
    return False


def run(abrir: bool = True) -> None:
    """Arranca el servidor y, si toca, abre el navegador. Modo terminal."""
    # Doble clic con la app ya abierta: devolver al usuario a su pestana.
    if abrir and (url_viva := ya_arrancada()):
        webbrowser.open(url_viva)
        return

    puerto = puerto_libre()
    url = f"http://127.0.0.1:{puerto}"

    if abrir:
        # En un hilo aparte: el navegador tiene que esperar a que uvicorn
        # escuche, y uvicorn.run() bloquea hasta que se cierra.
        def cuando_arranque() -> None:
            for _ in range(100):
                with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                    if s.connect_ex(("127.0.0.1", puerto)) == 0:
                        webbrowser.open(url)
                        return
                time.sleep(0.1)

        threading.Thread(target=cuando_arranque, daemon=True).start()

    print(f"{config.APP_NAME} en {url}")
    sirve(puerto)


if __name__ == "__main__":
    run(abrir=False)  # desde el terminal se abre a mano
