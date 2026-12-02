import type { Metadata } from 'next';
import JsonLd from '@/components/JsonLd';
import { pageMeta, webApp } from '@/lib/seo';
import StudioFrame from '@/components/studio/StudioFrame';
import PaletteStudio from '@/components/studio/PaletteStudio';

const description =
  'Extract an exact, repeatable colour palette from a picture: hex, RGB, Lab, CMYK, share, WCAG contrast pairs, and CSS, JSON, ASE and GPL swatch files.';

export const metadata: Metadata = pageMeta({ image: 'studio', path: '/studio/palette', title: 'Exact palette: extract the colours of a picture', description });

export default function Page() {
  return (
    <>
      <JsonLd data={webApp({ path: '/studio/palette', name: 'Exact palette', description, gpu: false })} />
      <StudioFrame tool="palette" title="Exact palette" lede="The colours of a picture, measured, not guessed: the same picture always gives the same palette.">
        <PaletteStudio />
      </StudioFrame>
    </>
  );
}
