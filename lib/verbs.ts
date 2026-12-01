// The three things you can do with a picture on VisQuery. Each verb owns one pass colour
// (read = matte blue, create = key green, explore = marker orange) and one preview pass
// (lib/passes.ts), used for its tag, its selections and the art of its tools.

export type Verb = 'read' | 'create' | 'explore';

export interface VerbInfo {
  id: Verb;
  title: string;
  /** One sentence for the hero and the section head. */
  lede: string;
}

export const VERBS: VerbInfo[] = [
  {
    id: 'read',
    title: 'Read',
    lede: 'Ask a model what is in a picture: which parts it sees, what it would call them, and how far to trust the answer.',
  },
  {
    id: 'create',
    title: 'Create',
    lede: 'Make pictures with a model: lift a subject off its background, or watch an image come out of pure noise.',
  },
  {
    id: 'explore',
    title: 'Explore',
    lede: 'Step into a picture: guess its depth, orbit a 3D capture, or wander a map of new research.',
  },
];

export const getVerb = (id: Verb) => VERBS.find((v) => v.id === id)!;
