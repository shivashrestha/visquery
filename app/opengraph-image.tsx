import { OG_SIZE, ogImage } from '@/lib/og';

export const alt = 'VisQuery: a dome in Seville beside the words "Pull any picture apart"';
export const size = OG_SIZE;
export const contentType = 'image/png';

export default function Image() {
  return ogImage({
    sample: 'mudejar-revival-seville-dome.jpg',
    title: 'Pull any picture apart.',
    kicker: 'Cut-outs, masks, depth and captions from open AI models.',
  });
}
