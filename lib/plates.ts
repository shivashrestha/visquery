// Registry of Lab plates. Each plate is one exhibit: a live tool that runs a
// real model in the visitor's browser, plus the internals, lineage and a
// small measurement built around it.

import type { PassKind } from './passes';
import type { Verb } from './verbs';
import art from './plate-art.json';

export type PlateStatus = 'live' | 'soon';

export interface PlateArt {
  verb: Verb;
  /** Sample photo (public/samples) the plate's picture is drawn from. */
  sample: string;
  /** Crop centre, 0..1 on each axis. */
  focus: [number, number];
  /** The preview pass shown beside the photo in the plate's picture (lib/passes.ts). */
  pass: PassKind;
}

export interface Plate {
  no: string;
  slug: string;
  title: string;
  /** What a visitor gets done, in their words. Leads on the home page. */
  task: string;
  kicker: string;
  summary: string;
  status: PlateStatus;
  models: string[];
  /** Rough first-visit download, shown before anything is fetched. */
  weight?: string;
  verb: Verb;
  art: PlateArt;
}

type PlateEntry = Omit<Plate, 'verb' | 'art'>;

const ENTRIES: PlateEntry[] = [
  {
    no: '01',
    slug: 'embedding-space',
    task: 'Sort photos by what is in them',
    title: 'Embedding Space',
    kicker: 'Contrastive vision-language models',
    summary:
      'Drop in photos and watch CLIP place them on a map. Type words and see where language lands, why it lands apart, and how sure the model really is.',
    status: 'live',
    models: ['CLIP ViT-B/32'],
    weight: '147 to 289 MB',
  },
  {
    no: '02',
    slug: 'segment-and-search',
    task: 'Select any object, find more like it',
    title: 'Segment and Search',
    kicker: 'Promptable segmentation',
    summary: 'Click any part of an image, get its mask, then find other images with a similar component.',
    status: 'live',
    models: ['SlimSAM', 'CLIP ViT-B/32'],
    weight: '98 to 195 MB',
  },
  {
    no: '03',
    slug: 'photo-to-3d',
    task: 'Turn a photo into 3D',
    title: 'Photo to 3D',
    kicker: 'Monocular depth estimation',
    summary: 'One photo in, an orbitable relief out. See what a depth model guesses about the world it cannot see.',
    status: 'live',
    models: ['Depth Anything V2 small', 'three.js'],
    weight: '26 to 47 MB',
  },
  {
    no: '04',
    slug: 'background-removal',
    task: 'Remove a background',
    title: 'Cut Out',
    kicker: 'Image matting',
    summary: 'Remove a background on your own device, and inspect the soft alpha matte the model produces.',
    status: 'live',
    models: ['BiRefNet lite', 'MODNet'],
    weight: '6 to 122 MB',
  },
  {
    no: '05',
    slug: 'caption-trust',
    task: 'Check an AI caption',
    title: 'Can You Trust This Caption?',
    kicker: 'Vision-language model hallucination',
    summary: 'A small VLM describes your image; a second model cross-checks every claim and flags the ones it cannot see.',
    status: 'live',
    models: ['SmolVLM-256M', 'CLIP ViT-B/32'],
    weight: '318 to 453 MB',
  },
  {
    no: '06',
    slug: 'splat-gallery',
    task: 'Walk around a 3D capture',
    title: 'Splat Gallery',
    kicker: '3D Gaussian splatting',
    summary: 'Orbit real captures rendered as hundreds of thousands of soft Gaussians, open your own, and trace the path from NeRF to splats.',
    status: 'live',
    models: ['Spark renderer', 'three.js'],
    weight: '1 to 7 MB per scene',
  },
  {
    no: '07',
    slug: 'denoising-theater',
    task: 'Watch AI draw from noise',
    title: 'Denoising Theater',
    kicker: 'Diffusion models',
    summary: 'Drown a photo in noise, then train a real diffusion model in your browser and watch it pull a shape out of static, step by step.',
    status: 'live',
    models: ['5k-parameter MLP, trained here'],
    weight: 'no download',
  },
  {
    no: '08',
    slug: 'research-radar',
    task: 'Find new vision research',
    title: 'Research Radar',
    kicker: 'Sentence embeddings and retrieval',
    summary: 'The newest computer vision and graphics papers, placed on a map by what they are about rather than by date.',
    status: 'live',
    models: ['MiniLM-L6', 'BM25'],
    weight: '22 to 43 MB',
  },
];

export const PLATES: Plate[] = ENTRIES.map((p) => {
  const a = (art as unknown as Record<string, PlateArt>)[p.slug];
  if (!a) throw new Error(`No art in lib/plate-art.json for ${p.slug}`);
  return { ...p, verb: a.verb, art: a };
});

export const platesFor = (verb: Verb) => PLATES.filter((p) => p.verb === verb);

export function getPlate(slug: string): Plate {
  const plate = PLATES.find((p) => p.slug === slug);
  if (!plate) throw new Error(`Unknown plate: ${slug}`);
  return plate;
}
