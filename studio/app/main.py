"""VisQuery Studio: precise picture processing with no machine-learning models on the server.

Every endpoint is deterministic: the same upload and settings give the same bytes back. Uploads
are processed in memory and dropped when the response is sent; batch jobs keep their files in a
temporary folder only until JOB_TTL after they finish.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from collections import deque
from typing import Annotated

import anyio
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, Response

from . import batch, config, export, images, palette

logging.basicConfig(level=logging.INFO, format='%(asctime)s %(name)s %(levelname)s %(message)s')
log = logging.getLogger('studio')

app = FastAPI(title='VisQuery Studio', docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.ALLOWED_ORIGINS,
    allow_methods=['GET', 'POST', 'DELETE'],
    allow_headers=['Content-Type'],
    expose_headers=['Content-Disposition', 'X-Studio-Note'],
    max_age=600,
)

_limiter = anyio.CapacityLimiter(config.WORKERS)
_jobs: batch.Jobs | None = None


def jobs() -> batch.Jobs:
    global _jobs
    if _jobs is None:
        _jobs = batch.Jobs()
    return _jobs


# ---- rate limit and body size ----------------------------------------------------------------

_hits: dict[str, deque[float]] = {}
_hits_lock = threading.Lock()
WINDOW = 600


def _client(request: Request) -> str:
    if config.TRUST_PROXY:
        fwd = request.headers.get('x-forwarded-for', '')
        if fwd:
            return fwd.split(',')[-1].strip()
        real = request.headers.get('x-real-ip')
        if real:
            return real.strip()
    return request.client.host if request.client else 'unknown'


def _allow(key: str) -> bool:
    now = time.monotonic()
    with _hits_lock:
        q = _hits.setdefault(key, deque())
        while q and now - q[0] > WINDOW:
            q.popleft()
        if len(q) >= config.RATE_LIMIT:
            return False
        q.append(now)
        if len(_hits) > 10_000:  # forget idle addresses
            for k in [k for k, v in _hits.items() if not v or now - v[-1] > WINDOW]:
                _hits.pop(k, None)
        return True


@app.middleware('http')
async def guard(request: Request, call_next):
    if request.method == 'POST':
        limit = (config.BATCH_MAX_MB if request.url.path == '/batch' else config.MAX_UPLOAD_MB * 2 + 1) * 1024 * 1024
        length = request.headers.get('content-length')
        if length is None or not length.isdigit():
            return JSONResponse({'error': 'Send the upload with a Content-Length.'}, 411)
        if int(length) > limit:
            return JSONResponse({'error': f'That upload is larger than {limit // (1024 * 1024)} MB.'}, 413)
        if not _allow(_client(request)):
            return JSONResponse({'error': 'Too many requests from your address. Try again in a few minutes.'}, 429)
    return await call_next(request)


@app.middleware('http')
async def noindex(request: Request, call_next):
    """A service, not pages: keep search engines out (Search Console covers every subdomain)."""
    response = await call_next(request)
    response.headers['X-Robots-Tag'] = 'noindex, nofollow'
    return response


@app.exception_handler(images.ImageError)
async def image_error(_: Request, e: images.ImageError):
    return JSONResponse({'error': str(e)}, e.status)


@app.exception_handler(ValueError)
async def value_error(_: Request, e: ValueError):
    return JSONResponse({'error': str(e)}, 400)


@app.exception_handler(HTTPException)
async def http_error(_: Request, e: HTTPException):
    return JSONResponse({'error': e.detail}, e.status_code)


async def _read(f: UploadFile, max_mb: int = config.MAX_UPLOAD_MB) -> bytes:
    data = await f.read(max_mb * 1024 * 1024 + 1)
    if len(data) > max_mb * 1024 * 1024:
        raise images.ImageError(f'"{f.filename}" is larger than {max_mb} MB.', 413)
    return data


async def _work(fn, *args):
    """Run CPU-bound work off the event loop, at most WORKERS at a time (shared with batch jobs)."""

    def held():
        with batch.HEAVY:
            return fn(*args)

    return await anyio.to_thread.run_sync(held, limiter=_limiter)


def _options(raw: str | None) -> dict:
    if not raw:
        return {}
    try:
        val = json.loads(raw)
    except json.JSONDecodeError:
        raise ValueError('Options must be JSON.')
    if not isinstance(val, dict):
        raise ValueError('Options must be a JSON object.')
    return val


def _attachment(name: str) -> dict:
    return {'Content-Disposition': f'attachment; filename="{name}"'}


# ---- endpoints -------------------------------------------------------------------------------


@app.get('/health')
def health():
    return {'ok': True, 'workers': config.WORKERS, 'maxUploadMb': config.MAX_UPLOAD_MB, 'batchMaxFiles': config.BATCH_MAX_FILES}


@app.get('/robots.txt')
def robots():
    return PlainTextResponse('User-agent: *\nDisallow: /\n')


@app.post('/cutout/refine')
async def cutout_refine(
    file: Annotated[UploadFile, File()],
    mask: Annotated[UploadFile, File()],
    options: Annotated[str | None, Form()] = None,
):
    """Snap a browser-made mask to the photo's edges, clean colour spill, return the cut-out."""
    opts = _options(options)
    data, mask_data = await _read(file), await _read(mask)

    def run():
        dec = images.decode(data)
        return batch.cutout_bytes(dec.image, mask_data, opts), dec

    out, dec = await _work(run)
    fmt = opts.get('format', 'png')
    headers = _attachment(f'{export.safe_stem(file.filename or "picture")}-cutout.{fmt}')
    if dec.converted_from:
        headers['X-Studio-Note'] = f'Converted from {dec.converted_from} to sRGB'[:200]
    return Response(out, media_type=images.content_type(fmt), headers=headers)


@app.post('/palette')
async def palette_extract(file: Annotated[UploadFile, File()], count: Annotated[int, Form()] = 8):
    data = await _read(file)

    def run():
        dec = images.decode(data)
        result = palette.extract(dec.image, count)
        result['source'] = {'width': dec.width, 'height': dec.height, 'convertedFrom': dec.converted_from}
        return result

    return await _work(run)


@app.post('/palette/swatches')
async def palette_swatches(
    hexes: Annotated[str, Form()],
    format: Annotated[str, Form()] = 'css',
    name: Annotated[str, Form()] = 'Palette',
):
    if format not in palette.SWATCH_FORMATS:
        raise ValueError(f'Format must be one of {", ".join(palette.SWATCH_FORMATS)}.')
    name = name.strip()[:60] or 'Palette'
    body = palette.swatches(name, [h for h in hexes.replace(' ', ',').split(',') if h], format)
    media, ext = palette.SWATCH_FORMATS[format]
    return Response(body, media_type=media, headers=_attachment(f'{palette._slug(name)}.{ext}'))


@app.post('/export')
async def export_deliverables(file: Annotated[UploadFile, File()], spec: Annotated[str | None, Form()] = None):
    """Crops x formats from one picture, as a zip with a manifest."""
    opts = _options(spec)
    data = await _read(file)
    name = file.filename or 'picture'

    def run():
        dec = images.decode(data)
        return export.export_zip(dec.image, name, opts)

    body, _ = await _work(run)
    return Response(body, media_type='application/zip', headers=_attachment(f'{export.safe_stem(name)}-export.zip'))


@app.post('/batch')
async def batch_submit(
    op: Annotated[str, Form()],
    files: Annotated[list[UploadFile], File()],
    masks: Annotated[list[UploadFile] | None, File()] = None,
    options: Annotated[str | None, Form()] = None,
):
    opts = _options(options)
    if len(files) > config.BATCH_MAX_FILES:
        raise ValueError(f'A batch takes at most {config.BATCH_MAX_FILES} pictures.')
    pairs = [(f.filename or f'picture-{i + 1}', await _read(f)) for i, f in enumerate(files)]
    mask_bytes = [await _read(m) for m in (masks or [])]
    job = jobs().submit(op, pairs, mask_bytes, opts)
    return JSONResponse(job.public(jobs().position(job.id)), 202)


def _job(job_id: str) -> batch.Job:
    job = jobs().get(job_id)
    if not job:
        raise HTTPException(404, 'That batch has finished and its files were deleted, or never existed.')
    return job


@app.get('/batch/{job_id}')
def batch_status(job_id: str):
    job = _job(job_id)
    return job.public(jobs().position(job_id))


@app.get('/batch/{job_id}/download')
def batch_download(job_id: str):
    job = _job(job_id)
    if job.status not in ('done', 'failed') or not job.zip_path.exists():
        raise HTTPException(409, 'The batch is still running.')
    return FileResponse(job.zip_path, media_type='application/zip', filename=f'visquery-{job.op}-batch.zip')


@app.delete('/batch/{job_id}')
def batch_delete(job_id: str):
    if not jobs().delete(job_id):
        raise HTTPException(404, 'No such batch.')
    return {'deleted': True}
