import type { Metadata } from 'next';
import { PlateHeader, PlateIndex } from '@/components/PlateLayout';
import { getPlate } from '@/lib/plates';
import DenoisingTheater from '@/plates/denoising-theater/DenoisingTheater';

const plate = getPlate('denoising-theater');

export const metadata: Metadata = {
  title: `Plate ${plate.no}: ${plate.title}`,
  description: plate.summary,
};

export default function Page() {
  return (
    <div className="plate" data-verb={plate.verb}>
      <PlateHeader plate={plate} />
      <div className="plate-body">
        <PlateIndex />
        <div>
          <DenoisingTheater />
        </div>
      </div>
    </div>
  );
}
