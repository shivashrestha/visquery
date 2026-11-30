// Every plate has the same four layers, in this order.
export const LAYERS = [
  { id: 'play', roman: 'I', title: 'Play' },
  { id: 'inside', roman: 'II', title: 'Look inside' },
  { id: 'lineage', roman: 'III', title: 'Lineage' },
  { id: 'measure', roman: 'IV', title: 'Measure' },
] as const;

export type LayerId = (typeof LAYERS)[number]['id'];
