"""Turn a rough subject mask into a clean, full-resolution cut-out. No model runs here.

The mask comes from the visitor's browser (BiRefNet at 512 x 512, plus any brush edits). This
module does the deterministic part a compositor would do by hand:

1. Upsample the mask to the photo's size.
2. Re-solve the edge from the photo's own colours. In a thin band around the mask's edge, each
   pixel is compared with the nearby colours the mask is sure about: the subject's (F) and the
   background's (B). Its opacity is where it sits between them, alpha = (I - B).(F - B) / |F - B|^2,
   the linear compositing model every matting method starts from. Where F and B are too alike to
   tell apart, the mask's own value is kept. The solid inside and the empty outside are never
   changed. On test scenes with a mask 6x smaller than the photo this cuts edge error by 10-40 %
   against plain upsampling (tests/test_core.py).
3. Estimate the true foreground colour in semi-transparent pixels with blur-fusion (Forte and
   Pitie, 2021), which removes the old background's colour from hair, leaves and glass. Without it,
   a subject cut from a blue sky keeps a blue fringe on any new background.

Both steps are box filters, so the picture is processed in horizontal strips with enough overlap
that every strip sees all the pixels its filters reach: the result is identical to processing the
whole picture at once, while memory stays at a few hundred MB for any size.

Same inputs, same output: there is no randomness anywhere.
"""

from __future__ import annotations

from collections.abc import Iterator

import cv2
import numpy as np

from . import config

STRIP_ROWS = 256


def _strips(h: int, margin: int, rows: int | None = None) -> Iterator[tuple[int, int, int, int]]:
    """(read_from, read_to, keep_from, keep_to) row ranges covering 0..h, read ranges padded by margin."""
    rows = rows or max(STRIP_ROWS, margin)  # strips no thinner than their overlap, or work repeats
    for y0 in range(0, h, rows):
        y1 = min(h, y0 + rows)
        yield max(0, y0 - margin), min(h, y1 + margin), y0, y1


def work_size(width: int, height: int) -> tuple[int, int]:
    """The size refinement runs at: the photo's own size, scaled down only past MAX_WORK_PIXELS."""
    px = width * height
    if px <= config.MAX_WORK_PIXELS:
        return width, height
    s = (config.MAX_WORK_PIXELS / px) ** 0.5
    return max(1, round(width * s)), max(1, round(height * s))


# ---- edge ----------------------------------------------------------------------------------------


def _local_mean(img: np.ndarray, weight: np.ndarray, r: int) -> tuple[np.ndarray, np.ndarray]:
    """Mean colour of the weighted pixels within r of each pixel, and how many there were."""
    k = (2 * r + 1, 2 * r + 1)
    num = cv2.boxFilter(img * weight[:, :, None], -1, k, normalize=False, borderType=cv2.BORDER_REFLECT)
    den = cv2.boxFilter(weight, -1, k, normalize=False, borderType=cv2.BORDER_REFLECT)
    num /= np.maximum(den, 1e-6)[:, :, None]
    return num, den


def solve_edge(img: np.ndarray, alpha: np.ndarray, solid: np.ndarray, empty: np.ndarray, r: int) -> np.ndarray:
    """Opacity from the colour model, given float32 maps of where the mask is sure (1) of each side."""
    f, nf = _local_mean(img, solid, r)
    b, nb = _local_mean(img, empty, r)
    f -= b  # f is now F - B
    dd = np.einsum('ijk,ijk->ij', f, f)
    np.subtract(img, b, out=b)  # b is now I - B
    solved = np.einsum('ijk,ijk->ij', b, f) / (dd + 1e-6)
    np.clip(solved, 0, 1, out=solved)
    # Trust the colours only where subject and background differ by more than ~0.14 (of 1) and both
    # were actually seen nearby; elsewhere keep the mask.
    trust = np.clip(dd / 0.02, 0, 1) * (nf > 0) * (nb > 0)
    return (trust * solved + (1 - trust) * alpha).astype(np.float32)


def _refine_alpha(rgb: np.ndarray, alpha: np.ndarray, src_px: float, rows: int | None) -> np.ndarray:
    # The band where the edge may move: 1.5 source-mask pixels either side, at least 3 px.
    band_r = max(3, round(src_px * 1.5))
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * band_r + 1, 2 * band_r + 1))
    solid = cv2.erode((alpha > 0.98).astype(np.uint8), kernel)
    empty = cv2.erode((alpha < 0.02).astype(np.uint8), kernel)
    r = band_r * 3
    out = alpha.copy()
    for a0, a1, k0, k1 in _strips(alpha.shape[0], r + 2, rows):
        s, e = solid[a0:a1], empty[a0:a1]
        band = (s == 0) & (e == 0)
        if not band[k0 - a0 : k1 - a0].any():
            continue
        img = rgb[a0:a1].astype(np.float32) / 255.0
        solved = solve_edge(img, alpha[a0:a1], s.astype(np.float32), e.astype(np.float32), r)
        keep = slice(k0 - a0, k1 - a0)
        out[k0:k1] = np.where(band[keep], solved[keep], out[k0:k1])
    out[solid == 1] = 1.0
    out[empty == 1] = 0.0
    # Hard-clean the near-certain values so flat areas carry no faint haze.
    out[out < 0.015] = 0.0
    out[out > 0.985] = 1.0
    return out


# ---- colour --------------------------------------------------------------------------------------


def _blur_fusion(img: np.ndarray, fg: np.ndarray, bg: np.ndarray, alpha: np.ndarray, r: int):
    k = (r, r)
    a3 = alpha[:, :, None]
    blurred_a = cv2.blur(alpha, k)[:, :, None]
    blurred_f = cv2.blur(fg * a3, k) / (blurred_a + 1e-5)
    blurred_b = cv2.blur(bg * (1 - a3), k) / ((1 - blurred_a) + 1e-5)
    fg = blurred_f + a3 * (img - a3 * blurred_f - (1 - a3) * blurred_b)
    return np.clip(fg, 0, 1, out=fg), blurred_b


def estimate_foreground(img: np.ndarray, alpha: np.ndarray, r: int) -> np.ndarray:
    """Foreground colours for an RGB float image and its alpha (blur-fusion, two passes)."""
    fg, bg = _blur_fusion(img, img, img, alpha, r)
    fg, _ = _blur_fusion(img, fg, bg, alpha, 6)
    return fg


def _decontaminate(rgb: np.ndarray, alpha: np.ndarray, rows: int | None) -> np.ndarray:
    r = max(8, round(90 * max(alpha.shape) / 1024))
    partial = (alpha > 0) & (alpha < 1)
    out = rgb.copy()
    for a0, a1, k0, k1 in _strips(alpha.shape[0], r + 12, rows):
        if not partial[k0:k1].any():
            continue  # fully opaque or fully clear rows keep their own colours
        img = rgb[a0:a1].astype(np.float32) / 255.0
        fg = estimate_foreground(img, alpha[a0:a1], r)[k0 - a0 : k1 - a0]
        # Opaque pixels keep the photo's colour; semi-transparent ones get the estimate, and clear ones
        # get the subject's colours bled outward, so a resized PNG shows no fringe of the old background.
        p = alpha[k0:k1] < 1
        out[k0:k1][p] = (fg[p] * 255.0 + 0.5).astype(np.uint8)
    return out


# ---- entry points --------------------------------------------------------------------------------


def refine(
    rgb: np.ndarray, mask: np.ndarray, *, edges: bool = True, decontaminate: bool = True, rows: int | None = None
) -> tuple[np.ndarray, np.ndarray]:
    """Refine a mask against its photo.

    rgb: uint8 HxWx3 (sRGB). mask: uint8 or float, any size, 0 = background, 255/1.0 = subject.
    Returns (foreground uint8 HxWx3, alpha uint8 HxW) at the photo's size.
    """
    h, w = rgb.shape[:2]
    m = mask.astype(np.float32)
    if m.ndim == 3:
        m = m[:, :, 0]
    if m.max() > 1.0:
        m /= 255.0
    alpha = cv2.resize(m, (w, h), interpolation=cv2.INTER_LINEAR) if m.shape != (h, w) else m.copy()
    np.clip(alpha, 0, 1, out=alpha)

    if edges:
        alpha = _refine_alpha(rgb, alpha, max(h, w) / max(m.shape), rows)
    fg = _decontaminate(rgb, alpha, rows) if decontaminate else rgb.copy()
    return fg, (alpha * 255.0 + 0.5).astype(np.uint8)


def composite(fg: np.ndarray, alpha: np.ndarray, background: tuple[int, int, int] | None) -> np.ndarray:
    """RGBA (background None) or RGB over a flat colour, uint8.

    A transparent result carries no hidden copy of the old background: clear pixels more than a few
    pixels from the subject are set to black.
    """
    if background is None:
        near = cv2.dilate((alpha > 0).astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
        fg = fg.copy()
        fg[~near] = 0
        return np.dstack([fg, alpha])
    a = alpha.astype(np.float32)[:, :, None] / 255.0
    bg = np.array(background, np.float32)[None, None, :]
    out = fg.astype(np.float32) * a + bg * (1 - a)
    return (out + 0.5).astype(np.uint8)
