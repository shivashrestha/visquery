import io
import json
import time
import zipfile

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import app
from conftest import png

client = TestClient(app)


def test_health():
    assert client.get('/health').json()['ok'] is True


def test_search_engines_are_kept_out():
    r = client.get('/robots.txt')
    assert r.status_code == 200
    assert 'Disallow: /' in r.text
    for path in ('/health', '/', '/no-such-page'):
        assert client.get(path).headers['x-robots-tag'] == 'noindex, nofollow'


def test_cutout_refine_returns_transparent_png(scene):
    rgb, mask = scene
    r = client.post(
        '/cutout/refine',
        files={'file': ('cat.jpg', png(Image.fromarray(rgb)), 'image/png'), 'mask': ('mask.png', png(Image.fromarray(mask)), 'image/png')},
        data={'options': json.dumps({'format': 'png'})},
    )
    assert r.status_code == 200, r.text
    assert 'cat-cutout.png' in r.headers['content-disposition']
    out = Image.open(io.BytesIO(r.content))
    assert out.mode == 'RGBA' and out.size == (400, 300)
    a = np.asarray(out.getchannel('A'))
    assert a[150, 200] == 255 and a[5, 5] == 0


def test_cutout_on_colour_background(scene):
    rgb, mask = scene
    r = client.post(
        '/cutout/refine',
        files={'file': ('a.png', png(Image.fromarray(rgb)), 'image/png'), 'mask': ('m.png', png(Image.fromarray(mask)), 'image/png')},
        data={'options': json.dumps({'format': 'jpg', 'background': '#ffffff'})},
    )
    assert r.status_code == 200
    out = Image.open(io.BytesIO(r.content)).convert('RGB')
    assert out.getpixel((5, 5)) == pytest.approx((255, 255, 255), abs=3)


def test_cutout_rejects_mismatched_mask(scene):
    rgb, _ = scene
    r = client.post(
        '/cutout/refine',
        files={'file': ('a.png', png(Image.fromarray(rgb)), 'image/png'), 'mask': ('m.png', png(Image.new('L', (100, 100))), 'image/png')},
    )
    assert r.status_code == 400 and 'mask' in r.json()['error']


def test_palette_endpoint_and_swatches():
    img = Image.new('RGB', (64, 64), (15, 23, 42))
    r = client.post('/palette', files={'file': ('p.png', png(img), 'image/png')}, data={'count': '5'})
    assert r.status_code == 200
    body = r.json()
    assert body['colours'][0]['hex'] == '#0f172a' and body['source']['width'] == 64
    s = client.post('/palette/swatches', data={'hexes': '#0f172a,#b45309', 'format': 'ase', 'name': 'Brand kit'})
    assert s.status_code == 200 and s.content[:4] == b'ASEF'
    assert 'brand-kit.ase' in s.headers['content-disposition']


def test_bad_upload_is_a_clear_400():
    r = client.post('/palette', files={'file': ('x.png', b'hello', 'image/png')})
    assert r.status_code == 400 and 'not a picture' in r.json()['error']


def test_export_endpoint():
    img = Image.new('RGB', (1200, 800), (200, 10, 10))
    spec = {'crops': [{'id': '1:1'}, {'id': '9:16'}], 'formats': ['webp'], 'focus': [0.2, 0.5]}
    r = client.post('/export', files={'file': ('hero.png', png(img), 'image/png')}, data={'spec': json.dumps(spec)})
    assert r.status_code == 200, r.text
    with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
        manifest = json.loads(zf.read('manifest.json'))
    assert {f['crop'] for f in manifest['files']} == {'1:1', '9:16'}
    square = next(f for f in manifest['files'] if f['crop'] == '1:1')
    assert square['box'] == [0, 0, 800, 800]  # focus at 20 % pushes the square to the left edge


def test_batch_palette_round_trip():
    files = [('files', (f'{c}.png', png(Image.new('RGB', (32, 32), c)), 'image/png')) for c in ('red', 'blue')]
    files.append(('files', ('bad.png', b'nope', 'image/png')))
    r = client.post('/batch', files=files, data={'op': 'palette'})
    assert r.status_code == 202, r.text
    job = r.json()['id']
    for _ in range(100):
        status = client.get(f'/batch/{job}').json()
        if status['status'] in ('done', 'failed'):
            break
        time.sleep(0.05)
    assert status['status'] == 'done' and status['done'] == 2
    assert status['errors'][0]['file'] == 'bad.png'
    d = client.get(f'/batch/{job}/download')
    with zipfile.ZipFile(io.BytesIO(d.content)) as zf:
        names = zf.namelist()
    assert 'red.palette.json' in names and 'summary.json' in names
    assert client.delete(f'/batch/{job}').status_code == 200
    assert client.get(f'/batch/{job}').status_code == 404


def test_batch_cutout_needs_masks():
    files = [('files', ('a.png', png(Image.new('RGB', (32, 32))), 'image/png'))]
    r = client.post('/batch', files=files, data={'op': 'cutout'})
    assert r.status_code == 400 and 'mask' in r.json()['error']


def test_cors_allows_only_listed_origins():
    ok = client.options('/palette', headers={'Origin': 'http://localhost:3000', 'Access-Control-Request-Method': 'POST'})
    bad = client.options('/palette', headers={'Origin': 'https://evil.example', 'Access-Control-Request-Method': 'POST'})
    assert ok.headers.get('access-control-allow-origin') == 'http://localhost:3000'
    assert 'access-control-allow-origin' not in bad.headers


def test_cutout_accepts_grey_mask_on_opaque_canvas(scene):
    rgb, mask = scene
    opaque = Image.fromarray(np.dstack([mask, mask, mask, np.full_like(mask, 255)]), 'RGBA')  # what canvas.toBlob gives
    r = client.post(
        '/cutout/refine',
        files={'file': ('a.png', png(Image.fromarray(rgb)), 'image/png'), 'mask': ('m.png', png(opaque), 'image/png')},
    )
    assert r.status_code == 200
    a = np.asarray(Image.open(io.BytesIO(r.content)).getchannel('A'))
    assert a[5, 5] == 0 and a[150, 200] == 255
