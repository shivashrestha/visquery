// Parse the arXiv API's Atom feed into the Research Radar's paper records. Used by the live feed
// (app/api/radar/route.ts); scripts/fetch-radar.mjs writes the same shape to the static snapshot
// that serves as its fallback.

import type { Paper, RadarSnapshot } from '@/plates/research-radar/protocol';

export const RADAR_CATEGORIES = ['cs.CV', 'cs.MM', 'cs.GR', 'eess.IV'];
const ABSTRACT_CHARS = 700;

export function radarQueryUrl(max = 600) {
  const query = RADAR_CATEGORIES.map((c) => `cat:${c}`).join('+OR+');
  return `https://export.arxiv.org/api/query?search_query=${query}&sortBy=submittedDate&sortOrder=descending&max_results=${max}`;
}

const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, s.lastIndexOf(' ', n))}…`);
const one = (block: string, tag: string) => {
  const m = block.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>'));
  return m ? decode(m[1]) : '';
};

export function parseArxiv(xml: string): Paper[] {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => {
    const absUrl = one(e, 'id');
    const authors = [...e.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)].map((m) => decode(m[1]));
    return {
      id: absUrl.replace(/^https?:\/\/arxiv\.org\/abs\//, '').replace(/v\d+$/, ''),
      title: one(e, 'title'),
      abstract: clip(one(e, 'summary'), ABSTRACT_CHARS),
      authors: authors.slice(0, 4),
      authorCount: authors.length,
      published: one(e, 'published').slice(0, 10),
      primary: e.match(/<arxiv:primary_category[^>]*term="([^"]+)"/)?.[1] ?? '',
      categories: [...e.matchAll(/<category[^>]*term="([^"]+)"/g)].map((m) => m[1]),
    };
  });
}

export function snapshot(papers: Paper[]): RadarSnapshot {
  return { fetchedAt: new Date().toISOString(), categories: RADAR_CATEGORIES, papers };
}
