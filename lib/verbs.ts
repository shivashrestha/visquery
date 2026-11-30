// The three things you can do with a picture on VisQuery. Each verb owns one process ink,
// used for its swatch, its section bar and the halftone of its plates.

export type Verb = 'read' | 'create' | 'explore';

export interface VerbInfo {
  id: Verb;
  title: string;
  /** One sentence for the hero and the section head. */
  lede: string;
  /** What the hero field is doing in this verb, light theme (ink on paper). */
  caption: string;
  /** The same, dark theme (light on screen). */
  captionDark: string;
}

export const VERBS: VerbInfo[] = [
  {
    id: 'read',
    title: 'Read',
    lede: 'Ask a model what is in a picture: which parts it sees, what it would call them, and how far to trust the answer.',
    caption: 'printed as cyan, magenta and yellow dots, one per ink for every pixel. Point at it to look closer.',
    captionDark: 'drawn as red, green and blue dots of light, one per channel for every pixel. Point at it to look closer.',
  },
  {
    id: 'create',
    title: 'Create',
    lede: 'Make pictures with a model: lift a subject off its background, or watch an image come out of pure noise.',
    caption: 'thrown into random noise, then pulled back into place step by step, the way a diffusion model makes an image.',
    captionDark: 'thrown into random noise, then pulled back into place step by step, the way a diffusion model makes an image.',
  },
  {
    id: 'explore',
    title: 'Explore',
    lede: 'Step into a picture: guess its depth, orbit a 3D capture, or wander a map of new research.',
    caption: 'sorted by colour instead of position: height is lightness, the floor is hue. Drag to turn it.',
    captionDark: 'sorted by colour instead of position: height is lightness, the floor is hue. Drag to turn it.',
  },
];

export const getVerb = (id: Verb) => VERBS.find((v) => v.id === id)!;
