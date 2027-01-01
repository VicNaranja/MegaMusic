"""Busca listas publicas y lee sus canciones. Solo metadatos, sin audio.

Se usa Deezer porque su API es publica y no pide credenciales ni suscripcion.
Spotify exige Premium al dueno de la aplicacion incluso para leer catalogo, asi
que no sirve. Las listas son en la practica las mismas: los curadores grandes
(Topsify, Filtr, uDiscover) publican la misma seleccion en las dos.
"""

from __future__ import annotations

import json
import re
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, wait

API = "https://api.deezer.com"
AGENTE = "MegaMusic/0.1"
TIEMPO = 25

# Cuantas listas se consultan para un genero o una palabra clave, y cuantas
# canciones de cada una.
LISTAS_POR_TEMA = 15
CANCIONES_POR_LISTA = 100
# Una lista que tarde mas que esto se queda fuera: con las demas sobra.
PACIENCIA = 6

# Deezer admite 50 peticiones cada 5 segundos. Un tema gasta 16, asi que con
# varios seguidos se llega; basta con esperar un poco.
CUOTA_AGOTADA = 4
ESPERAS = (1.5, 3, 5)


def _get(ruta: str, **parametros) -> dict:
    """Pide algo a Deezer, esperando si se ha agotado la cuota."""
    for espera in (*ESPERAS, None):
        datos = _pide(ruta, **parametros)
        error = datos.get("error") if isinstance(datos, dict) else None
        if not error:
            return datos
        if error.get("code") != CUOTA_AGOTADA or espera is None:
            # Deezer devuelve 200 con el error dentro en vez de un codigo HTTP.
            raise RuntimeError(f"Deezer: {error.get('message') or 'error desconocido'}")
        time.sleep(espera)
    raise RuntimeError("inalcanzable")


def _pide(ruta: str, **parametros) -> dict:
    url = f"{API}/{ruta}"
    if parametros:
        url += "?" + urllib.parse.urlencode(parametros)
    peticion = urllib.request.Request(url, headers={"User-Agent": AGENTE})
    with urllib.request.urlopen(peticion, timeout=TIEMPO) as respuesta:
        return json.load(respuesta)


_nombres: dict[int, str] = {}


def _con_nombre(fichas: list[dict]) -> list[dict]:
    """Repara los artistas que Deezer llama «Unknown».

    Pasa con todo un artista a la vez (Peret, por ejemplo): en sus canciones y
    discos sale asi, pero su propia ficha si tiene el nombre. Importa mas que
    para pintarlo: con el se busca el video y se rellenan los tags.
    """
    malos = {a["id"] for f in fichas
             if (a := f.get("artist") or {}).get("name") == "Unknown" and a.get("id")}
    faltan = [i for i in malos if i not in _nombres]

    def pregunta(artista_id: int) -> None:
        try:
            _nombres[artista_id] = _get(f"artist/{artista_id}").get("name") or "Unknown"
        except Exception:
            pass  # se queda como venia

    if faltan:
        with ThreadPoolExecutor(max_workers=5) as pool:
            list(pool.map(pregunta, faltan))
    for f in fichas:
        artista = f.get("artist") or {}
        if artista.get("id") in malos:
            artista["name"] = _nombres.get(artista["id"], "Unknown")
    return fichas


def busca_canciones(consulta: str, limite: int = 50) -> list[dict]:
    """Canciones sueltas que encajan con lo que se escriba."""
    consulta = (consulta or "").strip()
    if not consulta:
        return []
    datos = _get("search", q=consulta, limit=limite)
    return [_cancion(t) for t in _con_nombre(datos.get("data") or []) if t.get("id")]


# Palabras que, buscadas tal cual, llevan a otra cosa: «rumba» es la congolena,
# «rap» el frances e «infantil» sale en portugues.
MEJOR_DICHO = {
    "rumba": "rumba flamenca",
    "rap": "hip hop",
    "infantil": "canciones infantiles",
    "romántica": "baladas románticas",
    "pop español": "éxitos españoles",
    "relajante": "música relajante piano",
    "para cocinar": "cocinar",
}

# Lo ya buscado en esta sesion: volver a un genero es instantaneo.
_temas: dict[str, list[dict]] = {}


def _huella(t: dict) -> tuple[str, str]:
    """La misma cancion en otra edicion cuenta como la misma.

    Se ignora lo que va entre parentesis o tras un guion («Remastered 2011»),
    que es lo unico que cambia entre el disco original y los recopilatorios.
    """
    titulo = re.split(r"\s*[(\[]|\s+-\s+", t.get("title") or "")[0] or t.get("title") or ""
    plano = unicodedata.normalize("NFD", titulo.lower())
    plano = "".join(c for c in plano if c.isalnum())
    return ((t.get("artist") or {}).get("name") or "").lower(), plano


def busca_tema(consulta: str, limite: int = 100) -> list[dict]:
    """Canciones de un genero, una epoca o un ambiente: «flamenco», «para correr».

    Deezer no etiqueta las canciones con eso, pero la gente si: hay listas
    publicas con ese nombre a montones. Una sola es el gusto de alguien; lo que
    se repite en varias es lo que de verdad va con el tema, y sale primero.
    """
    consulta = (consulta or "").strip().lower()
    if not consulta:
        return []
    consulta = MEJOR_DICHO.get(consulta, consulta)
    if consulta in _temas:
        return _temas[consulta][:limite]
    listas = _get("search/playlist", q=consulta, limit=LISTAS_POR_TEMA).get("data") or []

    def temas(lista: dict) -> list[dict]:
        try:
            return _get(f"playlist/{lista['id']}/tracks", limit=CANCIONES_POR_LISTA).get("data") or []
        except Exception:
            return []  # una lista que no contesta no estropea las demas

    votos: dict[tuple, int] = {}
    fichas: dict[tuple, dict] = {}
    pool = ThreadPoolExecutor(max_workers=10)
    pedidas = [pool.submit(temas, lista) for lista in listas]
    wait(pedidas, timeout=PACIENCIA)
    pool.shutdown(wait=False, cancel_futures=True)
    for pedida in pedidas:
        vistas = set()
        for t in pedida.result() if pedida.done() and not pedida.cancelled() else []:
            clave = _huella(t)
            if not t.get("id") or clave in vistas:
                continue
            vistas.add(clave)
            votos[clave] = votos.get(clave, 0) + 1
            fichas.setdefault(clave, t)

    orden = sorted(fichas, key=lambda k: (votos[k], fichas[k].get("rank") or 0), reverse=True)
    canciones = [_cancion(t) for t in _con_nombre([fichas[k] for k in orden[:200]])]
    if canciones:
        _temas[consulta] = canciones
    return canciones[:limite]


def _llano(texto: str) -> str:
    plano = unicodedata.normalize("NFD", (texto or "").lower())
    return " ".join("".join(c if c.isalnum() else " " for c in plano
                            if not unicodedata.combining(c)).split())


def radio(consulta: str, limite: int = 50) -> tuple[str, list[dict]]:
    """Devuelve (artista, canciones) de la radio de Deezer para lo que se escriba.

    Deezer solo hace radios de artista. Si se escribe una cancion, vale la de
    quien la canta, y esa cancion va la primera. Cada vez salen otras distintas.
    """
    consulta = (consulta or "").strip()
    if not consulta:
        return "", []
    artistas = _get("search/artist", q=consulta, limit=10).get("data") or []
    # Un artista solo cuenta si se llama justo asi: buscando «manu chao me
    # gustas tu» Deezer ofrece a otros que no tienen nada que ver.
    clavados = [a for a in artistas if _llano(a.get("name")) == _llano(consulta)]
    primera = []
    if clavados:
        artista = max(clavados, key=lambda a: a.get("nb_fan") or 0)
    else:
        primera = _con_nombre(_get("search", q=consulta, limit=1).get("data") or [])
        artista = primera[0].get("artist") if primera else next(iter(artistas), None)
    if not artista:
        return "", []

    temas = _get(f"artist/{artista['id']}/radio", limit=limite).get("data") or []
    vistas, canciones = set(), []
    for t in [*primera, *_con_nombre(temas)]:
        clave = _huella(t)
        if t.get("id") and clave not in vistas:
            vistas.add(clave)
            canciones.append(_cancion(t))
    return artista.get("name") or consulta, canciones


def busca_listas(consulta: str, limite: int = 24) -> list[dict]:
    """Listas publicas que encajan con lo que se escriba."""
    consulta = (consulta or "").strip()
    if not consulta:
        return []
    datos = _get("search/playlist", q=consulta, limit=limite)
    return [{
        "id": str(p.get("id")),
        "titulo": p.get("title") or "",
        "temas": p.get("nb_tracks") or 0,
        "autor": ((p.get("user") or {}).get("name")) or "",
        "portada": p.get("picture_medium") or p.get("picture") or "",
    } for p in datos.get("data") or []]


def busca_discos(consulta: str, limite: int = 24) -> list[dict]:
    """Discos que encajan con lo que se escriba."""
    consulta = (consulta or "").strip()
    if not consulta:
        return []
    datos = _get("search/album", q=consulta, limit=limite)
    return [{
        "id": str(a.get("id")),
        "titulo": a.get("title") or "",
        "temas": a.get("nb_tracks") or 0,
        "autor": ((a.get("artist") or {}).get("name")) or "",
        "portada": a.get("cover_medium") or a.get("cover") or "",
    } for a in _con_nombre(datos.get("data") or [])]


def lee_disco(disco_id: str) -> tuple[str, list[dict]]:
    """Devuelve (titulo, canciones) de un disco, ya con sus datos de album.

    Un disco da mejores etiquetas que una lista: el album, el ano y el genero
    son los de verdad, y el numero de pista significa algo. La API no incluye
    `track_position` aqui, pero devuelve las pistas en orden, asi que vale el
    indice; al encolar se confirma con la ficha de la cancion.
    """
    datos = _get(f"album/{disco_id}")
    temas = (datos.get("tracks") or {}).get("data") or []
    _con_nombre([datos, *temas])
    total = datos.get("nb_tracks") or len(temas)
    fecha = str(datos.get("release_date") or "")
    generos = (datos.get("genres") or {}).get("data") or []
    portada = (datos.get("cover_xl") or datos.get("cover_big")
               or datos.get("cover") or None)
    artista_disco = ((datos.get("artist") or {}).get("name")) or ""

    canciones = []
    for indice, t in enumerate(temas, 1):
        if not t.get("id"):
            continue
        cancion = _cancion(t)
        cancion.update({
            "album": datos.get("title") or "",
            "album_artist": artista_disco,
            "artist": cancion["artist"] or artista_disco,
            "track_no": indice,
            "track_total": total,
            "year": fecha[:4] if len(fecha) >= 4 and fecha[:4].isdigit() else "",
            "genre": generos[0].get("name") or "" if generos else "",
            "thumbnail": portada or cancion.get("thumbnail"),
        })
        canciones.append(cancion)
    return datos.get("title") or "", canciones


def _cancion(t: dict) -> dict:
    """Normaliza una cancion a los campos que usa el resto del programa."""
    album = t.get("album") or {}
    artista = (t.get("artist") or {}).get("name") or ""
    return {
        "deezer_id": str(t.get("id") or ""),
        "title": t.get("title") or "",
        "artist": artista,
        "album": album.get("title") or "",
        "album_artist": artista,
        "duration": t.get("duration") or None,
        # La grande es 1000x1000; tagger la recorta y reescala igualmente.
        "thumbnail": album.get("cover_xl") or album.get("cover_big") or album.get("cover") or None,
        "isrc": t.get("isrc") or "",
        # Se completan al encolar, con una consulta por cancion: no merece la
        # pena pedir 119 fichas para una lista que igual no se descarga entera.
        "track_no": None,
        "track_total": None,
        "year": "",
        "genre": "",
    }


def lee_lista(lista_id: str) -> tuple[str, list[dict]]:
    """Devuelve (titulo, canciones) de una lista."""
    datos = _get(f"playlist/{lista_id}")
    temas = (datos.get("tracks") or {}).get("data") or []
    return datos.get("title") or "", [_cancion(t) for t in _con_nombre(temas) if t.get("id")]


def completa(cancion: dict) -> dict:
    """Anade lo que falta (pista, ano, genero) pidiendo la ficha de la cancion.

    Nunca lanza: si Deezer no contesta, se descarga igual con lo que ya hay.
    """
    identificador = cancion.get("deezer_id")
    if not identificador:
        return cancion
    try:
        ficha = _get(f"track/{identificador}")
    except Exception:
        return cancion

    completa_ = dict(cancion)
    completa_["track_no"] = ficha.get("track_position") or None
    completa_["disc_no"] = ficha.get("disk_number") or None
    fecha = str(ficha.get("release_date") or "")
    if len(fecha) >= 4 and fecha[:4].isdigit():
        completa_["year"] = fecha[:4]
    if ficha.get("bpm"):
        completa_["bpm"] = round(ficha["bpm"])

    album_id = (ficha.get("album") or {}).get("id")
    if album_id:
        try:
            disco = _get(f"album/{album_id}")
            completa_["track_total"] = disco.get("nb_tracks") or None
            generos = ((disco.get("genres") or {}).get("data") or [])
            if generos:
                completa_["genre"] = generos[0].get("name") or ""
            if not completa_["year"]:
                fecha = str(disco.get("release_date") or "")
                if len(fecha) >= 4 and fecha[:4].isdigit():
                    completa_["year"] = fecha[:4]
        except Exception:
            pass
    return completa_
