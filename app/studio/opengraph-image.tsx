import { OG_SIZE, ogImage } from '@/lib/og';

export const alt = 'VisQuery Studio: a Paris mansard roof beside the words "Finish a picture precisely"';
export const size = OG_SIZE;
export const contentType = 'image/png';

export default function Image() {
  return ogImage({
    sample: 'second-empire-mansard-paris.jpg',
    verb: 'create',
    title: 'Finish a picture precisely.',
    kicker: 'Studio: pro cut-out, exact palette, deliverables, batch.',
    note: 'Free. Uploads only when you allow them.',
  });
}
