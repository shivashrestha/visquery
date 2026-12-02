// The Studio's tools (plain data, safe to import from server components).

export type StudioTool = 'cut-out' | 'palette' | 'export' | 'batch';

export const STUDIO_TOOLS: { slug: StudioTool; title: string; task: string; verb: 'read' | 'create' | 'explore'; runs: string }[] = [
  {
    slug: 'cut-out',
    title: 'Pro cut-out',
    task: 'Cut out a subject, fix it with a brush, export it clean',
    verb: 'create',
    runs: 'AI in your browser; optional edge refinement on the server',
  },
  {
    slug: 'palette',
    title: 'Exact palette',
    task: 'Read the colours of a picture, the same every time',
    verb: 'read',
    runs: 'Colour maths on the server',
  },
  {
    slug: 'export',
    title: 'Deliverables',
    task: 'Crop and size one picture for every channel at once',
    verb: 'explore',
    runs: 'Resampling on the server',
  },
  {
    slug: 'batch',
    title: 'Batch',
    task: 'Run a palette, export or cut-out over many pictures',
    verb: 'read',
    runs: 'Queued on the server; results deleted after 30 minutes',
  },
];
