import io
import os
import sys
import tempfile
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

os.environ.setdefault('STUDIO_TMP', str(Path(tempfile.gettempdir()) / 'visquery-studio-tests'))
os.environ.setdefault('STUDIO_RATE_LIMIT', '10000')
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def png(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, 'PNG')
    return buf.getvalue()


@pytest.fixture
def scene():
    """A 400x300 photo: blue sky, an orange disc (the subject) and its exact mask."""
    h, w = 300, 400
    yy, xx = np.mgrid[0:h, 0:w]
    inside = (xx - 200) ** 2 + (yy - 150) ** 2 <= 90**2
    rgb = np.zeros((h, w, 3), np.uint8)
    rgb[:] = (70, 130, 220)
    rgb[inside] = (240, 140, 30)
    mask = np.where(inside, 255, 0).astype(np.uint8)
    return rgb, mask
