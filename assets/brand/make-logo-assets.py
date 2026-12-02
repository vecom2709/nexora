"""Stellt das NEXORA-Logo frei (schwarzer Hintergrund -> Alpha) und erzeugt die Varianten.

Nur bei einem neuen Logo noetig (braucht Python 3 mit Pillow und NumPy):
  python assets/brand/make-logo-assets.py assets/brand/nexora-logo-original.jpg <ausgabeordner>
Danach nexora-*.webp nach public/brand/ und icon.png, apple-icon.png, favicon.ico nach src/app/ kopieren.
Die Ausschnitte (Zeichen, Wortmarke, ganzes Logo) sind auf das Original 1600 x 900 abgestimmt.
"""
import sys, os
from PIL import Image
import numpy as np

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
rgb = np.asarray(Image.open(src).convert("RGB")).astype(np.float64)
m = rgb.max(axis=2)
LO, HI = 10.0, 120.0
a = np.clip((m - LO) / (HI - LO), 0, 1)
# Unpremultiply gegen Schwarz: Bild = a * Farbe  ->  Farbe = Bild / a
safe = np.where(a > 0, a, 1)[..., None]
col = np.clip(rgb / safe, 0, 255)
rgba = np.dstack([col, a * 255]).round().astype(np.uint8)
full = Image.fromarray(rgba, "RGBA")

def crop(box, width=None):
    im = full.crop(box)
    bb = im.getchannel("A").point(lambda v: 255 if v > 6 else 0).getbbox()
    im = im.crop(bb)
    if width and im.width > width:
        im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    return im

logo = crop((140, 40, 1460, 830), 1200)
mark = crop((440, 40, 1230, 512), 640)
word = crop((160, 508, 1450, 640), 1000)
def webp(im, name, height=None, width=None):
    im = im.copy()
    if height: im = im.resize((round(im.width * height / im.height), height), Image.LANCZOS)
    if width: im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    im.save(f"{out}/{name}.webp", "WEBP", quality=90, method=6)
    print(name, im.size, os.path.getsize(f"{out}/{name}.webp"))
webp(mark, "nexora-mark", height=128)
webp(word, "nexora-wordmark", height=48)
webp(logo, "nexora-logo", width=720)

# Icons: Zeichen auf dunklem Grund (voll deckend; Systeme maskieren selbst)
def icon(size, pad):
    bg = Image.new("RGBA", (size, size), (16, 14, 10, 255))
    inner = size - 2 * pad
    mk = mark.copy(); mk.thumbnail((inner, inner), Image.LANCZOS)
    bg.alpha_composite(mk, ((size - mk.width) // 2, (size - mk.height) // 2))
    return bg
icon(512, 40).save(f"{out}/icon.png", optimize=True)
icon(180, 18).convert("RGB").save(f"{out}/apple-icon.png", optimize=True)
icon(256, 10).save(f"{out}/favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])

