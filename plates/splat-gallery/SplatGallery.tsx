'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Layer } from '@/components/PlateLayout';
import Timeline, { type TimelineStep } from '@/components/Timeline';
import type { FrameStats, SplatInfo, SplatViewerHandle } from './SplatViewer';

const SplatViewer = dynamic(() => import('./SplatViewer'), { ssr: false });

interface Capture {
  key: string;
  name: string;
  url?: string;
  /** Download size in bytes (known up front for the demo captures). */
  bytes: number;
}

/** Demo captures published by the Spark project (sparkjs.dev); CORS-open, loaded on demand. */
const DEMOS: Capture[] = [
  { key: 'robot-head', name: 'Robot head', url: 'https://sparkjs.dev/assets/splats/robot-head.spz', bytes: 1153152 },
  { key: 'penguin', name: 'Penguin', url: 'https://sparkjs.dev/assets/splats/penguin.spz', bytes: 2520338 },
  { key: 'butterfly', name: 'Butterfly', url: 'https://sparkjs.dev/assets/splats/butterfly.spz', bytes: 4025604 },
  { key: 'valley', name: 'Valley', url: 'https://sparkjs.dev/assets/splats/valley.spz', bytes: 6752303 },
];

/** Floats per splat in the original 3DGS .ply: position 3, normal 3, colour DC 3, SH rest 45, opacity 1, scale 3, rotation 4. */
const PLY_FLOATS = 62;
const MB = (b: number) => `${(b / 1048576).toFixed(1)} MB`;

export default function SplatGallery() {
  const viewer = useRef<SplatViewerHandle | null>(null);
  const [ready, setReady] = useState(false);
  const [captures, setCaptures] = useState<Capture[]>(DEMOS);
  const [currentKey, setCurrentKey] = useState<string | null>(null);
  const [info, setInfo] = useState<SplatInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'splats' | 'centers'>('splats');
  const [maxSh, setMaxSh] = useState(3);
  const [autoRotate, setAutoRotate] = useState(true);
  const files = useRef(new Map<string, ArrayBuffer>());
  const [bench, setBench] = useState<{ capture: Capture; info: SplatInfo; stats: FrameStats }[]>([]);
  const [benching, setBenching] = useState(false);

  const onHandle = useCallback((h: SplatViewerHandle | null) => {
    viewer.current = h;
    setReady(!!h);
  }, []);

  const open = useCallback(async (c: Capture) => {
    if (!viewer.current) return;
    setCurrentKey(c.key);
    setError(null);
    setBusy(`Loading ${c.name} (${MB(c.bytes)})…`);
    try {
      const source = c.url ? { url: c.url } : { bytes: files.current.get(c.key)!, name: c.name };
      setInfo(await viewer.current.load(source, c.bytes));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setInfo(null);
    } finally {
      setBusy(null);
    }
  }, []);

  // Open the smallest demo once the viewer exists.
  const opened = useRef(false);
  useEffect(() => {
    if (ready && !opened.current) {
      opened.current = true;
      open(DEMOS[0]);
    }
  }, [ready, open]);

  const addFile = async (list: FileList) => {
    const f = list[0];
    if (!f) return;
    if (!/\.(spz|ply|splat|ksplat|sog)$/i.test(f.name)) {
      setError('Use a .spz, .ply, .splat, .ksplat or .sog file.');
      return;
    }
    const key = `file-${Date.now()}`;
    files.current.set(key, await f.arrayBuffer());
    const c: Capture = { key, name: f.name, bytes: f.size };
    setCaptures((cs) => [...cs, c]);
    open(c);
  };

  const runBench = async () => {
    if (!viewer.current) return;
    setBenching(true);
    setBench([]);
    const prev = autoRotate;
    setAutoRotate(true);
    try {
      for (const c of DEMOS) {
        setBusy(`Measuring ${c.name}…`);
        setCurrentKey(c.key);
        const source = { url: c.url! };
        const i = await viewer.current.load(source, c.bytes);
        setInfo(i);
        await new Promise((r) => setTimeout(r, 600));
        const stats = await viewer.current.measure(3000);
        setBench((b) => [...b, { capture: c, info: i, stats }]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      setBenching(false);
      setAutoRotate(prev);
    }
  };

  const current = captures.find((c) => c.key === currentKey);

  return (
    <>
      <Layer id="play">
        <div style={{ display: 'grid', gap: '0.9rem' }}>
          <div className="row">
            {captures.map((c) => (
              <button
                key={c.key}
                type="button"
                className="chip"
                aria-pressed={c.key === currentKey}
                onClick={() => open(c)}
                disabled={!!busy || !ready}
              >
                {c.name} · {MB(c.bytes)}
              </button>
            ))}
          </div>
          <div className="d3-grid">
            <div className="d3-view splat-view">
              <SplatViewer mode={mode} maxSh={maxSh} autoRotate={autoRotate} onHandle={onHandle} />
              {(busy || error) && <div className="splat-status">{error ?? busy}</div>}
            </div>
            <div style={{ display: 'grid', gap: '0.9rem', alignContent: 'start' }}>
              <div className="panel" style={{ display: 'grid', gap: '0.6rem' }}>
                <span className="label accent">View</span>
                <div className="row">
                  <button type="button" className="chip" aria-pressed={mode === 'splats'} onClick={() => setMode('splats')}>
                    gaussians
                  </button>
                  <button type="button" className="chip" aria-pressed={mode === 'centers'} onClick={() => setMode('centers')}>
                    centres only
                  </button>
                  <button type="button" className="chip" aria-pressed={autoRotate} onClick={() => setAutoRotate((v) => !v)}>
                    spin
                  </button>
                </div>
                <span className="label">View-dependent colour (spherical harmonics degree)</span>
                <div className="row">
                  {[0, 1, 2, 3].map((d) => (
                    <button key={d} type="button" className="chip" aria-pressed={maxSh === d} onClick={() => setMaxSh(d)}>
                      {d === 0 ? 'off' : d}
                    </button>
                  ))}
                </div>
                <span className="small muted">
                  Drag to orbit, scroll to zoom. Switch to centres only: the same capture as a plain point cloud, one dot
                  per Gaussian. Everything else you see is the soft, stretched, see-through shape of each one.
                </span>
              </div>
              <label className="dropzone" style={{ display: 'block' }}>
                <span className="small">Drop or choose your own capture</span>
                <br />
                <span className="label">.spz · .ply · .splat · .ksplat · .sog, from Scaniverse, Polycam, Luma and others</span>
                <input type="file" hidden accept=".spz,.ply,.splat,.ksplat,.sog" onChange={(e) => e.target.files && addFile(e.target.files)} />
              </label>
              <p className="small muted" style={{ margin: 0 }}>
                Demo captures from the Spark project (sparkjs.dev), streamed from their server. Your own files are read
                in your browser and never uploaded.
              </p>
            </div>
          </div>
        </div>
      </Layer>

      <Layer id="inside">
        <div className="prose">
          <p>
            A Gaussian splat scene has no surfaces and no triangles. It is a cloud of soft, coloured, semi-transparent
            ellipsoids, often millions of them, fitted to a set of photos so that when they are projected and blended
            from any camera, the picture matches. Each one is just a handful of numbers: where it is, how big along
            each of its three axes, how it is rotated, how opaque it is, and its colour, which can change with the
            viewing angle through spherical harmonics.
          </p>
          <p>
            To draw a frame, every Gaussian is projected to a 2D ellipse, sorted back to front, and alpha-blended. No ray
            marching through a network as in NeRF, which is why splats render in real time even in a browser.
          </p>
        </div>
        {info && current && (
          <div style={{ display: 'grid', gap: '1.2rem', marginTop: '1rem' }}>
            <div className="stats">
              <div className="stat">
                <b>{info.count.toLocaleString()}</b>
                <span className="label">gaussians in {current.name}</span>
              </div>
              <div className="stat">
                <b>{info.count ? Math.round(info.bytes / info.count) : 0} B</b>
                <span className="label">per gaussian in this file</span>
              </div>
              <div className="stat">
                <b>{PLY_FLOATS * 4} B</b>
                <span className="label">per gaussian, uncompressed .ply</span>
              </div>
              <div className="stat">
                <b>{(info.anisotropic * 100).toFixed(0)}%</b>
                <span className="label">needles and discs (10:1 or flatter)</span>
              </div>
            </div>
            {info.example && (
              <div className="panel">
                <span className="label accent">One Gaussian from the middle of the file</span>
                <dl className="splat-one">
                  <dt>centre</dt>
                  <dd>{info.example.center.map((v) => v.toFixed(3)).join(', ')}</dd>
                  <dt>scales</dt>
                  <dd>{info.example.scales.map((v) => v.toExponential(2)).join(', ')}</dd>
                  <dt>rotation</dt>
                  <dd>{info.example.quaternion.map((v) => v.toFixed(3)).join(', ')} (quaternion)</dd>
                  <dt>opacity</dt>
                  <dd>{info.example.opacity.toFixed(3)}</dd>
                  <dt>colour</dt>
                  <dd>
                    <i
                      className="splat-swatch"
                      style={{ background: `rgb(${info.example.color.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255)).join(',')})` }}
                    />
                    {info.example.color.map((v) => v.toFixed(3)).join(', ')}
                  </dd>
                </dl>
              </div>
            )}
            <p className="small muted" style={{ margin: 0 }}>
              The .spz format (Niantic) stores the same numbers in about a tenth of the space by quantising each one to a
              few bits, which is what makes streaming scenes over the web practical.
            </p>
          </div>
        )}
      </Layer>

      <Layer id="lineage">
        <Timeline steps={LINEAGE} />
      </Layer>

      <Layer id="measure">
        <div className="prose">
          <p>
            Real-time is the whole point of splatting, so the measurement is frame time on your own device. The plate
            loads each demo capture in turn, spins it for three seconds, and records how long every frame took. Your
            screen caps the rate (usually 60 or 120 frames per second), so the honest signals are the slow tail and the
            share of frames that missed a 60 Hz refresh.
          </p>
        </div>
        <div style={{ display: 'grid', gap: '1rem', marginTop: '1rem' }}>
          <div className="row">
            <button type="button" className="btn" onClick={runBench} disabled={benching || !ready}>
              {benching ? 'Measuring…' : 'Measure all four captures'}
            </button>
            <span className="small muted">About 15 seconds and 14 MB of downloads.</span>
          </div>
          {bench.length > 0 && (
            <table className="zs-table" style={{ maxWidth: 640 }}>
              <thead>
                <tr>
                  <th>Capture</th>
                  <th>Gaussians</th>
                  <th>Median frame</th>
                  <th>Slowest 5%</th>
                  <th>Missed 60 Hz</th>
                </tr>
              </thead>
              <tbody>
                {bench.map((b) => (
                  <tr key={b.capture.key}>
                    <td>{b.capture.name}</td>
                    <td className="mono">{b.info.count.toLocaleString()}</td>
                    <td className="mono">{b.stats.medianMs.toFixed(1)} ms</td>
                    <td className="mono">{b.stats.p95Ms.toFixed(1)} ms</td>
                    <td className="mono">{(b.stats.slow * 100).toFixed(0)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {bench.length === DEMOS.length && (
            <p className="small muted" style={{ margin: 0 }}>
              Cost grows with the number of Gaussians that land on screen, mostly through sorting and blending. If every
              row shows your refresh interval and no missed frames, your GPU has headroom to spare; on a phone the big
              captures are where it starts to show.
            </p>
          )}
        </div>
      </Layer>
    </>
  );
}

const LINEAGE: TimelineStep[] = [
  {
    year: '2001',
    title: 'EWA Splatting',
    body: 'Zwicker et al. render point clouds as projected elliptical Gaussians with correct filtering. The rendering half of 3D Gaussian splatting is this idea.',
    href: 'https://doi.org/10.1109/TVCG.2002.1021576',
  },
  {
    year: '2020',
    title: 'NeRF: Representing Scenes as Neural Radiance Fields',
    body: 'Mildenhall et al. fit a neural network to photos so that it predicts colour and density anywhere in space. Stunning novel views, but every pixel needs hundreds of network queries.',
    href: 'https://arxiv.org/abs/2003.08934',
  },
  {
    year: '2022',
    title: 'Instant Neural Graphics Primitives',
    body: 'Müller et al. replace most of the network with a multi-resolution hash grid. NeRF training drops from hours to seconds.',
    href: 'https://arxiv.org/abs/2201.05989',
  },
  {
    year: '2023',
    title: '3D Gaussian Splatting for Real-Time Radiance Field Rendering',
    body: 'Kerbl et al. drop the network: millions of optimised Gaussians, rasterised and blended. Real-time, high-quality novel views. The scenes on this page are this representation.',
    href: 'https://arxiv.org/abs/2308.04079',
  },
  {
    year: '2023',
    title: 'Mip-Splatting: Alias-free 3D Gaussian Splatting',
    body: 'Yu et al. add 3D smoothing and a 2D mip filter so splats stop shimmering when you zoom in and out.',
    href: 'https://arxiv.org/abs/2311.16493',
  },
  {
    year: '2024',
    title: '2D Gaussian Splatting for Geometrically Accurate Radiance Fields',
    body: 'Huang et al. flatten each Gaussian into a disc so the splats describe real surfaces, which makes accurate meshes extractable.',
    href: 'https://arxiv.org/abs/2403.17888',
  },
  {
    year: '2025',
    title: 'Spark and streaming worlds',
    body: 'World Labs open-source Spark, the three.js renderer drawing this page, built to stream very large splat worlds to a browser.',
    href: 'https://sparkjs.dev',
  },
  {
    year: '2026',
    title: 'Field note: splats for built heritage',
    body: 'For architecture, splats turn a phone walk-around into a navigable record of a building as it is today: material, wear and light included, which a clean CAD model leaves out.',
    mine: true,
  },
];
