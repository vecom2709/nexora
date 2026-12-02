"""Stellt das OMLIVO-Logo frei (schwarzer Hintergrund -> Alpha) und erzeugt die Varianten fuer den Shop.

Nur bei einem neuen Logo noetig (braucht Python 3 mit Pillow und NumPy):
  python assets/brand/make-logo-assets.py assets/brand/omlivo-logo-original.jpg <ausgabeordner>
Danach omlivo-*.webp nach public/brand/ und icon.png, apple-icon.png, favicon.ico nach src/app/ kopieren.
Die Ausschnitte sind auf das Original 1254 x 1254 abgestimmt. Form und Gestaltung des Logos bleiben unveraendert;
nur der schwarze Hintergrund wird entfernt (Leuchtdichte -> Deckkraft, Farbe gegen Schwarz entmultipliziert).
"""
import os
import sys

import numpy as np
from PIL import Image

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
rgb = np.asarray(Image.open(src).convert("RGB")).astype(np.float64)
m = rgb.max(axis=2)
LO, HI = 28.0, 150.0
a = np.clip((m - LO) / (HI - LO), 0, 1)
safe = np.where(a > 0, a, 1)[..., None]
col = np.clip(rgb / safe, 0, 255)
full = Image.fromarray(np.dstack([col, a * 255]).round().astype(np.uint8), "RGBA")


def crop(box):
    im = full.crop(box)
    bb = im.getchannel("A").point(lambda v: 255 if v > 8 else 0).getbbox()
    return im.crop(bb)


def webp(im, name, height=None, width=None):
    im = im.copy()
    if height:
        im = im.resize((round(im.width * height / im.height), height), Image.LANCZOS)
    if width:
        im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    im.save(f"{out}/{name}.webp", "WEBP", quality=90, method=6)
    print(name, im.size, os.path.getsize(f"{out}/{name}.webp"))


mark = crop((300, 180, 950, 775))  # Zeichen (O mit Schwung) inkl. Lichtpunkt oben
word = crop((140, 828, 1110, 977))  # Schriftzug OMLIVO ohne Spiegelung
slogan = crop((130, 1050, 1120, 1092))  # INFINITE POSSIBILITIES mit Linien
logo = crop((110, 170, 1144, 1150))  # vollstaendiges Logo wie im Original

webp(mark, "omlivo-mark", height=192)
webp(word, "omlivo-wordmark", height=64)
webp(slogan, "omlivo-slogan", height=24)
webp(logo, "omlivo-logo", width=720)


def icon(size, pad):
    bg = Image.new("RGBA", (size, size), (16, 16, 16, 255))
    inner = size - 2 * pad
    mk = mark.copy()
    mk.thumbnail((inner, inner), Image.LANCZOS)
    bg.alpha_composite(mk, ((size - mk.width) // 2, (size - mk.height) // 2))
    return bg


icon(512, 48).save(f"{out}/icon.png", optimize=True)
icon(180, 20).convert("RGB").save(f"{out}/apple-icon.png", optimize=True)
icon(256, 12).save(f"{out}/favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
