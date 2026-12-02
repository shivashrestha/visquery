// Search metadata in one place: every page gets a canonical URL and a matching og:url, and the
// tools describe themselves as free web applications in JSON-LD. Social images come from the
// opengraph-image files next to each route.

import type { Metadata } from 'next';
import type { Plate } from './plates';

export const SITE_URL = 'https://visquery.com';
export const SITE_NAME = 'VisQuery';
export const SITE_DESCRIPTION =
  'Cut-outs, masks, depth and captions from open AI models that run in your browser. Free picture tools; nothing is uploaded unless you allow it.';

/** Share images rendered by the opengraph-image files: the site's, and the Studio's. */
export const SHARE_IMAGES = {
  site: { url: '/opengraph-image', width: 1200, height: 630, alt: 'VisQuery: a dome in Seville beside the words "Pull any picture apart"' },
  studio: { url: '/studio/opengraph-image', width: 1200, height: 630, alt: 'VisQuery Studio: a Paris mansard roof beside the words "Finish a picture precisely"' },
};

/**
 * Title, description, canonical URL and og:url for a page. Setting openGraph here replaces what a
 * page would inherit from a parent opengraph-image file, so pages without their own image name one
 * (`image`); plates leave it out and keep the image file in their own folder.
 */
export function pageMeta({
  path,
  title,
  description,
  image,
}: {
  path: string;
  title?: string;
  description?: string;
  image?: keyof typeof SHARE_IMAGES;
}): Metadata {
  const images = image ? [SHARE_IMAGES[image]] : undefined;
  return {
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    alternates: { canonical: path },
    openGraph: { type: 'website', siteName: SITE_NAME, locale: 'en_GB', url: path, ...(description ? { description } : {}), ...(images ? { images } : {}) },
    ...(images ? { twitter: { card: 'summary_large_image', images } } : {}),
  };
}

/** Plates are named after the task people search for, then the plate's own name. */
export const plateMeta = (plate: Plate) =>
  pageMeta({ path: `/plates/${plate.slug}`, title: `${plate.task}: ${plate.title}`, description: plate.summary });

export function webApp({ path, name, description, gpu }: { path: string; name: string; description: string; gpu: boolean }) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name,
    url: `${SITE_URL}${path}`,
    description,
    applicationCategory: 'MultimediaApplication',
    operatingSystem: 'Any',
    browserRequirements: gpu ? 'A modern browser; WebGPU makes it faster, WebAssembly is the fallback.' : 'A modern browser.',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: SITE_URL },
  };
}

export const website = (description: string) => ({
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: SITE_NAME,
  url: SITE_URL,
  description,
  inLanguage: 'en',
});
