// The newest cs.CV / cs.MM / cs.GR / eess.IV papers for the Research Radar, fetched from the arXiv
// API at most once a day and kept in memory. If arXiv is down or slow, the last good feed is served,
// and before the first good fetch the snapshot baked into the image (public/radar/papers.json).

import { readFile } from 'node:fs/promises';
import { parseArxiv, radarQueryUrl, snapshot } from '@/lib/arxiv';
import type { RadarSnapshot } from '@/plates/research-radar/protocol';

const DAY = 24 * 60 * 60 * 1000;
const SNAPSHOT_FILE = process.env.RADAR_SNAPSHOT ?? new URL('./papers.json', import.meta.url);

type Feed = RadarSnapshot & { source: 'live' | 'snapshot'; reason?: string };

let live: { feed: Feed; at: number } | null = null;
let pending: Promise<Feed> | null = null;
let fallbackFeed: Feed | null = null;

async function fallback(reason: string): Promise<Feed> {
  if (live) return { ...live.feed, reason: `stale: ${reason}` };
  fallbackFeed ??= { ...(JSON.parse(await readFile(SNAPSHOT_FILE, 'utf8')) as RadarSnapshot), source: 'snapshot' };
  return { ...fallbackFeed, reason };
}

async function refresh(): Promise<Feed> {
  try {
    const res = await fetch(radarQueryUrl(600), {
      headers: { 'User-Agent': 'VisQueryLab-radar/0.3 (+https://visquery.com)' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return fallback(`arXiv returned ${res.status}`);
    const papers = parseArxiv(await res.text());
    if (papers.length < 50) return fallback('arXiv returned too few papers');
    const feed: Feed = { ...snapshot(papers), source: 'live' };
    live = { feed, at: Date.now() };
    return feed;
  } catch (err) {
    return fallback(err instanceof Error ? err.message : 'fetch failed');
  }
}

/** The current feed. One arXiv request at a time, at most once a day. */
export async function radarFeed(): Promise<Feed> {
  if (live && Date.now() - live.at < DAY) return live.feed;
  pending ??= refresh().finally(() => (pending = null));
  return pending;
}
