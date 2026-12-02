import type { Metadata } from 'next';
import JsonLd from '@/components/JsonLd';
import { pageMeta, webApp } from '@/lib/seo';
import StudioFrame from '@/components/studio/StudioFrame';
import ExportStudio from '@/components/studio/ExportStudio';

const description =
  'Crop one picture to square, portrait, wide, story and banner sizes around a focus point. Never upscaled, sRGB, metadata stripped; JPEG, WebP, AVIF or PNG.';

export const metadata: Metadata = pageMeta({ image: 'studio', path: '/studio/export', title: 'Deliverables: crop a picture for every channel', description });

export default function Page() {
  return (
    <>
      <JsonLd data={webApp({ path: '/studio/export', name: 'Deliverables', description, gpu: false })} />
      <StudioFrame tool="export" title="Deliverables" lede="One picture, cropped and sized for every channel at once, in one zip.">
        <ExportStudio />
      </StudioFrame>
    </>
  );
}
