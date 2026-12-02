"""Decoding uploads safely, and encoding results.

Every upload goes through `decode`: size and pixel limits (so a decompression bomb is refused, not
decoded), the EXIF orientation applied, and the colours converted to sRGB using the file's own
ICC profile. Results are written with an sRGB profile and no other metadata (no EXIF, GPS or
camera serials leave the service).
"""

from __future__ import annotations

import io
from dataclasses import dataclass

from PIL import Image, ImageCms, ImageOps, UnidentifiedImageError

from . import config

SRGB = ImageCms.createProfile('sRGB')
SRGB_BYTES = ImageCms.ImageCmsProfile(SRGB).tobytes()

FORMATS = {
    'png': ('PNG', 'image/png'),
    'jpg': ('JPEG', 'image/jpeg'),
    'webp': ('WEBP', 'image/webp'),
    'avif': ('AVIF', 'image/avif'),
}


class ImageError(ValueError):
    """An upload that cannot be used, with a message fit to show the visitor."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


@dataclass
class Decoded:
    image: Image.Image  # 'RGB' or 'RGBA', sRGB
    width: int
    height: int
    converted_from: str | None  # name of the source colour profile, when one was converted


def decode(data: bytes) -> Decoded:
    if not data:
        raise ImageError('The file is empty.')
    if len(data) > config.MAX_UPLOAD_MB * 1024 * 1024:
        raise ImageError(f'That file is larger than {config.MAX_UPLOAD_MB} MB.', 413)
    Image.MAX_IMAGE_PIXELS = config.MAX_PIXELS
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except Image.DecompressionBombError:
        raise ImageError(f'That picture has more than {config.MAX_PIXELS // 1_000_000} million pixels.', 413)
    except (UnidentifiedImageError, OSError, SyntaxError):
        raise ImageError('That file is not a picture this service can read (use JPEG, PNG, WebP, AVIF or TIFF).')

    icc = img.info.get('icc_profile')
    img = ImageOps.exif_transpose(img)
    has_alpha = img.mode in ('RGBA', 'LA', 'PA') or (img.mode == 'P' and 'transparency' in img.info)

    # Normalise odd modes first (16-bit greys, palettes, CMYK without a profile, ...).
    if img.mode == 'CMYK' and icc:
        pass  # converted with its profile below
    elif img.mode not in ('RGB', 'RGBA'):
        img = img.convert('RGBA' if has_alpha else 'RGB')

    converted_from = None
    if icc:
        try:
            src = ImageCms.ImageCmsProfile(io.BytesIO(icc))
            name = ImageCms.getProfileDescription(src).strip()
            if 'srgb' not in name.lower():
                alpha = img.getchannel('A') if img.mode == 'RGBA' else None
                base = img.convert('RGB') if img.mode == 'RGBA' else img
                img = ImageCms.profileToProfile(
                    base, src, SRGB, renderingIntent=ImageCms.Intent.PERCEPTUAL, outputMode='RGB'
                )
                if alpha is not None:
                    img.putalpha(alpha)
                converted_from = name
        except (ImageCms.PyCMSError, OSError):
            pass  # a broken profile: keep the pixels as they are
    if img.mode not in ('RGB', 'RGBA'):
        img = img.convert('RGB')
    img.info.clear()
    return Decoded(img, img.width, img.height, converted_from)


def encode(img: Image.Image, fmt: str, quality: int | None = None) -> bytes:
    """Write `img` as png, jpg, webp or avif with an sRGB profile and no other metadata."""
    if fmt not in FORMATS:
        raise ImageError(f'Unknown format "{fmt}".')
    pil_fmt, _ = FORMATS[fmt]
    if fmt == 'jpg' and img.mode == 'RGBA':
        raise ImageError('JPEG has no transparency: pick a background colour or another format.')
    out = io.BytesIO()
    opts: dict = {'icc_profile': SRGB_BYTES}
    if fmt == 'png':
        opts['optimize'] = True
    elif fmt == 'jpg':
        opts.update(quality=quality or 88, optimize=True, progressive=True, subsampling='4:2:0' if (quality or 88) < 90 else '4:4:4')
    elif fmt == 'webp':
        opts.update(quality=quality or 84, method=5)
    elif fmt == 'avif':
        opts.update(quality=quality or 62, speed=6)
    img.save(out, pil_fmt, **opts)
    return out.getvalue()


def content_type(fmt: str) -> str:
    return FORMATS[fmt][1]
