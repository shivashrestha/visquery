import { OG_SIZE, ogImage } from '@/lib/og';
import { getPlate } from '@/lib/plates';

const plate = getPlate('background-removal');

export const alt = `${plate.task}: ${plate.title}, a VisQuery tool`;
export const size = OG_SIZE;
export const contentType = 'image/png';

export default function Image() {
  return ogImage({ sample: plate.art.sample, verb: plate.verb, title: plate.task, kicker: `Plate ${plate.no}: ${plate.title}` });
}
