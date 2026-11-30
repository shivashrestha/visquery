import type { MetadataRoute } from 'next';
import { PLATES } from '@/lib/plates';

const SITE_URL = 'https://visquery.com';

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    { url: SITE_URL, lastModified: now, changeFrequency: 'weekly', priority: 1 },
    ...['about', 'privacy', 'credits'].map((page) => ({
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
  ];
}
