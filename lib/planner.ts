// Job planner: turn a creative brief ("product cut-outs for a sneaker launch, plus alt text")
// into an ordered run through VisQuery's tools, with what each step is for and what to check
// before trusting its output.
//
// This file is the local planner: plain keyword matching, no network, so it works everywhere
// (the command palette uses it as you type). The API (server/src/planner.ts) asks a language model on our
// Ollama server for a better plan when one is configured, and falls back to this one when it is
// not or the call fails.

import { PLATES, getPlate } from './plates';

export interface PlanStep {
  slug: string;
  task: string;
  title: string;
  /** Why this step serves the brief. */
  why: string;
  /** One concrete thing to check before using the output. */
  check: string;
}

export interface Plan {
  /** 'model': written by the language model on our Ollama server. 'local': keyword matching. */
  source: 'model' | 'local';
  summary: string;
  steps: PlanStep[];
  /** Parts of the brief no tool here can do, said plainly. */
  gaps: string[];
}

interface Hint {
  /** Lower runs earlier: organise, select, cut, depth, 3D, generate, describe. */
  order: number;
  words: string[];
  why: string;
  check: string;
  /** What the tool cannot do, so a planner never promises it. */
  limits: string;
}

export const HINTS: Record<string, Hint> = {
  'embedding-space': {
    order: 10,
    words: ['sort', 'organise', 'organize', 'group', 'cluster', 'moodboard', 'mood board', 'library', 'archive', 'tag', 'find similar', 'similar', 'match', 'curate', 'select shots', 'contact sheet', 'search my photos'],
    why: 'Places your photos on a map by what they show, so similar shots group together and you can pull a set by typing a word.',
    check: 'Look at the zero-shot confidence: below about 30% the label is a guess.',
    limits: 'Sorts and labels pictures it is given; does not fetch new ones.',
  },
  'segment-and-search': {
    order: 20,
    words: ['select', 'selection', 'mask', 'object', 'element', 'detail', 'component', 'isolate', 'pick out', 'facade', 'window', 'segment', 'region', 'find more like'],
    why: 'One click gives you a mask of any object, then finds other photos with a similar part.',
    check: 'Run the jitter test: if a nudge of the click changes the mask a lot, add a second point.',
    limits: 'Masks one object at a time from clicks; no text prompts.',
  },
  'background-removal': {
    order: 30,
    words: ['cut out', 'cutout', 'cut-out', 'remove background', 'background', 'packshot', 'product shot', 'product', 'transparent', 'png', 'composite', 'compositing', 'matte', 'isolate subject', 'e-commerce', 'ecommerce', 'catalogue', 'catalog', 'portrait'],
    why: 'Lifts the subject off its background with a soft alpha edge, ready to drop onto any colour or layout.',
    check: 'Check the green soft-edge band in Look inside: hair, glass and lace live there.',
    limits: 'Removes backgrounds; does not paint a new one in.',
  },
  'photo-to-3d': {
    order: 40,
    words: ['depth', '3d', 'three d', 'parallax', 'relief', 'z-depth', 'zdepth', 'depth map', 'bokeh', 'fog', 'motion', 'camera move', 'dolly', '2.5d', 'layered', 'ply', 'point cloud'],
    why: 'Estimates depth from one photo and turns it into an orbitable relief you can export as PNG or PLY for parallax and depth effects.',
    check: 'Do the closer-or-farther pairs: depth models often flip reflections and skies.',
    limits: 'Guesses relative depth from one photo; not a measured scan.',
  },
  'splat-gallery': {
    order: 50,
    words: ['splat', 'gaussian', 'scan', 'capture', 'walkthrough', 'walk around', 'orbit', 'site visit', 'nerf', 'spatial', 'immersive', 'vr', 'scene'],
    why: 'Opens real 3D captures (Gaussian splats) in the browser so you can orbit a space and frame a view.',
    check: 'Watch the frame time on your machine before showing it to a client live.',
    limits: 'Views splat files; does not make them from photos.',
  },
  'denoising-theater': {
    order: 60,
    words: ['diffusion', 'generate', 'generative', 'noise', 'how ai makes images', 'explain ai', 'workshop', 'teach', 'pitch', 'stable diffusion', 'midjourney', 'texture'],
    why: 'Shows, step by step, how a diffusion model pulls an image out of noise: useful to explain generative work to a team or client.',
    check: 'Compare DDIM and DDPM at the same step count in Measure.',
    limits: 'A small teaching model; it does not generate production images.',
  },
  'research-radar': {
    order: 70,
    words: ['research', 'paper', 'papers', 'arxiv', 'state of the art', 'what is new', 'trend', 'trends', 'latest', 'tech scouting', 'inspiration'],
    why: 'Maps this week’s computer-vision and graphics papers by topic, so you can scout what tools are coming.',
    check: 'Open the paper itself; titles oversell.',
    limits: 'Reads paper abstracts; no code or demos.',
  },
  'caption-trust': {
    order: 90,
    words: ['alt text', 'alt-text', 'caption', 'captions', 'describe', 'description', 'accessibility', 'a11y', 'seo', 'metadata', 'copy', 'hallucinat', 'credit line'],
    why: 'Writes a caption, then has a second model check each claim against the picture and flag what it cannot see.',
    check: 'Rewrite anything marked not visible before it ships as alt text.',
    limits: 'Short English descriptions; cannot read small text reliably.',
  },
};

// Things people ask for that no tool here does, matched so the plan can say so honestly.
const GAP_WORDS: [string[], string][] = [
  [['text to image', 'text-to-image', 'generate an image', 'generate images', 'create images from', 'ai image', 'render a new'], 'Making new pictures from a text prompt is not here yet; these tools work on pictures you already have.'],
  [['video', 'animation', 'animate', 'reel'], 'There is no video tool yet: run frames one at a time, or export a 3D relief and animate it elsewhere.'],
  [['upscale', 'upscaling', 'super resolution', 'enhance resolution'], 'Upscaling is not here yet.'],
  [['inpaint', 'retouch', 'remove object', 'erase', 'fill'], 'Removing or filling in objects (inpainting) is not here yet; Cut Out only removes the background.'],
  [['logo', 'brand', 'typography', 'font', 'layout', 'mockup'], 'Layout, type and brand work stay in your design tool; bring the cut-outs and masks there.'],
];

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ');

/** Score each tool against a brief. Higher is a better match; 0 means no keyword hit. */
export function scoreTools(brief: string): { slug: string; score: number }[] {
  const text = ` ${norm(brief)} `;
  return PLATES.map((p) => {
    const h = HINTS[p.slug];
    let score = 0;
    for (const w of h?.words ?? []) if (text.includes(w)) score += w.includes(' ') ? 2 : 1;
    // The tool's own task and title count too ("remove a background").
    for (const w of [p.task, p.title].map(norm)) if (text.includes(w)) score += 3;
    return { slug: p.slug, score };
  }).sort((a, b) => b.score - a.score);
}

export function findGaps(brief: string): string[] {
  const text = norm(brief);
  return GAP_WORDS.filter(([words]) => words.some((w) => text.includes(w))).map(([, msg]) => msg);
}

export function stepFor(slug: string, why?: string, check?: string): PlanStep {
  const p = getPlate(slug);
  const h = HINTS[slug];
  return { slug, task: p.task, title: p.title, why: why || h.why, check: check || h.check };
}

/** A plan with no network: the matching tools, in the order work usually flows. */
export function localPlan(brief: string): Plan {
  const hits = scoreTools(brief).filter((s) => s.score > 0).slice(0, 4);
  const gaps = findGaps(brief);
  if (!hits.length) {
    return {
      source: 'local',
      summary: 'Nothing in the brief matched a tool directly, so here is the usual starting kit for picture work.',
      steps: ['background-removal', 'segment-and-search', 'photo-to-3d'].map((s) => stepFor(s)),
      gaps,
    };
  }
  const steps = hits
    .map((h) => h.slug)
    .sort((a, b) => HINTS[a].order - HINTS[b].order)
    .map((s) => stepFor(s));
  return {
    source: 'local',
    summary: steps.length === 1 ? `One tool covers this job.` : `${steps.length} tools, in the order the work flows.`,
    steps,
    gaps,
  };
}

/** The catalogue as plain text, for the model's system prompt. */
export function catalogue(): string {
  return PLATES.map((p) => {
    const h = HINTS[p.slug];
    return `- ${p.slug}: "${p.task}" (${p.title}). ${p.summary} Limits: ${h.limits}`;
  }).join('\n');
}
