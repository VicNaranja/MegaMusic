"""Genera el icono del .app: un tetromino de neon, a juego con el fondo."""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

LADO = 1024
RAIZ = Path(__file__).resolve().parent

# La pieza T, la mas reconocible de las siete.
PIEZA = [(1, 0), (0, 1), (1, 1), (2, 1)]
CIAN, MAGENTA, VIOLETA = (34, 211, 238), (236, 72, 153), (168, 85, 247)
FONDO = (14, 14, 17)


def mezcla(a, b, t):
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def dibuja() -> Image.Image:
    fondo = Image.new("RGBA", (LADO, LADO), (0, 0, 0, 0))
    lienzo = ImageDraw.Draw(fondo)

    # Cuadrado redondeado oscuro, como cualquier icono de macOS.
    margen = LADO * 0.08
    lienzo.rounded_rectangle(
        [margen, margen, LADO - margen, LADO - margen],
        radius=LADO * 0.22, fill=FONDO + (255,),
    )

    celda = LADO * 0.19
    ancho_pieza, alto_pieza = 3 * celda, 2 * celda
    x0, y0 = (LADO - ancho_pieza) / 2, (LADO - alto_pieza) / 2

    # El resplandor va en su propia capa y se difumina: es lo que da el aire neon.
    halo = Image.new("RGBA", (LADO, LADO), (0, 0, 0, 0))
    pincel_halo = ImageDraw.Draw(halo)
    for indice, (cx, cy) in enumerate(PIEZA):
        color = mezcla(CIAN, MAGENTA, indice / (len(PIEZA) - 1))
        x, y = x0 + cx * celda, y0 + cy * celda
        pincel_halo.rounded_rectangle(
            [x + 6, y + 6, x + celda - 6, y + celda - 6],
            radius=celda * 0.18, fill=color + (190,),
        )
    fondo.alpha_composite(halo.filter(ImageFilter.GaussianBlur(LADO * 0.045)))

    # Y encima, la pieza nitida. El interior se tapa primero con el fondo: si no,
    # el halo difuminado se transparenta por debajo y las celdas salen lavadas.
    for indice, (cx, cy) in enumerate(PIEZA):
        color = mezcla(CIAN, MAGENTA, indice / (len(PIEZA) - 1))
        x, y = x0 + cx * celda, y0 + cy * celda
        caja = [x + 6, y + 6, x + celda - 6, y + celda - 6]
        # El relleno se mezcla a mano y va opaco: ImageDraw no compone alpha,
        # sobrescribe, asi que un fill translucido dejaria ver el halo de debajo
        # y las celdas saldrian blanquecinas.
        relleno = mezcla(FONDO, color, 0.22)
        lienzo.rounded_rectangle(
            caja, radius=celda * 0.18, fill=relleno + (255,), outline=color + (255,),
            width=max(3, int(celda * 0.055)),
        )
    return fondo


def main() -> None:
    icono = dibuja()
    carpeta = RAIZ / "MegaMusic.iconset"
    carpeta.mkdir(exist_ok=True)
    # Los tamanos que pide iconutil, cada uno en normal y en @2x.
    for tamano in (16, 32, 64, 128, 256, 512):
        icono.resize((tamano, tamano), Image.LANCZOS).save(carpeta / f"icon_{tamano}x{tamano}.png")
        icono.resize((tamano * 2, tamano * 2), Image.LANCZOS).save(
            carpeta / f"icon_{tamano}x{tamano}@2x.png")
    icono.save(RAIZ / "icono.png")
    print(f"iconset en {carpeta}")


if __name__ == "__main__":
    main()
