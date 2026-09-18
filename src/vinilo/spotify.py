"""Lee listas, discos y canciones de Spotify. Solo metadatos: el audio no sale de aqui.

Spotify cifra su streaming, asi que lo unico que se saca es la ficha de cada
cancion (artista, disco, pista, ano, caratula y duracion). Con eso, `buscador`
localiza el audio en YouTube y `tagger` etiqueta con datos de catalogo en vez
de con lo que ponga el titulo de un video.
"""

from __future__ import annotations

import base64
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request

from . import config

TOKEN_URL = "https://accounts.spotify.com/api/token"
API = "https://api.spotify.com/v1"
POR_PAGINA = 100  # el maximo que admite la API por peticion

_token: dict = {"valor": "", "caduca": 0.0}

# https://open.spotify.com/playlist/37i9dQ... , tambien intl-es/ y spotify:track:...
_URL = re.compile(r"(?:open\.spotify\.com/(?:intl-[a-z]{2}/)?|spotify:)(playlist|album|track)[/:]([A-Za-z0-9]+)")


class SinCredenciales(RuntimeError):
    """No hay client id y secret guardados."""


def partes(url: str) -> tuple[str, str]:
    """Devuelve (tipo, id) de una URL o URI de Spotify, o ("", "")."""
    encontrado = _URL.search(url or "")
    return (encontrado.group(1), encontrado.group(2)) if encontrado else ("", "")


def es_spotify(url: str) -> bool:
    return bool(partes(url)[0])


def _credenciales() -> tuple[str, str]:
    ajustes = config.load_settings()
    cliente = (ajustes.get("spotify_client_id") or "").strip()
    secreto = (ajustes.get("spotify_client_secret") or "").strip()
    if not cliente or not secreto:
        raise SinCredenciales(
            "Faltan las credenciales de Spotify. Creala en developer.spotify.com "
            "y guardalas con: python -m vinilo.spotify --configurar"
        )
    return cliente, secreto


def token() -> str:
    """Token de aplicacion, reutilizado hasta que caduca.

    Flujo client_credentials: sirve para todo lo publico, que es lo que hay en
    una lista compartida. Las listas privadas necesitarian iniciar sesion.
    """
    if _token["valor"] and time.time() < _token["caduca"]:
        return _token["valor"]

    cliente, secreto = _credenciales()
    cabecera = base64.b64encode(f"{cliente}:{secreto}".encode()).decode()
    peticion = urllib.request.Request(
        TOKEN_URL,
        data=urllib.parse.urlencode({"grant_type": "client_credentials"}).encode(),
        headers={"Authorization": f"Basic {cabecera}",
                 "Content-Type": "application/x-www-form-urlencoded"},
    )
    try:
        with urllib.request.urlopen(peticion, timeout=20) as respuesta:
            datos = json.load(respuesta)
    except urllib.error.HTTPError as error:
        if error.code in (400, 401):
            raise SinCredenciales("Spotify rechaza esas credenciales") from error
        raise

    _token["valor"] = datos["access_token"]
    # Un margen para no usarlo justo cuando esta expirando.
    _token["caduca"] = time.time() + datos.get("expires_in", 3600) - 60
    return _token["valor"]


def _get(ruta: str, **parametros) -> dict:
    url = f"{API}/{ruta}"
    if parametros:
        url += "?" + urllib.parse.urlencode(parametros)
    peticion = urllib.request.Request(url, headers={"Authorization": f"Bearer {token()}"})
    with urllib.request.urlopen(peticion, timeout=30) as respuesta:
        return json.load(respuesta)


def _cancion(item: dict, disco: dict | None = None, total: int | None = None) -> dict:
    """Normaliza una cancion de Spotify a los campos que usa el resto del programa."""
    album = disco or item.get("album") or {}
    artistas = [a.get("name", "") for a in item.get("artists") or [] if a.get("name")]
    caratulas = album.get("images") or []
    fecha = str(album.get("release_date") or "")
    return {
        "title": item.get("name") or "",
        "artist": artistas[0] if artistas else "",
        "artists": artistas,
        "album": album.get("name") or "",
        "album_artist": (album.get("artists") or [{}])[0].get("name") or (artistas[0] if artistas else ""),
        "track_no": item.get("track_number"),
        "track_total": total if total is not None else album.get("total_tracks"),
        "disc_no": item.get("disc_number"),
        "year": fecha[:4] if len(fecha) >= 4 else "",
        # En segundos, que es como lo maneja todo lo demas.
        "duration": round((item.get("duration_ms") or 0) / 1000) or None,
        # La primera es la grande, normalmente 640x640.
        "thumbnail": caratulas[0]["url"] if caratulas else None,
        "spotify_url": (item.get("external_urls") or {}).get("spotify", ""),
    }


def _paginado(ruta: str, **parametros) -> list[dict]:
    """Recorre todas las paginas de una coleccion."""
    salida, desplazamiento = [], 0
    while True:
        pagina = _get(ruta, limit=POR_PAGINA, offset=desplazamiento, **parametros)
        salida.extend(pagina.get("items") or [])
        if not pagina.get("next"):
            return salida
        desplazamiento += POR_PAGINA


def lee(url: str) -> tuple[str, str, list[dict]]:
    """Devuelve (tipo, nombre_de_la_fuente, canciones)."""
    tipo, identificador = partes(url)
    if not tipo:
        raise ValueError("Eso no es una URL de Spotify")

    if tipo == "track":
        item = _get(f"tracks/{identificador}")
        return "track", item.get("name") or "", [_cancion(item)]

    if tipo == "album":
        disco = _get(f"albums/{identificador}")
        temas = _paginado(f"albums/{identificador}/tracks")
        total = disco.get("total_tracks") or len(temas)
        return "album", disco.get("name") or "", [_cancion(t, disco, total) for t in temas]

    lista = _get(f"playlists/{identificador}", fields="name")
    items = _paginado(f"playlists/{identificador}/tracks")
    canciones = []
    for entrada in items:
        pista = (entrada or {}).get("track") or {}
        # Los episodios de podcast y los temas retirados vienen sin id.
        if pista.get("id") and pista.get("type", "track") == "track":
            canciones.append(_cancion(pista))
    return "playlist", lista.get("name") or "", canciones


# Spotify da las dos como 32 caracteres hexadecimales.
_FORMATO = re.compile(r"[0-9a-f]{32}")


def _revisa(nombre: str, valor: str) -> str | None:
    """Comprueba el formato y describe el problema sin enseniar el valor."""
    if not valor:
        return f"{nombre}: no has puesto nada"
    if _FORMATO.fullmatch(valor):
        return None
    problema = f"{nombre}: son {len(valor)} caracteres y deberian ser 32"
    raros = {c for c in valor if c not in "0123456789abcdef"}
    if raros:
        problema += f"; ademas hay caracteres que no valen: {sorted(raros)}"
    elif len(valor) > 32 and _FORMATO.search(valor):
        problema += " (parece que se ha colado texto de mas al pegar)"
    return problema


def _configurar() -> int:
    """Guarda las credenciales sin que aparezcan en pantalla."""
    import getpass

    print("Credenciales de developer.spotify.com (no se muestran al escribir).")
    print("No hace falta Premium: con cuenta gratuita basta.\n")
    cliente = getpass.getpass("  Client ID: ").strip()
    secreto = getpass.getpass("  Client Secret: ").strip()

    # Avisar aqui ahorra el viaje de ida y vuelta hasta que Spotify lo rechaza.
    fallos = [m for m in (_revisa("Client ID", cliente), _revisa("Client Secret", secreto)) if m]
    if fallos:
        for fallo in fallos:
            print(f"  ! {fallo}")
        print("\nCopialas del boton 'View client secret' del panel de tu app, sin espacios.")
        return 1

    config.save_settings({"spotify_client_id": cliente, "spotify_client_secret": secreto})
    # Solo el dueno puede leerlo: ahi dentro hay un secreto.
    try:
        config.SETTINGS_FILE.chmod(0o600)
    except OSError:
        pass

    try:
        token()
    except Exception as error:
        print(f"Guardadas, pero Spotify no las acepta: {error}")
        return 1
    print("Guardadas y comprobadas: Spotify responde.")
    return 0


if __name__ == "__main__":
    import sys

    raise SystemExit(_configurar() if "--configurar" in sys.argv else
                     print("Uso: python -m vinilo.spotify --configurar") or 2)
