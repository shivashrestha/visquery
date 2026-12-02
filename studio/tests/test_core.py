import io
import struct
import zipfile

import numpy as np
import pytest
from PIL import Image

from app import colour, export, images, matting, palette
from conftest import png


# ---- colour ----------------------------------------------------------------------------------


def test_ciede2000_reference_pairs():
    # Sharma, Wu and Dalal (2005), table 1, pairs 1, 7 and 17
    cases = [
        ((50.0, 2.6772, -79.7751), (50.0, 0.0, -82.7485), 2.0425),
        ((50.0, 0.0, 0.0), (50.0, -1.0, 2.0), 2.3669),
        ((50.0, 2.5, 0.0), (73.0, 25.0, -18.0), 27.1492),
    ]
    for a, b, want in cases:
        assert colour.delta_e2000(np.array(a), np.array(b)) == pytest.approx(want, abs=1e-4)


def test_lab_round_trip_and_contrast():
    rgb = np.array([[12, 200, 99], [255, 255, 255], [0, 0, 0]])
    assert (colour.lab_to_rgb(colour.rgb_to_lab(rgb)) == rgb).all()
    assert colour.contrast((255, 255, 255), (0, 0, 0)) == pytest.approx(21.0)
    assert colour.nearest_name(colour.rgb_to_lab(np.array([255, 0, 0])))[0] == 'red'


# ---- palette ---------------------------------------------------------------------------------


def test_palette_is_exact_and_repeatable():
    arr = np.zeros((100, 100, 3), np.uint8)
    arr[:, :70] = (15, 23, 42)  # 70 %
    arr[:, 70:] = (180, 83, 9)  # 30 %
    img = Image.fromarray(arr)
    a, b = palette.extract(img, 6), palette.extract(img, 6)
    assert a == b
    hexes = [c['hex'] for c in a['colours']]
    assert hexes == ['#0f172a', '#b45309']  # near-duplicates merged, largest first
    assert a['colours'][0]['share'] == pytest.approx(0.7, abs=0.01)
    assert a['pairs'][0]['level'] in ('AA', 'AA large', 'AAA')


def test_palette_ignores_transparent_pixels():
    arr = np.zeros((50, 50, 4), np.uint8)
    arr[..., :3] = (0, 255, 0)
    arr[:25, :, :3] = (255, 0, 0)
    arr[:25, :, 3] = 255  # only the red half is visible
    result = palette.extract(Image.fromarray(arr, 'RGBA'), 4)
    assert [c['hex'] for c in result['colours']] == ['#ff0000']


def test_ase_file_structure():
    data = palette.swatches('Brand', ['#ff0000', '00ff00'], 'ase')
    assert data[:4] == b'ASEF'
    major, minor, blocks = struct.unpack('>HHI', data[4:12])
    assert (major, minor, blocks) == (1, 0, 4)  # group start, two colours, group end
    pos = 12
    kinds = []
    for _ in range(blocks):
        kind, length = struct.unpack('>HI', data[pos : pos + 6])
        kinds.append(kind)
        pos += 6 + length
    assert kinds == [0xC001, 0x0001, 0x0001, 0xC002]
    assert pos == len(data)


def test_swatch_text_formats():
    assert b'--brand-1: #ff0000;' in palette.swatches('Brand', ['#ff0000'], 'css')
    assert palette.swatches('Brand', ['#ff0000'], 'gpl').startswith(b'GIMP Palette')
    with pytest.raises(ValueError):
        palette.swatches('x', ['#zzzzzz'], 'css')


# ---- export ----------------------------------------------------------------------------------


@pytest.mark.parametrize('ratio', [1.0, 4 / 5, 16 / 9, 9 / 16, 3.0])
def test_crop_box_has_ratio_and_stays_inside(ratio):
    for focus in [(0, 0), (0.5, 0.5), (1, 1), (0.9, 0.1)]:
        x, y, w, h = export.crop_box(3000, 2000, ratio, focus)
        assert x >= 0 and y >= 0 and x + w <= 3000 and y + h <= 2000
        assert w / h == pytest.approx(ratio, rel=0.002)
        assert w == 3000 or h == 2000  # the largest box that fits


def test_crop_box_follows_focus():
    assert export.crop_box(3000, 2000, 1.0, (0, 0.5))[0] == 0
    assert export.crop_box(3000, 2000, 1.0, (1, 0.5))[0] == 1000
    assert export.crop_box(3000, 2000, 1.0, (0.5, 0.5))[0] == 500


def test_export_never_upscales_and_is_deterministic():
    img = Image.fromarray(np.random.default_rng(1).integers(0, 255, (600, 800, 3), np.uint8))
    spec = {'crops': [{'id': '1:1'}, {'id': '16:9', 'width': 4000}], 'formats': ['jpg', 'png']}
    a, entries = export.export_zip(img, 'shot.JPG', spec)
    b, _ = export.export_zip(img, 'shot.JPG', spec)
    assert a == b
    by = {(e['crop'], e['format']): e for e in entries}
    assert by[('1:1', 'png')]['width'] == 600  # crop is 600 px, asked 1080: kept at 600
    assert by[('1:1', 'png')]['upscaleAvoided'] is True
    assert by[('16:9', 'jpg')]['width'] == 800
    with zipfile.ZipFile(io.BytesIO(a)) as zf:
        assert 'manifest.json' in zf.namelist()
        out = Image.open(io.BytesIO(zf.read(by[('16:9', 'jpg')]['file'])))
        assert out.size == (800, 450)
        assert 'exif' not in out.info and out.info.get('icc_profile')


def test_export_rejects_bad_boxes():
    with pytest.raises(ValueError):
        export.plan(800, 600, {'crops': [{'id': '1:1', 'box': [500, 0, 400, 400]}]})
    with pytest.raises(ValueError):
        export.plan(800, 600, {'crops': [{'id': '1:1', 'box': [0, 0, 400, 300]}]})
    assert export.plan(800, 600, {'crops': [{'id': '1:1', 'box': [10, 10, 300, 300]}]})[0].box == (10, 10, 300, 300)


# ---- images ----------------------------------------------------------------------------------


def test_decode_strips_metadata_and_applies_orientation():
    img = Image.new('RGB', (40, 20), (255, 0, 0))
    exif = Image.Exif()
    exif[0x0112] = 6  # rotate 90 degrees
    exif[0x010F] = 'SecretCam'
    buf = io.BytesIO()
    img.save(buf, 'JPEG', exif=exif)
    dec = images.decode(buf.getvalue())
    assert (dec.width, dec.height) == (20, 40)
    out = Image.open(io.BytesIO(images.encode(dec.image, 'jpg')))
    assert b'SecretCam' not in images.encode(dec.image, 'jpg')
    assert not out.getexif()


def test_decode_refuses_garbage_and_bombs(monkeypatch):
    with pytest.raises(images.ImageError):
        images.decode(b'not a picture')
    monkeypatch.setattr(images.config, 'MAX_PIXELS', 1000)
    with pytest.raises(images.ImageError) as e:
        images.decode(png(Image.new('RGB', (100, 100))))
    assert e.value.status == 413


# ---- matting ---------------------------------------------------------------------------------


def _textured_scene(fg, bg, seed=0):
    """1600x1200 photo: a textured disc with thin spokes on a textured background, and its true alpha."""
    import cv2

    h, w = 1200, 1600
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w]
    inside = (xx - 800) ** 2 + (yy - 600) ** 2 <= 360**2
    for k in range(12):
        ang = k * np.pi / 6
        line = np.zeros((h, w), np.uint8)
        p0 = (int(800 + 360 * np.cos(ang)), int(600 + 360 * np.sin(ang)))
        p1 = (int(800 + 480 * np.cos(ang)), int(600 + 480 * np.sin(ang)))
        cv2.line(line, p0, p1, 1, 4)
        inside |= line.astype(bool)
    truth = cv2.GaussianBlur(inside.astype(np.float32), (0, 0), 0.8)
    tex_b = cv2.GaussianBlur(rng.normal(0, 25, (h, w, 3)).astype(np.float32), (0, 0), 12)
    tex_f = cv2.GaussianBlur(rng.normal(0, 25, (h, w, 3)).astype(np.float32), (0, 0), 6)
    a = truth[..., None]
    rgb = (np.array(fg) + tex_f) * a + (np.array(bg) + tex_b) * (1 - a) + rng.normal(0, 4, (h, w, 3))
    return np.clip(rgb, 0, 255).astype(np.uint8), truth


@pytest.mark.parametrize(
    'fg,bg,blur,min_gain',
    [
        ((240, 140, 30), (70, 130, 220), 0, 0.30),  # clear contrast, sharp mask
        ((240, 140, 30), (70, 130, 220), 1, 0.30),  # clear contrast, mask blurred like a model's
        ((170, 120, 90), (150, 140, 120), 0, 0.10),  # low contrast: smaller but real gain
    ],
)
def test_refine_beats_plain_upsampling(fg, bg, blur, min_gain):
    import cv2

    rgb, truth = _textured_scene(fg, bg)
    # The browser's mask is 256 px wide here: 6.25x smaller than the photo, as a 512 mask is for a 3200 px photo.
    coarse = np.asarray(Image.fromarray((truth * 255).astype(np.uint8)).resize((256, 192), Image.Resampling.BOX))
    if blur:
        coarse = cv2.GaussianBlur(coarse, (0, 0), blur)
    plain = cv2.resize(coarse.astype(np.float32) / 255, (1600, 1200), interpolation=cv2.INTER_LINEAR)
    _, alpha = matting.refine(rgb, coarse, decontaminate=False)
    assert alpha.shape == truth.shape
    assert (alpha[600, 800], alpha[5, 5]) == (255, 0)  # deep inside / far outside untouched
    before = np.abs(plain - truth).mean()
    after = np.abs(alpha / 255 - truth).mean()
    assert after < before * (1 - min_gain), (before, after)


def test_refine_keeps_mask_where_colours_match():
    # Subject and background the same colour: nothing to learn from the photo, so the mask stands.
    rgb = np.full((300, 400, 3), 128, np.uint8)
    mask = np.zeros((300, 400), np.uint8)
    mask[100:200, 100:300] = 255
    soft = np.asarray(Image.fromarray(mask).resize((64, 48), Image.Resampling.BILINEAR))
    _, alpha = matting.refine(rgb, soft, decontaminate=False)
    import cv2

    plain = cv2.resize(soft.astype(np.float32) / 255, (400, 300), interpolation=cv2.INTER_LINEAR)
    band = (plain > 0.05) & (plain < 0.95)
    assert np.abs(alpha[band] / 255 - plain[band]).max() < 0.02


def test_decontamination_removes_background_spill(scene):
    rgb, mask = scene
    # Blend a soft edge: pixels on the rim are half sky, half subject.
    soft = np.asarray(Image.fromarray(mask).filter(__import__('PIL.ImageFilter', fromlist=['x']).GaussianBlur(3)))
    a = soft[..., None] / 255.0
    photo = (np.array((240, 140, 30)) * a + np.array((70, 130, 220)) * (1 - a)).astype(np.uint8)
    fg, alpha = matting.refine(photo, soft, edges=False)
    rim = (soft > 60) & (soft < 200)
    # Blue in the rim should fall back toward the subject's own blue (30), away from the sky's (220).
    assert fg[rim][:, 2].mean() < photo[rim][:, 2].mean() - 40


def test_refine_is_deterministic(scene):
    rgb, mask = scene
    a = matting.refine(rgb, mask)
    b = matting.refine(rgb, mask)
    assert all((x == y).all() for x, y in zip(a, b))


def test_strips_give_the_same_result_as_one_pass():
    rgb, truth = _textured_scene((240, 140, 30), (70, 130, 220))
    coarse = np.asarray(Image.fromarray((truth * 255).astype(np.uint8)).resize((256, 192), Image.Resampling.BOX))
    whole = matting.refine(rgb, coarse, rows=100_000)
    strips = matting.refine(rgb, coarse, rows=64)
    assert (whole[1] == strips[1]).all()
    seen = whole[1] > 0  # colours under alpha 0 are never shown (and cleared by composite)
    assert np.abs(whole[0][seen].astype(int) - strips[0][seen]).max() <= 1


def test_transparent_result_hides_the_old_background(scene):
    rgb, mask = scene
    fg, alpha = matting.refine(rgb, mask)
    out = matting.composite(fg, alpha, None)
    assert (out[5, 5] == 0).all()  # far from the subject: no sky left under alpha 0
    assert (out[150, 200, :3] == rgb[150, 200]).all()  # the subject is untouched
