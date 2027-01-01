"""Busca listas publicas y lee sus canciones. Solo metadatos, sin audio.

Se usa Deezer porque su API es publica y no pide credenciales ni suscripcion.
Spotify exige Premium al dueno de la aplicacion incluso para leer catalogo, asi
que no sirve. Las listas son en la practica las mismas: los curadores grandes
(Topsify, Filtr, uDiscover) publican la misma seleccion en las dos.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request

API = "https://api.deezer.com"
AGENTE = "MegaMusic/0.1"
TIEMPO = 25


def _get(ruta: str, **parametros) -> dict:
    url = f"{API}/{ruta}"
    if parametros:
        url += "?" + urllib.parse.urlencode(parametros)
    peticion = urllib.request.Request(url, headers={"User-Agent": AGENTE})
    with urllib.request.urlopen(peticion, timeout=TIEMPO) as respuesta:
        datos = json.load(respuesta)
    # Deezer devuelve 200 con un objeto de error dentro en vez de un codigo HTTP.
    if isinstance(datos, dict) and "error" in datos and datos["error"]:
        mensaje = datos["error"].get("message") or "error desconocido"
        raise RuntimeError(f"Deezer: {mensaje}")
    return datos


def busca_canciones(consulta: str, limite: int = 50) -> list[dict]:
    """Canciones sueltas que encajan con lo que se escriba."""
    consulta = (consulta or "").strip()
    if not consulta:
        return []
    datos = _get("search", q=consulta, limit=limite)
    return [_cancion(t) for t in datos.get("data") or [] if t.get("id")]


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
    } for a in datos.get("data") or []]


def lee_disco(disco_id: str) -> tuple[str, list[dict]]:
    """Devuelve (titulo, canciones) de un disco, ya con sus datos de album.

    Un disco da mejores etiquetas que una lista: el album, el ano y el genero
    son los de verdad, y el numero de pista significa algo. La API no incluye
    `track_position` aqui, pero devuelve las pistas en orden, asi que vale el
    indice; al encolar se confirma con la ficha de la cancion.
    """
    datos = _get(f"album/{disco_id}")
    temas = (datos.get("tracks") or {}).get("data") or []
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
    return datos.get("title") or "", [_cancion(t) for t in temas if t.get("id")]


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
