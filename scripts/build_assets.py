"""Build the static image assets for visquery.com from the sample photos.

    python scripts/build_assets.py

Needs only Pillow (pip install pillow). Writes:

  public/hero/<sample>.bin      point fields for the three.js hero (3:2 crop, 96 x 64)
  public/og/<slug>.jpg          halftone duotone plate image, 1200 x 630, for link previews (og:image)

The home page draws the same halftone live on a canvas (components/Halftone.tsx), so the
plate-to-photo mapping lives in one place: lib/plate-art.json.

Run it again whenever a sample photo or the plate list changes. Nothing here runs at
request time: the outputs are committed like any other static file.

Hero field format (little-endian):
  4 bytes   magic b"VQF1"
  uint16    grid width  w
  uint16    grid height h
  n*3 uint8 sRGB colour per cell (n = w*h, row-major, top row first)
  n*3 int8  OKLab position per cell: L scaled to [-127, 127], a and b times 317
  n   uint8 edge strength per cell (Sobel-like magnitude, normalised to 0..255)
"""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parent.parent
SAMPLES = ROOT / "public" / "samples"
HERO_OUT = ROOT / "public" / "hero"
OG_OUT = ROOT / "public" / "og"

HERO_W, HERO_H = 96, 64  # 3:2 grid, 6,144 cells: 8 to 9 px between dots in the hero

PAPER = (248, 245, 241)  # v1 parchment, same as --bg
INK = (22, 23, 29)
# Process inks, one per verb. Keep in sync with --read / --create / --explore in app/globals.css.
VERB_INK = {
    "read": (0, 160, 220),
    "create": (230, 0, 126),
    "explore": (255, 221, 0),
}

# slug -> {verb, sample, focus}; shared with the site.
PLATES = json.loads((ROOT / "lib" / "plate-art.json").read_text(encoding="utf-8"))


# ---------- colour ----------

def srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def oklab(r: int, g: int, b: int) -> tuple[float, float, float]:
    """sRGB bytes to OKLab (Bjorn Ottosson, 2020)."""
    rl, gl, bl = (srgb_to_linear(v / 255) for v in (r, g, b))
    l = 0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl
    m = 0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl
    s = 0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl
    l, m, s = (math.copysign(abs(v) ** (1 / 3), v) for v in (l, m, s))
    return (
        0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    )


def pixels(img: Image.Image) -> list:
    getter = getattr(img, "get_flattened_data", None) or img.getdata
    return list(getter())


def clamp_i8(v: float) -> int:
    return max(-127, min(127, round(v)))


# ---------- hero fields ----------

def build_hero_field(src: Path, dst: Path) -> int:
    img = Image.open(src).convert("RGB")
    w, h = HERO_W, HERO_H
    small = ImageOps.fit(img, (w, h), Image.Resampling.LANCZOS, centering=(0.5, 0.4))
    gray = small.convert("L")
    gx = gray.filter(ImageFilter.Kernel((3, 3), [-1, 0, 1, -2, 0, 2, -1, 0, 1], scale=1, offset=128))
    gy = gray.filter(ImageFilter.Kernel((3, 3), [-1, -2, -1, 0, 0, 0, 1, 2, 1], scale=1, offset=128))
    mags = [math.hypot(a - 128, b - 128) for a, b in zip(pixels(gx), pixels(gy))]
    top = sorted(mags)[int(len(mags) * 0.98)] or 1.0

    rgb = bytearray()
    lab = bytearray()
    edge = bytearray()
    for (r, g, b), m in zip(pixels(small), mags):
        L, A, B = oklab(r, g, b)
        rgb += bytes((r, g, b))
        lab += struct.pack("bbb", clamp_i8(L * 254 - 127), clamp_i8(A * 317), clamp_i8(B * 317))
        edge.append(min(255, round(255 * m / top)))

    dst.write_bytes(b"VQF1" + struct.pack("<HH", w, h) + bytes(rgb) + bytes(lab) + bytes(edge))
    return dst.stat().st_size


# ---------- halftone plates ----------

def cover(img: Image.Image, size: tuple[int, int], focus: tuple[float, float]) -> Image.Image:
    return ImageOps.fit(img, size, Image.Resampling.LANCZOS, centering=focus)


def screen(darkness: Image.Image, cell: float, angle_deg: float, gain: float, colour, ss: int) -> Image.Image:
    """One halftone screen: dots on a grid rotated by angle, area proportional to darkness."""
    w, h = darkness.size
    W, H = w * ss, h * ss
    layer = Image.new("RGB", (W, H), (255, 255, 255))
    draw = ImageDraw.Draw(layer)
    px = darkness.load()
    a = math.radians(angle_deg)
    ca, sa = math.cos(a), math.sin(a)
    reach = math.hypot(w, h)
    n = int(reach / cell) + 2
    cx, cy = w / 2, h / 2
    for i in range(-n, n + 1):
        for j in range(-n, n + 1):
            u, v = i * cell, j * cell
            x = cx + u * ca - v * sa
            y = cy + u * sa + v * ca
            if not (0 <= x < w and 0 <= y < h):
                continue
            d = (px[int(x), int(y)] / 255) * gain
            if d < 0.02:
                continue
            # A dot of radius r covers pi r^2 of a cell^2 square; solve for coverage d.
            r = cell * math.sqrt(min(d, 1.25) / math.pi) * ss
            X, Y = x * ss, y * ss
            draw.ellipse((X - r, Y - r, X + r, Y + r), fill=colour)
    return layer.resize((w, h), Image.Resampling.LANCZOS)


def build_plate(verb: str, sample: str, focus, dst: Path, size: tuple[int, int], cell: float) -> int:
    img = cover(Image.open(SAMPLES / sample).convert("RGB"), size, focus)
    gray = ImageOps.autocontrast(img.convert("L"), cutoff=1)
    dark = ImageOps.invert(gray)
    # Key (ink) screen carries the shadows; the verb ink carries the midtones.
    key = dark.point(lambda v: int(255 * max(0.0, (v / 255 - 0.4) / 0.6) ** 1.3))
    mid = dark.point(lambda v: int(255 * (v / 255) ** 0.9))
    ink_layer = screen(key, cell=cell, angle_deg=45, gain=0.95, colour=INK, ss=3)
    verb_layer = screen(mid, cell=cell, angle_deg=15, gain=0.85, colour=VERB_INK[verb], ss=3)
    paper = Image.new("RGB", size, PAPER)
    out = ImageChops.multiply(ImageChops.multiply(paper, verb_layer), ink_layer)
    out.save(dst, "JPEG", quality=62, optimize=True, progressive=True)
    return dst.stat().st_size


def build_og_home(dst: Path, size=(1200, 630)) -> int:
    """Three screens, one per verb ink, plus key: a full CMYK halftone of the hero photo."""
    img = cover(Image.open(SAMPLES / "mudejar-revival-seville-dome.jpg").convert("RGB"), size, (0.5, 0.4))
    img = ImageOps.autocontrast(img, cutoff=1)
    r, g, b = img.split()
    out = Image.new("RGB", size, PAPER)
    for channel, verb, angle in ((r, "read", 15), (g, "create", 75), (b, "explore", 0)):
        amount = ImageOps.invert(channel).point(lambda v: int(255 * (v / 255) ** 1.1))
        out = ImageChops.multiply(out, screen(amount, cell=10, angle_deg=angle, gain=0.8, colour=VERB_INK[verb], ss=3))
    key = ImageOps.invert(img.convert("L")).point(lambda v: int(255 * max(0.0, (v / 255 - 0.55) / 0.45) ** 1.4))
    out = ImageChops.multiply(out, screen(key, cell=10, angle_deg=45, gain=0.9, colour=INK, ss=3))
    out.save(dst, "JPEG", quality=62, optimize=True, progressive=True)
    return dst.stat().st_size


def main() -> None:
    HERO_OUT.mkdir(parents=True, exist_ok=True)
    OG_OUT.mkdir(parents=True, exist_ok=True)
    for src in sorted(SAMPLES.glob("*.jpg")):
        size = build_hero_field(src, HERO_OUT / f"{src.stem}.bin")
        print(f"hero   {src.stem:42s} {size / 1024:6.1f} KB")
    for slug, art in PLATES.items():
        size = build_plate(art["verb"], art["sample"], tuple(art["focus"]), OG_OUT / f"{slug}.jpg", (1200, 630), cell=11)
        print(f"og     {slug:42s} {size / 1024:6.1f} KB")
    # The home page shares one card: the hero photo in all three inks.
    size = build_og_home(OG_OUT / "home.jpg")
    print(f"og     {'home':42s} {size / 1024:6.1f} KB")


if __name__ == "__main__":
    main()
