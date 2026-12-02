'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Dropzone from '@/components/Dropzone';
import { UploadConsent } from '@/components/studio/StudioFrame';
import { checkUpload, download, studioFile, studioJson, useUploadConsent } from '@/lib/studio';

interface Colour {
  hex: string;
  rgb: number[];
  lab: number[];
  cmyk: number[];
  share: number;
  name: string;
  nameDistance: number;
  contrastWhite: number;
  contrastBlack: number;
  text: 'white' | 'black';
}
interface Pair {
  a: string;
  b: string;
  ratio: number;
  level: string;
}
interface Result {
  colours: Colour[];
  pairs: Pair[];
  sampled: number;
  source: { width: number; height: number; convertedFrom: string | null };
}

const FORMATS = [
  { id: 'css', label: 'CSS variables' },
  { id: 'json', label: 'JSON' },
  { id: 'ase', label: 'Adobe .ase' },
  { id: 'gpl', label: 'GIMP / Inkscape .gpl' },
];

export default function PaletteStudio() {
  const [consent] = useUploadConsent('palette');
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [count, setCount] = useState(8);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('Palette');
  const [copied, setCopied] = useState<string | null>(null);
  const run = useRef(0);

  const choose = (files: FileList) => {
    const f = files[0];
    if (!f) return;
    const bad = checkUpload(f);
    if (bad) return setError(bad);
    setError(null);
    setFile(f);
    setName(f.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Palette');
    setUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(f);
    });
  };

  const read = useCallback(async () => {
    if (!file || !consent) return;
    const id = ++run.current;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file, file.name);
      form.append('count', String(count));
      const r = await studioJson<Result>('/palette', { method: 'POST', body: form });
      if (id === run.current) setResult(r);
    } catch (e) {
      if (id === run.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (id === run.current) setBusy(false);
    }
  }, [file, count, consent]);

  // Read again when the picture or the number of colours changes (debounced for the slider).
  useEffect(() => {
    const t = setTimeout(() => void read(), 250);
    return () => clearTimeout(t);
  }, [read]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied((c) => (c === text ? null : c)), 1400);
    } catch {
      /* clipboard blocked: the value is visible to copy by hand */
    }
  };

  const save = async (format: string) => {
    if (!result) return;
    try {
      const form = new FormData();
      form.append('hexes', result.colours.map((c) => c.hex).join(','));
      form.append('format', format);
      form.append('name', name);
      const f = await studioFile('/palette/swatches', { method: 'POST', body: form });
      download(f.blob, f.name);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="bench">
      <section className="bench-board" aria-label="Picture and palette">
        {!url ? (
          <div className="bench-empty">
            <Dropzone multiple={false} onFiles={choose} note={consent ? 'Sent to the studio server to read' : 'Allow uploads to read it'} />
          </div>
        ) : (
          <div className="pal-board" aria-busy={busy}>
            <figure className="pal-photo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt="" />
            </figure>
            {result && (
              <div className="pal-strip" role="img" aria-label={`Palette: ${result.colours.map((c) => c.hex).join(', ')}`}>
                {result.colours.map((c) => (
                  <span key={c.hex} style={{ flexGrow: c.share, background: c.hex }} title={`${c.hex}, ${(c.share * 100).toFixed(1)}%`} />
                ))}
              </div>
            )}
            {result && (
              <table className="pal-table">
                <thead>
                  <tr>
                    <th scope="col">Colour</th>
                    <th scope="col">Hex</th>
                    <th scope="col">RGB</th>
                    <th scope="col">CMYK, approx.</th>
                    <th scope="col">Share</th>
                    <th scope="col">On white / black</th>
                  </tr>
                </thead>
                <tbody>
                  {result.colours.map((c) => (
                    <tr key={c.hex}>
                      <td>
                        <span className="pal-swatch" style={{ background: c.hex, color: c.text }}>
                          Aa
                        </span>
                        <span className="small">
                          {c.nameDistance < 3 ? c.name : `near ${c.name}`}
                        </span>
                      </td>
                      <td>
                        <button type="button" className="copy mono" onClick={() => void copy(c.hex)}>
                          {copied === c.hex ? 'Copied' : c.hex}
                        </button>
                      </td>
                      <td className="mono small">{c.rgb.join(' ')}</td>
                      <td className="mono small">{c.cmyk.join(' ')}</td>
                      <td className="tnum">{(c.share * 100).toFixed(1)}%</td>
                      <td className="tnum small">
                        {c.contrastWhite.toFixed(2)} / {c.contrastBlack.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {result && result.pairs.length > 0 && (
              <div className="pairs">
                <h3>Pairs that pass WCAG contrast</h3>
                <ul>
                  {result.pairs.slice(0, 12).map((p) => (
                    <li key={`${p.a}${p.b}`} style={{ background: p.a, color: p.b }}>
                      <b>Text</b>
                      <span className="tnum">
                        {p.ratio.toFixed(2)} · {p.level}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {busy && !result && (
              <p className="small muted" role="status">
                Reading the colours…
              </p>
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
          <UploadConsent tool="palette" what="Your picture is sent so its colours can be measured exactly." />
          {url && (
            <button type="button" className="link-btn small" onClick={() => (setUrl(null), setFile(null), setResult(null))}>
              Use another picture
            </button>
          )}
        </section>
        <section>
          <h2>Colours</h2>
          <label className="slider">
            <span>At most</span>
            <input type="range" min={2} max={16} value={count} onChange={(e) => setCount(Number(e.target.value))} />
            <output className="tnum">{count}</output>
          </label>
          <p className="small muted">
            Colours closer than the eye can tell apart (CIEDE2000 under 4.5) are merged, so you may get fewer. Transparent pixels are
            ignored, so a cut-out gives the subject&rsquo;s palette.
          </p>
          {result && (
            <p className="small muted tnum">
              {result.colours.length} colours from {result.sampled.toLocaleString()} sampled pixels
              {result.source.convertedFrom && `; converted from ${result.source.convertedFrom} to sRGB`}.
            </p>
          )}
        </section>
        <section>
          <h2>Save swatches</h2>
          <label className="slider">
            <span>Name</span>
            <input className="field" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="stack">
            {FORMATS.map((f) => (
              <button key={f.id} type="button" className="btn btn-sm ghost" disabled={!result} onClick={() => void save(f.id)}>
                {f.label}
              </button>
            ))}
          </div>
        </section>
      </aside>
    </div>
  );
}
