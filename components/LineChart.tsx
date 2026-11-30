'use client';

// A small SVG line chart: one shared axis pair, up to three series, a legend,
// direct end labels, hover tooltips on every point, and optional reference lines.

import { useState } from 'react';

export interface Series {
  name: string;
  /** CSS colour, ideally a token such as var(--accent). */
  color: string;
  points: { x: number; y: number }[];
  dashed?: boolean;
}

export interface RefLine {
  y: number;
  label: string;
}

export default function LineChart(props: {
  series: Series[];
  xLabel: string;
  yLabel: string;
  logX?: boolean;
  refs?: RefLine[];
  marker?: number;
  height?: number;
  yMin?: number;
  yMax?: number;
  formatY?: (y: number) => string;
  formatX?: (x: number) => string;
  xTicks?: number[];
}) {
  const { series, xLabel, yLabel, logX, refs = [], marker, height = 240 } = props;
  const fy = props.formatY ?? ((y: number) => y.toFixed(2));
  const fx = props.formatX ?? ((x: number) => String(x));
  const [hover, setHover] = useState<{ s: number; i: number } | null>(null);
  const W = 560;
  const H = height;
  const L = 52;
  const R = 92;
  const Tp = 14;
  const B = 40;
  const all = series.flatMap((s) => s.points);
  if (!all.length) return null;
  const tx = (x: number) => (logX ? Math.log10(x) : x);
  const xs = all.map((p) => tx(p.x));
  const ys = [...all.map((p) => p.y), ...refs.map((r) => r.y)];
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = props.yMin ?? Math.min(0, ...ys);
  const y1 = props.yMax ?? Math.max(...ys) * 1.08;
  const sx = (x: number) => L + ((tx(x) - x0) / (x1 - x0 || 1)) * (W - L - R);
  const sy = (y: number) => Tp + (1 - (Math.min(y1, Math.max(y0, y)) - y0) / (y1 - y0 || 1)) * (H - Tp - B);
  const ticksY = Array.from({ length: 5 }, (_, i) => y0 + ((y1 - y0) * i) / 4);
  const ticksX = props.xTicks ?? Array.from(new Set(all.map((p) => p.x))).sort((a, b) => a - b);

  return (
    <div className="chart">
      <div className="chart-legend">
        {series.map((s) => (
          <span key={s.name}>
            <i style={{ background: s.color }} />
            {s.name}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${yLabel} against ${xLabel}`}>
        {ticksY.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={sy(t)} y2={sy(t)} className="chart-grid" />
            <text x={L - 6} y={sy(t) + 3} textAnchor="end" className="axis-tick">
              {fy(t)}
            </text>
          </g>
        ))}
        {ticksX.map((t) => (
          <text key={t} x={sx(t)} y={H - B + 16} textAnchor="middle" className="axis-tick">
            {fx(t)}
          </text>
        ))}
        <text x={(L + W - R) / 2} y={H - 6} textAnchor="middle" className="axis-tick">
          {xLabel}
        </text>
        <text x={12} y={(Tp + H - B) / 2} textAnchor="middle" className="axis-tick" transform={`rotate(-90 12 ${(Tp + H - B) / 2})`}>
          {yLabel}
        </text>
        {refs.map((r) => (
          <g key={r.label}>
            <line x1={L} x2={W - R} y1={sy(r.y)} y2={sy(r.y)} className="chart-ref" />
            <text x={W - R + 6} y={sy(r.y) + 3} className="axis-tick">
              {r.label}
            </text>
          </g>
        ))}
        {marker !== undefined && <line x1={sx(marker)} x2={sx(marker)} y1={Tp} y2={H - B} className="chart-marker" />}
        {series.map((s, si) => {
          const pts = [...s.points].sort((a, b) => a.x - b.x);
          const d = pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('');
          const last = pts[pts.length - 1];
          return (
            <g key={s.name}>
              <path d={d} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray={s.dashed ? '5 4' : undefined} strokeLinejoin="round" />
              {pts.length <= 20 &&
                pts.map((p, i) => (
                  <circle
                    key={i}
                    cx={sx(p.x)}
                    cy={sy(p.y)}
                    r={hover?.s === si && hover.i === i ? 5.5 : 4}
                    fill={s.color}
                    stroke="var(--paper)"
                    strokeWidth={2}
                    onMouseEnter={() => setHover({ s: si, i })}
                    onMouseLeave={() => setHover(null)}
                  >
                    <title>
                      {s.name}: {fx(p.x)} → {fy(p.y)}
                    </title>
                  </circle>
                ))}
              {last && (
                <text x={sx(last.x) + 8} y={sy(last.y) + 4} className="chart-end">
                  {s.name.split(' ')[0]}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
