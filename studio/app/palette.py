"""Exact, repeatable colour palettes. No model, no randomness: the same picture and settings give
the same palette every time, to the last digit.

1. Sample the picture: shrink it to at most 256 px (area averaging) and drop transparent pixels,
   so a cut-out gives the palette of the subject only.
2. Seed clusters by median cut in CIELAB (a perceptual colour space), then refine with k-means.
3. Merge clusters closer than a just-noticeable difference (CIEDE2000 < 4.5).
4. For each colour: hex, RGB, Lab, naive CMYK, the closest CSS name, its share of the picture and
   its WCAG contrast against white and black; plus every pair of palette colours that passes AA.
"""

from __future__ import annotations

import io
import json
import struct

import numpy as np
from PIL import Image

from . import colour

SAMPLE_SIDE = 256
MERGE_DE = 4.5
MAX_ITER = 40


def _pixels(img: Image.Image) -> np.ndarray:
    im = img.copy()
    im.thumbnail((SAMPLE_SIDE, SAMPLE_SIDE), Image.Resampling.BOX)
    arr = np.asarray(im.convert('RGBA'), np.uint8).reshape(-1, 4)
    keep = arr[:, 3] >= 128
    if keep.sum() < 16:
        raise ValueError('The picture is almost fully transparent, so there are no colours to read.')
    return arr[keep, :3]


def _median_cut(lab: np.ndarray, k: int) -> list[np.ndarray]:
    boxes = [np.arange(len(lab))]
    while len(boxes) < k:
        # split the box with the widest spread, weighted by how many pixels it holds
        scores = [np.ptp(lab[b], axis=0).max() * np.sqrt(len(b)) if len(b) > 1 else -1 for b in boxes]
        i = int(np.argmax(scores))
        if scores[i] <= 0:
            break
        b = boxes.pop(i)
        axis = int(np.argmax(np.ptp(lab[b], axis=0)))
        order = b[np.argsort(lab[b, axis], kind='stable')]
        half = len(order) // 2
        boxes += [order[:half], order[half:]]
    return boxes


def extract(img: Image.Image, count: int = 8) -> dict:
    count = int(min(16, max(2, count)))
    rgb = _pixels(img)
    lab = colour.rgb_to_lab(rgb.astype(np.float64))

    centres = np.array([lab[b].mean(0) for b in _median_cut(lab, count)])
    for _ in range(MAX_ITER):
        d = ((lab[:, None, :] - centres[None, :, :]) ** 2).sum(-1)
        label = d.argmin(1)
        new = np.array([lab[label == j].mean(0) if np.any(label == j) else centres[j] for j in range(len(centres))])
        if np.allclose(new, centres, atol=1e-3):
            centres = new
            break
        centres = new
    d = ((lab[:, None, :] - centres[None, :, :]) ** 2).sum(-1)
    label = d.argmin(1)
    counts = np.bincount(label, minlength=len(centres)).astype(np.float64)

    # merge near-identical colours (largest absorbs smallest)
    alive = [j for j in np.argsort(-counts, kind='stable') if counts[j] > 0]
    merged: list[tuple[np.ndarray, float]] = []
    for j in alive:
        for m, (c, n) in enumerate(merged):
            if colour.delta_e2000(c, centres[j]) < MERGE_DE:
                total = n + counts[j]
                merged[m] = ((c * n + centres[j] * counts[j]) / total, total)
                break
        else:
            merged.append((centres[j], counts[j]))
    merged.sort(key=lambda cn: -cn[1])
    total = sum(n for _, n in merged)

    white, black = (255, 255, 255), (0, 0, 0)
    colours = []
    for c, n in merged:
        rgb_c = colour.lab_to_rgb(c).tolist()
        lab_c = colour.rgb_to_lab(np.array(rgb_c, np.float64))  # Lab of the colour actually shown
        name, dist = colour.nearest_name(lab_c)
        cw, cb = colour.contrast(rgb_c, white), colour.contrast(rgb_c, black)
        colours.append(
            {
                'hex': colour.to_hex(rgb_c),
                'rgb': rgb_c,
                'lab': [round(float(v), 1) for v in lab_c],
                'cmyk': colour.to_cmyk(rgb_c),
                'share': round(n / total, 4),
                'name': name,
                'nameDistance': round(dist, 1),
                'contrastWhite': round(cw, 2),
                'contrastBlack': round(cb, 2),
                'text': 'white' if cw >= cb else 'black',
            }
        )

    pairs = []
    for i in range(len(colours)):
        for j in range(i + 1, len(colours)):
            r = colour.contrast(colours[i]['rgb'], colours[j]['rgb'])
            if r >= 3:
                pairs.append(
                    {
                        'a': colours[i]['hex'],
                        'b': colours[j]['hex'],
                        'ratio': round(r, 2),
                        'level': 'AAA' if r >= 7 else 'AA' if r >= 4.5 else 'AA large',
                    }
                )
    pairs.sort(key=lambda p: -p['ratio'])
    return {'colours': colours, 'pairs': pairs, 'sampled': int(len(rgb)), 'requested': count}


# ---- swatch files -------------------------------------------------------------------------------

SWATCH_FORMATS = {
    'css': ('text/css', 'css'),
    'json': ('application/json', 'json'),
    'gpl': ('text/plain', 'gpl'),
    'ase': ('application/octet-stream', 'ase'),
}


def _slug(name: str) -> str:
    out = ''.join(ch.lower() if ch.isalnum() else '-' for ch in name).strip('-')
    while '--' in out:
        out = out.replace('--', '-')
    return out or 'palette'


def swatches(name: str, hexes: list[str], fmt: str) -> bytes:
    """A palette file: CSS custom properties, JSON, GIMP/Inkscape .gpl or Adobe .ase."""
    rgbs = []
    for h in hexes:
        h = h.strip().lstrip('#')
        if len(h) != 6 or any(c not in '0123456789abcdefABCDEF' for c in h):
            raise ValueError(f'"{h}" is not a hex colour like #1a2b3c.')
        rgbs.append(tuple(int(h[i : i + 2], 16) for i in (0, 2, 4)))
    if not rgbs or len(rgbs) > 64:
        raise ValueError('Send between 1 and 64 colours.')
    slug = _slug(name)
    labels = [f'{slug}-{i + 1}' for i in range(len(rgbs))]

    if fmt == 'css':
        lines = [f'/* {name}: palette from VisQuery Studio */', ':root {']
        lines += [f'  --{label}: {colour.to_hex(rgb)};' for label, rgb in zip(labels, rgbs)]
        return ('\n'.join(lines) + '\n}\n').encode()
    if fmt == 'json':
        data = {'name': name, 'colours': [{'name': label, 'hex': colour.to_hex(rgb), 'rgb': list(rgb)} for label, rgb in zip(labels, rgbs)]}
        return (json.dumps(data, indent=2) + '\n').encode()
    if fmt == 'gpl':
        lines = ['GIMP Palette', f'Name: {name}', 'Columns: 8', '#']
        lines += [f'{r:3d} {g:3d} {b:3d}\t{label}' for label, (r, g, b) in zip(labels, rgbs)]
        return ('\n'.join(lines) + '\n').encode()
    if fmt == 'ase':
        return _ase(name, labels, rgbs)
    raise ValueError(f'Unknown swatch format "{fmt}".')


def _ase_name(s: str) -> bytes:
    return struct.pack('>H', len(s) + 1) + s.encode('utf-16-be') + b'\x00\x00'


def _ase(group: str, labels: list[str], rgbs: list[tuple[int, int, int]]) -> bytes:
    """Adobe Swatch Exchange 1.0: a group holding one RGB global swatch per colour."""
    blocks = []
    body = _ase_name(group)
    blocks.append(struct.pack('>HI', 0xC001, len(body)) + body)
    for label, (r, g, b) in zip(labels, rgbs):
        body = _ase_name(label) + b'RGB ' + struct.pack('>fff', r / 255, g / 255, b / 255) + struct.pack('>H', 0)
        blocks.append(struct.pack('>HI', 0x0001, len(body)) + body)
    blocks.append(struct.pack('>HI', 0xC002, 0))
    out = io.BytesIO()
    out.write(b'ASEF' + struct.pack('>HHI', 1, 0, len(blocks)))
    for blk in blocks:
        out.write(blk)
    return out.getvalue()
