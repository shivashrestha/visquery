'use client';

import { useState } from 'react';
import Dropzone from '@/components/Dropzone';
import { UploadConsent } from '@/components/studio/StudioFrame';
import { CROP_PRESETS, checkUpload, cropBox, download, formatBytes, ratioOf, studioFile, useUploadConsent } from '@/lib/studio';

const FORMATS = [
  { id: 'jpg', label: 'JPEG', note: 'quality 86' },
  { id: 'webp', label: 'WebP', note: 'quality 82' },
  { id: 'avif', label: 'AVIF', note: 'quality 60, smallest' },
  { id: 'png', label: 'PNG', note: 'lossless, largest' },
];

interface Entry {
  file: string;
  crop: string;
  width: number;
  height: number;
  format: string;
  bytes: number;
  upscaleAvoided: boolean;
}

export default function ExportStudio() {
  const [consent] = useUploadConsent('export');
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [focus, setFocus] = useState<[number, number]>([0.5, 0.5]);
  const [crops, setCrops] = useState<Record<string, number>>({ '1:1': 1080, '4:5': 1080, '16:9': 1920, '9:16': 1080 });
  const [hot, setHot] = useState<string | null>(null);
  const [formats, setFormats] = useState<string[]>(['jpg', 'webp']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ entries: Entry[]; bytes: number } | null>(null);

  const choose = (files: FileList) => {
    const f = files[0];
    if (!f) return;
    const bad = checkUpload(f);
    if (bad) return setError(bad);
    setError(null);
    setDone(null);
    setSize(null);
    setFocus([0.5, 0.5]);
    setFile(f);
    setUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(f);
    });
  };

  const toggleCrop = (id: string, width: number) =>
    setCrops((c) => {
      const next = { ...c };
      if (id in next) delete next[id];
      else next[id] = width;
      return next;
    });

  const chosen = CROP_PRESETS.filter((p) => p.id in crops);
  const outputs = chosen.length * formats.length;

  const run = async () => {
    if (!file || !outputs) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const form = new FormData();
      form.append('file', file, file.name);
      form.append(
        'spec',
        JSON.stringify({ focus, formats, crops: chosen.map((p) => ({ id: p.id, width: crops[p.id] })) }),
      );
      const res = await studioFile('/export', { method: 'POST', body: form }, 180_000);
      download(res.blob, res.name);
      // The manifest inside the zip is the record; show a summary from it.
      const { entries } = await readManifest(res.blob);
      setDone({ entries, bytes: res.blob.size });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bench">
      <section className="bench-board" aria-label="Picture and crops">
        {!url ? (
          <div className="bench-empty">
            <Dropzone multiple={false} onFiles={choose} note={consent ? 'Sent to the studio server when you export' : 'Allow uploads to export it'} />
          </div>
        ) : (
          <>
            <div
              className="crop-stage"
              style={size ? { aspectRatio: `${size.w} / ${size.h}`, maxWidth: `calc(70vh * ${size.w / size.h})` } : undefined}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={url}
                alt=""
                onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setFocus([(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]);
                }}
              />
              {size && (
                <svg viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="none" aria-hidden="true">
                  {chosen.map((p) => {
                    const [x, y, w, h] = cropBox(size.w, size.h, ratioOf(p.id, size.w, size.h), focus);
                    return (
                      <g key={p.id} className="crop-box" data-hot={hot === p.id || undefined}>
                        <rect x={x} y={y} width={w} height={h} vectorEffect="non-scaling-stroke" />
                        <text x={x + w * 0.012 + 6} y={y + Math.max(size.h * 0.03, 14)} fontSize={Math.max(size.h * 0.026, 12)}>
                          {p.id}
                        </text>
                      </g>
                    );
                  })}
                  <g className="focus-mark" transform={`translate(${focus[0] * size.w} ${focus[1] * size.h})`}>
                    <circle r={Math.max(size.w, size.h) * 0.012} vectorEffect="non-scaling-stroke" />
                    <path
                      d={`M ${-Math.max(size.w, size.h) * 0.03} 0 H ${Math.max(size.w, size.h) * 0.03} M 0 ${-Math.max(size.w, size.h) * 0.03} V ${Math.max(size.w, size.h) * 0.03}`}
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                </svg>
              )}
            </div>
            <div className="stage-bar">
              <span className="small">Click the picture to set the focus point; every crop centres on it.</span>
              {size && <span className="small muted tnum">{size.w} × {size.h}</span>}
              <button type="button" className="link-btn small" onClick={() => (setUrl(null), setFile(null), setDone(null))}>
                Use another picture
              </button>
            </div>
          </>
        )}
        {done && (
          <div className="export-done" role="status">
            <p>
              <b>Downloaded {done.entries.length} files</b> in one zip ({formatBytes(done.bytes)}), with manifest.json listing each crop box.
            </p>
            <ul>
              {done.entries.map((e) => (
                <li key={e.file} className="small tnum">
                  <span className="mono">{e.file}</span>
                  <span>{formatBytes(e.bytes)}</span>
                  <span className="muted">{e.upscaleAvoided ? 'own size, not enlarged' : ''}</span>
                </li>
              ))}
            </ul>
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
          <UploadConsent tool="export" what="Your picture is sent so each crop can be resampled from the original pixels." />
        </section>
        <section>
          <h2>Crops</h2>
          <ul className="crop-list">
            {CROP_PRESETS.map((p) => (
              <li key={p.id} onMouseEnter={() => setHot(p.id)} onMouseLeave={() => setHot(null)}>
                <label className="remember">
                  <input type="checkbox" checked={p.id in crops} onChange={() => toggleCrop(p.id, p.width)} />
                  <span>
                    <b>{p.name}</b> <span className="muted">{p.id === 'original' ? '' : p.id}</span>
                    <br />
                    <span className="small muted">{p.use}</span>
                  </span>
                </label>
                {p.id in crops && (
                  <label className="width-field">
                    <input
                      className="field tnum"
                      type="number"
                      min={16}
                      max={8000}
                      value={crops[p.id]}
                      onChange={(e) => setCrops((c) => ({ ...c, [p.id]: Math.max(16, Math.min(8000, Number(e.target.value) || 16)) }))}
                      aria-label={`${p.name} width in pixels`}
                    />
                    <span className="small muted">px wide</span>
                  </label>
                )}
              </li>
            ))}
          </ul>
          <p className="small muted">Never enlarged: a crop smaller than its width is kept at its own size.</p>
        </section>
        <section>
          <h2>Formats</h2>
          {FORMATS.map((f) => (
            <label key={f.id} className="remember">
              <input
                type="checkbox"
                checked={formats.includes(f.id)}
                onChange={() => setFormats((fs) => (fs.includes(f.id) ? fs.filter((x) => x !== f.id) : [...fs, f.id]))}
              />
              {f.label} <span className="small muted">{f.note}</span>
            </label>
          ))}
          <p className="small muted">sRGB with its profile embedded; camera data, GPS and other metadata removed.</p>
        </section>
        <section>
          <button type="button" className="btn" disabled={!file || !consent || !outputs || busy} onClick={() => void run()}>
            {busy ? 'Exporting…' : `Export ${outputs} file${outputs === 1 ? '' : 's'} as a zip`}
          </button>
        </section>
      </aside>
    </div>
  );
}

/** Read manifest.json from a stored (uncompressed) zip, which is what the studio server writes. */
async function readManifest(zip: Blob): Promise<{ entries: Entry[] }> {
  const buf = new Uint8Array(await zip.arrayBuffer());
  const view = new DataView(buf.buffer);
  let i = 0;
  while (i + 30 < buf.length && view.getUint32(i, true) === 0x04034b50) {
    const size = view.getUint32(i + 18, true);
    const nameLen = view.getUint16(i + 26, true);
    const extra = view.getUint16(i + 28, true);
    const name = new TextDecoder().decode(buf.subarray(i + 30, i + 30 + nameLen));
    const start = i + 30 + nameLen + extra;
    if (name === 'manifest.json') return { entries: JSON.parse(new TextDecoder().decode(buf.subarray(start, start + size))).files };
    i = start + size;
  }
  return { entries: [] };
}
