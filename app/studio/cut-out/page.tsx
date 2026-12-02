import type { Metadata } from 'next';
import JsonLd from '@/components/JsonLd';
import { pageMeta, webApp } from '@/lib/seo';
import StudioFrame from '@/components/studio/StudioFrame';
import CutoutStudio from '@/components/studio/cutout/CutoutStudio';

const description =
  'Cut out a subject with AI in your browser, fix it with keep and remove brushes, and export a full-size PNG, WebP or JPEG. Optional server edge refinement.';

export const metadata: Metadata = pageMeta({ image: 'studio', path: '/studio/cut-out', title: 'Pro cut-out: remove a background with a brush', description });

export default function Page() {
  return (
    <>
      <JsonLd data={webApp({ path: '/studio/cut-out', name: 'Pro cut-out', description, gpu: true })} />
      <StudioFrame tool="cut-out" title="Pro cut-out" lede="Find the subject with AI in your browser, fix it with a brush, and export it clean at full size.">
        <CutoutStudio />
      </StudioFrame>
    </>
  );
}
