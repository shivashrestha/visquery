import type { Metadata } from 'next';
import JsonLd from '@/components/JsonLd';
import { PlateHeader, PlateIndex } from '@/components/PlateLayout';
import { getPlate } from '@/lib/plates';
import { plateMeta, webApp } from '@/lib/seo';
import SegmentAndSearch from '@/plates/segment-and-search/SegmentAndSearch';

const plate = getPlate('segment-and-search');

export const metadata: Metadata = plateMeta(plate);

export default function Page() {
  return (
    <div className="plate" data-verb={plate.verb}>
      <JsonLd data={webApp({ path: `/plates/${plate.slug}`, name: plate.task, description: plate.summary, gpu: true })} />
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
