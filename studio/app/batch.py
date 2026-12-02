"""Batch jobs: run one operation over many pictures and hand back a zip.

Jobs run one at a time on a single background thread, and each picture takes a slot from HEAVY, the
same pool interactive requests use, so the service never runs more than WORKERS heavy jobs at once
(about 600 MB each at the largest size). Uploaded pictures are written to a private temporary folder,
deleted as soon as the job finishes; the result zip is deleted JOB_TTL seconds after that (or when
the visitor deletes the job). Nothing about a job outlives the process.
"""

from __future__ import annotations

import io
import json
import logging
import queue
import secrets
import shutil
import threading
import time
import zipfile
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image

from . import config, export, images, matting, palette

log = logging.getLogger('studio.batch')

OPS = ('palette', 'export', 'cutout')
HEAVY = threading.BoundedSemaphore(config.WORKERS)


@dataclass
class Job:
    id: str
    op: str
    names: list[str]
    options: dict
    dir: Path
    has_masks: bool
    status: str = 'queued'
    done: int = 0
    errors: list[dict] = field(default_factory=list)
    created: float = field(default_factory=time.time)
    finished: float | None = None

    @property
    def zip_path(self) -> Path:
        return self.dir / 'result.zip'

    def public(self, position: int | None = None) -> dict:
        return {
            'id': self.id,
            'op': self.op,
            'status': self.status,
            'total': len(self.names),
            'done': self.done,
            'errors': self.errors,
            'queuePosition': position,
            'expiresIn': max(0, round(self.finished + config.JOB_TTL - time.time())) if self.finished else None,
        }


class Jobs:
    def __init__(self) -> None:
        self._jobs: dict[str, Job] = {}
        self._queue: queue.Queue[str] = queue.Queue()
        self._lock = threading.Lock()
        self._root = Path(config.TMP_DIR)
        shutil.rmtree(self._root, ignore_errors=True)
        self._root.mkdir(parents=True, exist_ok=True)
        threading.Thread(target=self._worker, name='batch-worker', daemon=True).start()
        threading.Thread(target=self._sweeper, name='batch-sweeper', daemon=True).start()

    # ---- public

    def submit(self, op: str, files: list[tuple[str, bytes]], masks: list[bytes], options: dict) -> Job:
        if op not in OPS:
            raise ValueError(f'Unknown operation "{op}".')
        if not files:
            raise ValueError('Add at least one picture.')
        if len(files) > config.BATCH_MAX_FILES:
            raise ValueError(f'A batch takes at most {config.BATCH_MAX_FILES} pictures.')
        if op == 'cutout' and len(masks) != len(files):
            raise ValueError('Each picture needs its mask: run the cut-out in your browser first.')
        total = sum(len(b) for _, b in files) + sum(len(m) for m in masks)
        if total > config.BATCH_MAX_MB * 1024 * 1024:
            raise ValueError(f'A batch can be at most {config.BATCH_MAX_MB} MB in total.')
        job_id = secrets.token_urlsafe(12)
        d = self._root / job_id
        d.mkdir()
        names = []
        for i, (name, data) in enumerate(files):
            (d / f'in-{i}').write_bytes(data)
            names.append(name)
        for i, m in enumerate(masks):
            (d / f'mask-{i}').write_bytes(m)
        job = Job(job_id, op, names, options, d, bool(masks))
        with self._lock:
            self._jobs[job_id] = job
        self._queue.put(job_id)
        return job

    def get(self, job_id: str) -> Job | None:
        with self._lock:
            return self._jobs.get(job_id)

    def position(self, job_id: str) -> int | None:
        with self._lock:
            queued = [j.id for j in self._jobs.values() if j.status == 'queued']
        return queued.index(job_id) + 1 if job_id in queued else None

    def delete(self, job_id: str) -> bool:
        with self._lock:
            job = self._jobs.pop(job_id, None)
        if job:
            shutil.rmtree(job.dir, ignore_errors=True)
        return job is not None

    # ---- work

    def _worker(self) -> None:
        while True:
            job_id = self._queue.get()
            job = self.get(job_id)
            if not job:
                continue
            job.status = 'running'
            t = time.perf_counter()
            try:
                self._run(job)
                job.status = 'done' if job.done else 'failed'
            except Exception:  # a bug, not a bad picture: keep the service alive
                log.exception('batch job failed')
                job.status = 'failed'
            finally:
                for p in job.dir.glob('in-*'):
                    p.unlink(missing_ok=True)
                for p in job.dir.glob('mask-*'):
                    p.unlink(missing_ok=True)
                job.finished = time.time()
                log.info('batch %s: %d/%d in %.1fs', job.op, job.done, len(job.names), time.perf_counter() - t)

    def _run(self, job: Job) -> None:
        used: set[str] = set()
        summary = []
        with zipfile.ZipFile(job.zip_path, 'w', zipfile.ZIP_STORED) as zf:
            for i, name in enumerate(job.names):
                if self.get(job.id) is None:  # deleted while running
                    return
                stem = export.safe_stem(name)
                base, n = stem, 2
                while stem in used:
                    stem, n = f'{base}-{n}', n + 1
                used.add(stem)
                try:
                    with HEAVY:
                        self._item(job, i, name, stem, zf, summary)
                    job.done += 1
                except (images.ImageError, ValueError) as e:
                    job.errors.append({'file': name, 'error': str(e)})
            zf.writestr('summary.json', json.dumps({'op': job.op, 'results': summary, 'errors': job.errors}, indent=2))

    def _item(self, job: Job, i: int, name: str, stem: str, zf: zipfile.ZipFile, summary: list) -> None:
        dec = images.decode((job.dir / f'in-{i}').read_bytes())
        if job.op == 'palette':
            result = palette.extract(dec.image, int(job.options.get('count', 8)))
            zf.writestr(f'{stem}.palette.json', json.dumps(result, indent=2))
            zf.writestr(f'{stem}.palette.css', palette.swatches(stem, [c['hex'] for c in result['colours']], 'css'))
            summary.append({'file': name, 'colours': [c['hex'] for c in result['colours']]})
        elif job.op == 'export':
            entries = export.build(dec.image, stem, job.options, zf, prefix=f'{stem}/')
            summary.append({'file': name, 'outputs': len(entries)})
        else:
            fmt = job.options.get('format', 'png')
            data = cutout_bytes(dec.image, (job.dir / f'mask-{i}').read_bytes(), job.options)
            zf.writestr(f'{stem}-cutout.{fmt}', data)
            summary.append({'file': name})

    def _sweeper(self) -> None:
        while True:
            time.sleep(60)
            now = time.time()
            with self._lock:
                expired = [j.id for j in self._jobs.values() if j.finished and now - j.finished > config.JOB_TTL]
            for job_id in expired:
                self.delete(job_id)


def cutout_bytes(img: Image.Image, mask_bytes: bytes, options: dict) -> bytes:
    """Refine a browser-made mask against its photo and encode the result (shared with the API)."""
    fmt = options.get('format', 'png')
    if fmt not in ('png', 'webp', 'jpg', 'avif'):
        raise ValueError('Cut-outs are png, webp, avif or jpg.')
    bg = options.get('background') or 'transparent'
    background = None if bg == 'transparent' else export._hex(bg)
    if fmt == 'jpg' and background is None:
        background = (255, 255, 255)
    try:
        mask_img = Image.open(io.BytesIO(mask_bytes))
        mask_img.load()
    except Exception:
        raise ValueError('The mask is not a readable PNG.')
    # The mask is either in the alpha channel (a cut-out PNG) or in the grey values (a mask image
    # drawn on an opaque canvas); an alpha channel that is the same everywhere carries nothing.
    alpha_band = mask_img.getchannel('A') if mask_img.mode in ('RGBA', 'LA') else None
    if alpha_band is not None and alpha_band.getextrema()[0] != alpha_band.getextrema()[1]:
        mask = np.asarray(alpha_band)
    else:
        mask = np.asarray(mask_img.convert('L'))
    if mask.shape[0] < 16 or mask.shape[1] < 16:
        raise ValueError('The mask is too small.')
    src_ratio, mask_ratio = img.width / img.height, mask.shape[1] / mask.shape[0]
    if abs(src_ratio - mask_ratio) > 0.03 * src_ratio:
        raise ValueError('The mask does not match the picture (different shape).')

    rgb_img = img.convert('RGB')
    ww, wh = matting.work_size(rgb_img.width, rgb_img.height)
    if (ww, wh) != rgb_img.size:
        rgb_img = rgb_img.resize((ww, wh), Image.Resampling.LANCZOS)
    fg, alpha = matting.refine(
        np.asarray(rgb_img),
        mask,
        edges=bool(options.get('edges', True)),
        decontaminate=bool(options.get('decontaminate', True)),
    )
    out = matting.composite(fg, alpha, background)
    pic = Image.fromarray(out, 'RGBA' if background is None else 'RGB')
    return images.encode(pic, fmt)
