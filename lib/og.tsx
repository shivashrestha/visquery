// Link-preview images, rendered at build time with next/og. Left: the plate's sample photo.
// Right: the canvas, with the verb tag, the task and the plate title. A white wipe line divides
// them, as in every VisQuery picture.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { PASS_COLOURS, markRects } from './mark';
import type { Verb } from './verbs';

export const OG_SIZE = { width: 1200, height: 630 };

const VERB_FILL: Record<Verb, { bg: string; fg: string; label: string }> = {
  read: { bg: '#5b57ff', fg: '#ffffff', label: 'Read' },
  create: { bg: '#00b140', fg: '#000000', label: 'Create' },
  explore: { bg: '#ff5b14', fg: '#000000', label: 'Explore' },
};

async function font(weight: number): Promise<ArrayBuffer | null> {
  // Google Fonts serves TTF to clients that do not announce woff2 support, which Satori reads.
  try {
    const css = await (await fetch(`https://fonts.googleapis.com/css2?family=Funnel+Display:wght@${weight}`)).text();
    const url = css.match(/src: url\((.+?)\) format\('(?:truetype|opentype)'\)/)?.[1];
    return url ? await (await fetch(url)).arrayBuffer() : null;
  } catch {
    return null;
  }
}

export async function ogImage(opts: { sample: string; verb?: Verb; title: string; kicker: string; note?: string }) {
  const photo = await readFile(join(process.cwd(), 'public', 'samples', opts.sample));
  const src = `data:image/jpeg;base64,${photo.toString('base64')}`;
  const [bold, regular] = await Promise.all([font(800), font(500)]);
  const fonts = [
    ...(bold ? [{ name: 'Funnel', data: bold, weight: 800 as const, style: 'normal' as const }] : []),
    ...(regular ? [{ name: 'Funnel', data: regular, weight: 500 as const, style: 'normal' as const }] : []),
  ];
  const v = opts.verb ? VERB_FILL[opts.verb] : null;
  return new ImageResponse(
    (
      <div style={{ display: 'flex', width: '100%', height: '100%', background: '#e8e7ef', fontFamily: 'Funnel' }}>
        <div style={{ display: 'flex', position: 'relative', width: 560, height: '100%' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="" width={560} height={630} style={{ objectFit: 'cover', width: 560, height: 630 }} />
          <div style={{ position: 'absolute', right: -2, top: 0, width: 4, height: 630, background: '#ffffff' }} />
          <div
            style={{
              position: 'absolute', right: -24, top: 291, width: 48, height: 48, borderRadius: 24,
              background: v?.bg ?? '#5b57ff', border: '4px solid #ffffff',
            }}
          />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', flex: 1, padding: '64px 64px 56px 80px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 30, fontWeight: 800, letterSpacing: -1 }}>
            <div style={{ display: 'flex', position: 'relative', width: 32, height: 32 }}>
              {markRects().map(({ x, y, w, kind }) => (
                <div
                  key={`${x}-${y}`}
                  style={{
                    position: 'absolute', left: x * 4, top: y * 4, width: w * 4, height: 4,
                    background: kind === 'ink' ? '#000' : kind === 'wipe' ? (v?.bg ?? PASS_COLOURS.read) : PASS_COLOURS[kind],
                  }}
                />
              ))}
            </div>
            VisQuery
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            {v && (
              <div style={{ display: 'flex', alignSelf: 'flex-start', padding: '6px 14px', borderRadius: 6, background: v.bg, color: v.fg, fontSize: 26, fontWeight: 800 }}>
                {v.label}
              </div>
            )}
            <div style={{ fontSize: 76, fontWeight: 800, lineHeight: 0.95, letterSpacing: -3.5, color: '#000' }}>{opts.title}</div>
            <div style={{ fontSize: 30, fontWeight: 500, color: '#2e2e2e', lineHeight: 1.3 }}>{opts.kicker}</div>
          </div>
          <div style={{ fontSize: 22, fontWeight: 500, color: '#5a5966' }}>{opts.note ?? 'Free, in your browser. Nothing is uploaded.'}</div>
        </div>
      </div>
    ),
    { ...OG_SIZE, fonts: fonts.length ? fonts : undefined },
  );
}
