import type { Metadata } from 'next';
import { PlateHeader, PlateIndex } from '@/components/PlateLayout';
import { getPlate } from '@/lib/plates';
import SegmentAndSearch from '@/plates/segment-and-search/SegmentAndSearch';

const plate = getPlate('segment-and-search');

export const metadata: Metadata = {
  title: `Plate ${plate.no}: ${plate.title}`,
  description: plate.summary,
  openGraph: { images: [{ url: `/og/${plate.slug}.jpg`, width: 1200, height: 630, alt: '' }] },
};

export default function Page() {
  return (
    <div className="plate" data-verb={plate.verb}>
      <PlateHeader plate={plate} />
      <div className="plate-body">
        <PlateIndex />
        <div>
          <SegmentAndSearch />
        </div>
      </div>
    </div>
  );
}
