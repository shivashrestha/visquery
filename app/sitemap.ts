import type { MetadataRoute } from 'next';
import { PLATES } from '@/lib/plates';
import { STUDIO_TOOLS } from '@/lib/studio-tools';

const SITE_URL = 'https://visquery.com';

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    { url: SITE_URL, lastModified: now, changeFrequency: 'weekly', priority: 1 },
    ...['about', 'privacy', 'cookies', 'credits'].map((page) => ({
      url: `${SITE_URL}/${page}`,
      lastModified: now,
      changeFrequency: 'yearly' as const,
      priority: 0.4,
    })),
    ...PLATES.filter((p) => p.status === 'live').map((p) => ({
      url: `${SITE_URL}/plates/${p.slug}`,
      lastModified: now,
      changeFrequency: p.slug === 'research-radar' ? ('weekly' as const) : ('monthly' as const),
      priority: 0.8,
    })),
    ...['', ...STUDIO_TOOLS.map((t) => `/${t.slug}`)].map((path) => ({
      url: `${SITE_URL}/studio${path}`,
      lastModified: now,
      changeFrequency: 'monthly' as const,
      priority: 0.7,
    })),
  ];
}
