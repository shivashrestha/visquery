import type { Metadata } from 'next';
import JsonLd from '@/components/JsonLd';
import { pageMeta, webApp } from '@/lib/seo';
import StudioFrame from '@/components/studio/StudioFrame';
import BatchStudio from '@/components/studio/BatchStudio';

const description =
  'Process up to 30 pictures at once: palettes, deliverable crops or cut-outs, returned as one zip that is deleted from the server after 30 minutes.';

export const metadata: Metadata = pageMeta({ image: 'studio', path: '/studio/batch', title: 'Batch: palettes, crops and cut-outs for many pictures', description });

export default function Page() {
  return (
    <>
      <JsonLd data={webApp({ path: '/studio/batch', name: 'Batch', description, gpu: true })} />
      <StudioFrame tool="batch" title="Batch" lede="Run a palette, export or cut-out over up to 30 pictures and take one zip.">
        <BatchStudio />
      </StudioFrame>
    </>
  );
}
