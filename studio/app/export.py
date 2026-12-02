"""Deliverables from one picture: crops at standard aspect ratios, resized and encoded for the web
or a deck, in sRGB with no metadata, zipped with a manifest. Pure geometry and resampling: the
same picture and settings always give byte-identical files.

Crops are chosen around a focus point (the browser lets the visitor click it, default the centre)
or sent as exact boxes after the visitor adjusts them. A crop is the largest box of the ratio that
fits the picture, centred on the focus as far as the edges allow. Output is never upscaled: if the
crop is smaller than the asked width, the file keeps the crop's own size and the manifest says so.
"""

from __future__ import annotations

import io
import json
import re
import zipfile
from dataclasses import dataclass

from PIL import Image

from . import images

PRESETS = {
    '1:1': ('Square', 1080),
    '4:5': ('Portrait', 1080),
    '3:2': ('Classic', 1800),
    '16:9': ('Wide', 1920),
    '9:16': ('Story', 1080),
    '3:1': ('Banner', 1500),
    'original': ('Original ratio', 2400),
}
DEFAULT_QUALITY = {'jpg': 86, 'webp': 82, 'avif': 60, 'png': None}


@dataclass
class Crop:
    id: str
    box: tuple[int, int, int, int]  # x, y, w, h in source pixels
    width: int


def parse_ratio(rid: str, w: int, h: int) -> float:
    if rid == 'original':
        return w / h
    m = re.fullmatch(r'(\d{1,3}):(\d{1,3})', rid)
    if not m or int(m[1]) == 0 or int(m[2]) == 0:
        raise ValueError(f'"{rid}" is not a ratio like 4:5.')
    return int(m[1]) / int(m[2])


def crop_box(w: int, h: int, ratio: float, focus: tuple[float, float] = (0.5, 0.5)) -> tuple[int, int, int, int]:
    """The largest `ratio` box inside w x h, centred on `focus` (0..1 each) where the edges allow."""
    if w / h > ratio:
        ch = h
        cw = min(w, round(h * ratio))
    else:
        cw = w
        ch = min(h, round(w / ratio))
    fx = min(1.0, max(0.0, focus[0])) * w
    fy = min(1.0, max(0.0, focus[1])) * h
    x = int(min(max(round(fx - cw / 2), 0), w - cw))
    y = int(min(max(round(fy - ch / 2), 0), h - ch))
    return x, y, int(cw), int(ch)


def plan(w: int, h: int, spec: dict) -> list[Crop]:
    """Validate the request's crops, filling in boxes from the focus point where none were sent."""
    focus = spec.get('focus') or [0.5, 0.5]
    if not (isinstance(focus, list) and len(focus) == 2 and all(isinstance(v, (int, float)) for v in focus)):
        raise ValueError('focus must be [x, y], each between 0 and 1.')
    crops_in = spec.get('crops') or [{'id': k} for k in ('1:1', '4:5', '16:9', '9:16')]
    if not isinstance(crops_in, list) or not 1 <= len(crops_in) <= 12:
        raise ValueError('Ask for between 1 and 12 crops.')
    out: list[Crop] = []
    seen = set()
    for c in crops_in:
        rid = str(c.get('id', ''))
        if rid not in PRESETS and not re.fullmatch(r'\d{1,3}:\d{1,3}', rid):
            raise ValueError(f'Unknown crop "{rid}".')
        width = int(c.get('width') or PRESETS.get(rid, ('', 1600))[1])
        if not 16 <= width <= 8000:
            raise ValueError('Widths must be between 16 and 8000 pixels.')
        key = (rid, width)
        if key in seen:
            continue
        seen.add(key)
        ratio = parse_ratio(rid, w, h)
        box = c.get('box')
        if box is not None:
            if not (isinstance(box, list) and len(box) == 4 and all(isinstance(v, (int, float)) for v in box)):
                raise ValueError('A box is [x, y, width, height] in pixels.')
            x, y, bw, bh = (int(round(v)) for v in box)
            if bw < 8 or bh < 8 or x < 0 or y < 0 or x + bw > w or y + bh > h:
                raise ValueError(f'The {rid} box falls outside the picture.')
            if abs(bw / bh - ratio) > 0.02 * ratio:
                raise ValueError(f'The {rid} box is not {rid}.')
            box_t = (x, y, bw, bh)
        else:
            box_t = crop_box(w, h, ratio, (float(focus[0]), float(focus[1])))
        out.append(Crop(rid, box_t, width))
    return out


def render(img: Image.Image, crop: Crop) -> tuple[Image.Image, bool]:
    """Crop and resize with Lanczos. Returns the image and whether upscaling was avoided."""
    x, y, cw, ch = crop.box
    tw = min(crop.width, cw)
    th = max(1, round(tw * ch / cw))
    out = img.resize((tw, th), Image.Resampling.LANCZOS, box=(x, y, x + cw, y + ch), reducing_gap=3.0)
    return out, crop.width > cw


def safe_stem(name: str) -> str:
    stem = re.sub(r'\.[A-Za-z0-9]{1,5}$', '', name or 'picture')
    stem = re.sub(r'[^A-Za-z0-9._-]+', '-', stem).strip('-.') or 'picture'
    return stem[:60]


def build(img: Image.Image, stem: str, spec: dict, zf: zipfile.ZipFile, prefix: str = '') -> list[dict]:
    """Write every crop in every format into `zf`; return the manifest entries."""
    formats = spec.get('formats') or ['jpg', 'webp']
    if not isinstance(formats, list) or not formats or any(f not in DEFAULT_QUALITY for f in formats):
        raise ValueError('Formats must be some of jpg, webp, avif and png.')
    quality = spec.get('quality') or {}
    background = spec.get('background')  # for jpg from a transparent picture
    entries = []
    for crop in plan(img.width, img.height, spec):
        out, avoided = render(img, crop)
        for fmt in formats:
            pic = out
            if pic.mode == 'RGBA' and fmt == 'jpg':
                bg = Image.new('RGB', pic.size, _hex(background) if background else (255, 255, 255))
                bg.paste(pic, mask=pic.getchannel('A'))
                pic = bg
            q = quality.get(fmt) if isinstance(quality, dict) else None
            data = images.encode(pic, fmt, int(q) if q else DEFAULT_QUALITY[fmt])
            label = crop.id.replace(':', 'x')
            name = f'{prefix}{stem}-{label}-{pic.width}x{pic.height}.{fmt}'
            zf.writestr(name, data)
            entries.append(
                {
                    'file': name,
                    'crop': crop.id,
                    'box': list(crop.box),
                    'width': pic.width,
                    'height': pic.height,
                    'format': fmt,
                    'bytes': len(data),
                    'upscaleAvoided': avoided,
                }
            )
    return entries


def _hex(h: str) -> tuple[int, int, int]:
    h = str(h).lstrip('#')
    if not re.fullmatch(r'[0-9a-fA-F]{6}', h):
        raise ValueError('Background must be a hex colour like #ffffff.')
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def export_zip(img: Image.Image, filename: str, spec: dict) -> tuple[bytes, list[dict]]:
    buf = io.BytesIO()
    stem = safe_stem(filename)
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_STORED) as zf:
        entries = build(img, stem, spec, zf)
        zf.writestr('manifest.json', json.dumps({'source': {'width': img.width, 'height': img.height}, 'files': entries}, indent=2))
    return buf.getvalue(), entries
