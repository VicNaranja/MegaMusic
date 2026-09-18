"""Expande una URL en tracks individuales sin descargar nada."""

from __future__ import annotations

from yt_dlp import YoutubeDL

# `extract_flat` evita resolver cada video de una lista uno por uno:
# 40 titulos en aproximadamente un segundo, que es lo que llena el panel.
RESOLVE_OPTS = {
    "extract_flat": "in_playlist",
    "skip_download": True,
    "quiet": True,
    "no_warnings": True,
}

WATCH_URL = "https://www.youtube.com/watch?v={}"


def resolve(url: str) -> tuple[str, str, list[dict]]:
    """Devuelve (tipo, titulo_de_la_fuente, tracks)."""
    with YoutubeDL(RESOLVE_OPTS) as ydl:
        info = ydl.extract_info(url, download=False)

    entries = info.get("entries")
    if entries is None:
        return "video", info.get("title") or "", [_track(info, 1, 1)]

    items = [entry for entry in entries if entry]
    total = len(items)
    tracks = [_track(entry, index, total) for index, entry in enumerate(items, 1)]
    return "playlist", info.get("title") or "", tracks


def _track(info: dict, position: int, total: int) -> dict:
    video_id = info.get("id") or ""
    url = info.get("webpage_url") or info.get("url") or ""
    # Las entradas planas a veces traen solo el id.
    if not url.startswith("http") and video_id:
        url = WATCH_URL.format(video_id)
    return {
        "video_id": video_id,
        "url": url,
        "title": info.get("title") or "(sin titulo)",
        "position": position,
        "playlist_count": total,
        "duration": info.get("duration"),
    }
