// Fetch the latest multimedia-AI papers from the arXiv API and write a static
// snapshot to public/radar/papers.json. The Lab embeds and maps them in the
// visitor's browser, so the only server work is this one request.
//
//   npm run radar            (then commit or redeploy)
//
// arXiv metadata is CC0. Be polite: one request, a descriptive user agent.

import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CATEGORIES = ['cs.CV', 'cs.MM', 'cs.GR', 'eess.IV'];
const MAX = Number(process.env.RADAR_MAX ?? 600);
/** Abstracts are cut to keep the snapshot small; the embedder reads at most 256 tokens anyway. */
const ABSTRACT_CHARS = 700;
const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'public', 'radar', 'papers.json');

const query = CATEGORIES.map((c) => `cat:${c}`).join('+OR+');
const url = `https://export.arxiv.org/api/query?search_query=${query}&sortBy=submittedDate&sortOrder=descending&max_results=${MAX}`;

const res = await fetch(url, { headers: { 'User-Agent': 'VisQueryLab-radar/0.1' } });
if (!res.ok) throw new Error(`arXiv API returned ${res.status}`);
const xml = await res.text();

const decode = (s) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
const clip = (s, n) => (s.length <= n ? s : `${s.slice(0, s.lastIndexOf(' ', n))}…`);
const one = (block, tag) => {
  const m = block.match(new RegExp('<' + tag + '[^>]*>([^]*?)</' + tag + '>'));
  return m ? decode(m[1]) : '';
};

const papers = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => {
  const absUrl = one(e, 'id');
  const authors = [...e.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)].map((m) => decode(m[1]));
  const primary = e.match(/<arxiv:primary_category[^>]*term="([^"]+)"/)?.[1] ?? '';
  const categories = [...e.matchAll(/<category[^>]*term="([^"]+)"/g)].map((m) => m[1]);
  return {
    id: absUrl.replace(/^https?:\/\/arxiv\.org\/abs\//, '').replace(/v\d+$/, ''),
    title: one(e, 'title'),
    abstract: clip(one(e, 'summary'), ABSTRACT_CHARS),
    authors: authors.slice(0, 4),
    authorCount: authors.length,
    published: one(e, 'published').slice(0, 10),
    primary,
    categories,
  };
});

if (!papers.length) throw new Error('No papers parsed from the arXiv response');
await mkdir(dirname(out), { recursive: true });
await writeFile(
  out,
  JSON.stringify({ fetchedAt: new Date().toISOString(), categories: CATEGORIES, papers }, null, 0),
);
console.log(`Wrote ${papers.length} papers (${papers.at(-1).published} to ${papers[0].published}) to ${out}`);
