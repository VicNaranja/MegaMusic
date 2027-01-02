"""Otros videos de YouTube para una cancion que ya se tiene.

Sirve para cambiar uno que no es, que suena mal o que han borrado. Se compara
con la cancion original: primero el nombre, despues la duracion y, a igualdad,
mejor el que tiene imagen en movimiento que el de la caratula fija.

`buscador.busca` es otra cosa: parte de una ficha de catalogo limpia y elige sin
preguntar. Aqui el nombre puede venir de un MP3 viejo, con el artista dentro
del titulo, faltas o cortado a los treinta caracteres.
"""

from __future__ import annotations

import io
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from difflib import SequenceMatcher

from PIL import Image, ImageChops, ImageStat

from . import buscador

CUANTAS = 20
# Un videoclip lleva a veces introduccion; mas alla de esto es otra version.
MARGEN = 30  # segundos
CLAVADA = 3

# Artistas que no lo son: asi se llaman los recopilatorios.
_VARIOS = re.compile(r"^(varios|various|recopil|v\.? ?a\.?$|unknown|desconocido|artista desc)", re.I)
# No dicen nada de que cancion es.
_HUECAS = set("a al and con de del el en ft feat featuring in la las lo los me mi of por que se su te "
              "the tu un una y yo version official oficial video audio hd".split())
# Otra cosa con el mismo nombre, salvo que se busque justo eso.
_OTRA_COSA = re.compile(
    r"\b(en vivo|en directo|live|concierto|cover|karaoke|instrumental|remix|mix|tutorial|reaccion|reaction|"
    r"8d|slowed|nightcore|mashup|ensayo|piano|guitarra)\b")
_BAILE = re.compile(r"\b(coreografia|coreo|choreo|choreography|zumba|workshop|line dance|dance fitness|aerobics?|baile|bailando)\b")


def partes(artista: str, titulo: str) -> list[str]:
    """El nombre en trozos que tienen que aparecer todos: artista y titulo.

    «CHAYANNE - ROZAME» son dos, y «Luka.To Nem Ai» tambien.
    """
    titulo = re.sub(r"(?<=\w)\.(?=[A-ZÁÉÍÓÚÑ])", " - ", titulo or "")
    titulo = re.sub(r"\(\s*Temazo+!*\s*\)|\bRMX\b", " ", titulo, flags=re.I)
    trozos = [t.strip(" .,-–—") for t in re.split(r"\s+[-–—]+\s+|[-–—]+\s+", titulo)]
    trozos = [t for t in trozos if t]
    artista = (artista or "").strip()
    if len(trozos) < 2 and artista and not _VARIOS.match(artista):
        trozos.insert(0, artista)
    return trozos


def _plano(texto: str) -> str:
    return re.sub(r"\s+", " ", buscador._limpia(texto))


def consulta(artista: str, titulo: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[()\[\]_.,!¡¿?\"]+", " ", " ".join(partes(artista, titulo)))).strip()


def _esta(palabra: str, otras: list[str]) -> float:
    """1 si esta; algo menos si es casi igual («bioque» y «bique»)."""
    mejor = 0.0
    for otra in otras:
        if otra == palabra or (len(palabra) > 3 and otra.startswith(palabra)):
            return 1.0
        if len(palabra) > 3 and SequenceMatcher(None, palabra, otra).ratio() > .8:
            mejor = .8
    return mejor


def _cubre(trozo: str, otras: list[str]) -> float:
    palabras = _plano(trozo).split()
    buenas = [p for p in palabras if p not in _HUECAS and len(p) > 1] or palabras
    return sum(_esta(p, otras) for p in buenas) / len(buenas) if buenas else 0.0


def puntua(video: dict, trozos: list[str], segundos: float | None) -> tuple[float, str]:
    """La nota, y cuanto fiarse: «si», se da por bueno; «duda», puede ser y hay
    que oirlo; «no», es otra cosa."""
    nombre = _plano(video["title"])
    otras = f"{nombre} {_plano(video['uploader'])}".split()
    cubren = [_cubre(t, otras) for t in trozos] or [0.0]
    # Lo que menos aparece pesa aparte: otra cancion del mismo artista no vale.
    nota = 3 * sum(cubren) / len(cubren) + 4 * min(cubren)
    diferencia = abs(video["duration"] - segundos) if segundos and video["duration"] else None
    if diferencia is not None:
        nota += (3 if diferencia <= CLAVADA else
                 3 * (1 - (diferencia - CLAVADA) / (MARGEN - CLAVADA)) if diferencia <= MARGEN
                 else -min(3, diferencia / 60))
    pedido = _plano(" ".join(trozos))
    distinta = [p for p in _OTRA_COSA.findall(nombre) if p not in pedido]
    baile = bool(_BAILE.search(nombre)) and not _BAILE.search(pedido)
    karaoke = "karaoke" in otras and "karaoke" not in pedido
    nota -= 2 * bool(distinta) + 3 * baile + 3 * karaoke
    segura = (min(cubren) >= .8 and not distinta and not baile and not karaoke
              and (diferencia is None or diferencia <= 20))
    parecida = diferencia is None or diferencia <= (90 if min(cubren) >= .5 else 20)
    return nota, "si" if segura else "duda" if parecida else "no"


_movidos: dict[str, bool | None] = {}


def se_mueve(video_id: str) -> bool | None:
    """Si tiene imagen o es una caratula fija, mirando los tres fotogramas que
    publica YouTube. None si no se sabe."""
    if video_id in _movidos:
        return _movidos[video_id]
    try:
        fotos = []
        for n in (1, 2, 3):
            with urllib.request.urlopen(f"https://i.ytimg.com/vi/{video_id}/mq{n}.jpg", timeout=6) as r:
                fotos.append(Image.open(io.BytesIO(r.read())).convert("L").resize((64, 36)))
        cambios = [ImageStat.Stat(ImageChops.difference(a, b)).mean[0]
                   for a, b in ((fotos[0], fotos[1]), (fotos[1], fotos[2]), (fotos[0], fotos[2]))]
    except (OSError, ValueError):
        return None   # no se recuerda: puede haber sido la conexion
    # La letra que va pasando sobre una foto cambia poco; un videoclip, mucho.
    _movidos[video_id] = sum(cambios) / 3 > 12
    return _movidos[video_id]


def _al_pie_de_la_letra(frases: list[str]) -> str:
    """Entre comillas YouTube no corrige: sin ellas, «Lua» lo toma por «Luna»."""
    return " ".join(f'"{f}"' for f in frases if f)


def _pide(preguntas: list[str]) -> list[dict]:
    """Las busca a la vez. Con que conteste una vale."""
    preguntas = [p for p in dict.fromkeys(preguntas) if p]
    videos, fallo, bien = [], None, False
    with ThreadPoolExecutor(max_workers=3) as pool:
        for pedida in [pool.submit(buscador.busca_libre, p, CUANTAS) for p in preguntas]:
            try:
                videos += [v for v in pedida.result() if v["duration"]]
                bien = True
            except Exception as error:
                fallo = error
    if fallo and not bien:
        raise fallo
    return videos


def busca(artista: str, titulo: str, segundos: float | None = None, texto: str = "") -> list[dict]:
    """Los candidatos, el mejor primero. Con `texto` se busca eso, pero se sigue
    comparando la duracion con la de la cancion."""
    texto = texto.strip()
    trozos = partes("", texto) if texto else partes(artista, titulo)
    pregunta = texto or consulta(artista, titulo)
    if not pregunta:
        return []
    exactas = [_al_pie_de_la_letra(consulta("", pregunta).split())]
    if not texto:
        exactas.append(_al_pie_de_la_letra([consulta("", t) for t in trozos]))
    videos, notas = {}, {}

    def mete(hallados: list[dict]) -> None:
        for v in hallados:
            if v["video_id"] not in videos:
                videos[v["video_id"]] = v
                notas[v["video_id"]] = puntua(v, trozos, segundos)

    mete(_pide([pregunta, *exactas] if texto else [pregunta]))
    if not texto and not any(es == "si" for _, es in notas.values()):
        # Sin el artista, por si esta mal puesto, y sin que YouTube corrija nada.
        mete(_pide([consulta("", trozos[-1]), *exactas]))
    orden = sorted(videos, key=lambda i: notas[i][0], reverse=True)[:CUANTAS]
    with ThreadPoolExecutor(max_workers=8) as pool:
        mueven = dict(zip(orden, pool.map(se_mueve, orden)))
    orden.sort(key=lambda i: notas[i][0] + bool(mueven[i]), reverse=True)
    return [{**videos[i], "mueve": mueven[i], "es": notas[i][1]} for i in orden]
