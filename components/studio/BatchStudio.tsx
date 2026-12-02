'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDevice } from '@/components/DeviceCard';
import { UploadConsent } from '@/components/studio/StudioFrame';
import { BATCH_MAX_FILES, STUDIO_URL, checkUpload, formatBytes, studioJson, useUploadConsent } from '@/lib/studio';
import { useModelWorker } from '@/lib/useModelWorker';
import { SUBJECT_MODEL, subjectPlan, type SubjectRequest, type SubjectResponse } from './cutout/protocol';

type Op = 'palette' | 'export' | 'cutout';
type MaskMsg = Extract<SubjectResponse, { type: 'mask' }>;

interface Job {
  id: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  total: number;
  done: number;
  errors: { file: string; error: string }[];
  queuePosition: number | null;
  expiresIn: number | null;
}

const OPS: { id: Op; title: string; does: string }[] = [
  { id: 'palette', title: 'Palettes', does: 'A palette (JSON and CSS) for every picture.' },
  { id: 'export', title: 'Deliverables', does: 'Square, portrait, wide and story crops of every picture, as JPEG and WebP, centred.' },
  { id: 'cutout', title: 'Cut-outs', does: 'Your browser finds each subject, the server refines the edges. Transparent PNGs.' },
];

/** A grey mask PNG, the photo's shape, from the model's square mask. */
async function maskPng(bitmap: ImageBitmap, m: MaskMsg): Promise<Blob> {
  const s = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(16, Math.round(bitmap.width * s));
  const h = Math.max(16, Math.round(bitmap.height * s));
  const small = new OffscreenCanvas(m.side, m.side);
  const sctx = small.getContext('2d')!;
  const img = sctx.createImageData(m.side, m.side);
  for (let i = 0; i < m.mask.length; i++) {
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = m.mask[i];
    img.data[i * 4 + 3] = 255;
  }
  sctx.putImageData(img, 0, 0);
  const out = new OffscreenCanvas(w, h);
  const octx = out.getContext('2d')!;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(small, 0, 0, w, h);
  return out.convertToBlob({ type: 'image/png' });
}

export default function BatchStudio() {
  const [consent] = useUploadConsent('batch');
  const device = useDevice();
  const plan = useMemo(() => (device ? subjectPlan(device.webgpu, device.shaderF16) : null), [device]);
  const factory = useCallback(() => new Worker(new URL('./cutout/subject.worker.ts', import.meta.url), { type: 'module' }), []);
  const worker = useModelWorker<SubjectRequest, SubjectResponse>(factory);

  const [op, setOp] = useState<Op>('palette');
  const [files, setFiles] = useState<File[]>([]);
  const [job, setJob] = useState<Job | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const add = (list: FileList | null) => {
    if (!list) return;
    const next = [...files];
    const problems: string[] = [];
    for (const f of Array.from(list)) {
      const bad = checkUpload(f);
      if (bad) problems.push(bad);
      else if (next.length < BATCH_MAX_FILES && !next.some((x) => x.name === f.name && x.size === f.size)) next.push(f);
    }
    if (next.length >= BATCH_MAX_FILES && list.length + files.length > BATCH_MAX_FILES) problems.push(`A batch takes at most ${BATCH_MAX_FILES} pictures.`);
    setFiles(next);
    setError(problems.length ? problems.join(' ') : null);
  };

  const total = files.reduce((n, f) => n + f.size, 0);
  const needsModel = op === 'cutout' && worker.status !== 'ready';

  const start = async () => {
    setError(null);
    setJob(null);
    try {
      const form = new FormData();
      form.append('op', op);
      files.forEach((f) => form.append('files', f, f.name));
      if (op === 'cutout') {
        for (let i = 0; i < files.length; i++) {
          setStage(`Finding the subject in your browser: ${i + 1} of ${files.length}`);
          const bitmap = await createImageBitmap(files[i], { imageOrientation: 'from-image' });
          const small = await createImageBitmap(bitmap, { resizeWidth: SUBJECT_MODEL.side * 2, resizeHeight: SUBJECT_MODEL.side * 2, resizeQuality: 'high' });
          const m = await worker.request<MaskMsg>({ type: 'segment', bitmap: small });
          form.append('masks', await maskPng(bitmap, m), `mask-${i}.png`);
          bitmap.close();
        }
        form.append('options', JSON.stringify({ format: 'png', background: 'transparent', edges: true, decontaminate: true }));
      } else if (op === 'palette') {
        form.append('options', JSON.stringify({ count: 8 }));
      } else {
        form.append('options', JSON.stringify({ formats: ['jpg', 'webp'] }));
      }
      setStage('Uploading…');
      const j = await studioJson<Job>('/batch', { method: 'POST', body: form }, 300_000);
      setJob(j);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStage(null);
    }
  };

  // Follow the job until it finishes.
  useEffect(() => {
    if (!job || job.status === 'done' || job.status === 'failed') return;
    const t = setTimeout(async () => {
      try {
        setJob(await studioJson<Job>(`/batch/${job.id}`));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    }, 1000);
    return () => clearTimeout(t);
  }, [job]);

  const forget = async () => {
    if (!job) return;
    try {
      await fetch(`${STUDIO_URL}/batch/${job.id}`, { method: 'DELETE' });
    } finally {
      setJob(null);
    }
  };

  const running = !!stage || (job !== null && (job.status === 'queued' || job.status === 'running'));
  const pct = job ? Math.round((job.done / Math.max(1, job.total)) * 100) : 0;

  return (
    <div className="bench">
      <section className="bench-board" aria-label="Pictures">
        <div
          className="batch-drop"
          role="button"
          tabIndex={0}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            add(e.dataTransfer.files);
          }}
        >
          <b>Drop up to {BATCH_MAX_FILES} pictures, or click to choose.</b>
          <span className="small muted">JPEG, PNG, WebP, AVIF or TIFF, up to 30 MB each.</span>
          <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => add(e.target.files)} />
        </div>
        {files.length > 0 && (
          <>
            <ul className="batch-files">
              {files.map((f) => (
                <li key={`${f.name}${f.size}`}>
                  <span className="mono small">{f.name}</span>
                  <span className="small muted tnum">{formatBytes(f.size)}</span>
                  <button
                    type="button"
                    className="link-btn small"
                    disabled={running}
                    onClick={() => setFiles((fs) => fs.filter((x) => x !== f))}
                    aria-label={`Remove ${f.name}`}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
            <p className="small muted tnum">
              {files.length} picture{files.length === 1 ? '' : 's'}, {formatBytes(total)}
            </p>
          </>
        )}
        {(stage || job) && (
          <div className="batch-job" role="status">
            {stage && <p className="small">{stage}</p>}
            {job && (
              <>
                <p>
                  <b>
                    {job.status === 'queued'
                      ? `Waiting in line${job.queuePosition ? ` (${job.queuePosition})` : ''}`
                      : job.status === 'running'
                        ? `Working: ${job.done} of ${job.total}`
                        : job.status === 'done'
                          ? `Done: ${job.done} of ${job.total}`
                          : 'The batch failed'}
                  </b>
                </p>
                <div className="progress" aria-hidden="true">
                  <i style={{ width: `${pct}%` }} />
                </div>
                {job.errors.length > 0 && (
                  <ul className="small bad">
                    {job.errors.map((e) => (
                      <li key={e.file}>
                        {e.file}: {e.error}
                      </li>
                    ))}
                  </ul>
                )}
                {job.status === 'done' && (
                  <div className="row">
                    <a className="btn" href={`${STUDIO_URL}/batch/${job.id}/download`} download>
                      Download the zip
                    </a>
                    <button type="button" className="link-btn small" onClick={() => void forget()}>
                      Delete it from the server now
                    </button>
                    {job.expiresIn !== null && <span className="small muted">Deleted automatically in {Math.ceil(job.expiresIn / 60)} min.</span>}
                  </div>
                )}
              </>
            )}
          </div>
        )}
        {error && (
          <p className="bench-error" role="alert">
            {error}
          </p>
        )}
      </section>

      <aside className="inspector" aria-label="Settings">
        <section>
          <h2>Upload</h2>
          <UploadConsent tool="batch" what="Your pictures are queued on the server; the result zip is deleted 30 minutes after it is ready." />
        </section>
        <section>
          <h2>Do this to every picture</h2>
          <div className="stack">
            {OPS.map((o) => (
              <button key={o.id} type="button" className="variant" aria-pressed={op === o.id} onClick={() => setOp(o.id)} disabled={running}>
                <b>{o.title}</b>
                <span className="small muted">{o.does}</span>
              </button>
            ))}
          </div>
          {op === 'cutout' && worker.status !== 'ready' && plan && (
            <div className="stack">
              <p className="small muted">Cut-outs need {SUBJECT_MODEL.name} in your browser ({plan.sizeMB} MB, downloaded once).</p>
              {worker.status === 'loading' ? (
                <div className="progress" aria-label="Downloading the model">
                  <i style={{ width: `${worker.progress.total ? (worker.progress.loaded / worker.progress.total) * 100 : 0}%` }} />
                </div>
              ) : (
                <button type="button" className="btn btn-sm ghost" onClick={() => worker.load({ type: 'load', plan })}>
                  Load the model
                </button>
              )}
              {worker.status === 'error' && <p className="small bad">{worker.error}</p>}
            </div>
          )}
        </section>
        <section>
          <button type="button" className="btn" disabled={!consent || !files.length || running || needsModel} onClick={() => void start()}>
            {running ? 'Working…' : `Run on ${files.length || 'the'} picture${files.length === 1 ? '' : 's'}`}
          </button>
        </section>
      </aside>
    </div>
  );
}
