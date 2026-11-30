import type { Metadata, Viewport } from 'next';
import { Archivo, JetBrains_Mono } from 'next/font/google';
import Masthead from '@/components/Masthead';
import Providers from '@/components/Providers';
import SiteFooter from '@/components/SiteFooter';
import './globals.css';

// One family, two widths: Archivo Expanded for display, Archivo at normal width for reading.
// JetBrains Mono only for code (model ids, file names).
const archivo = Archivo({ subsets: ['latin'], axes: ['wdth'], variable: '--font-archivo', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL('https://visquery.com'),
  title: { default: 'VisQuery: free AI tools for your pictures, on your own device', template: '%s · VisQuery' },
  description:
    'Remove backgrounds, turn photos into 3D, select objects and check AI captions, free and in your browser. Made for designers, architects, photographers and students. Your pictures are never uploaded.',
  openGraph: {
    type: 'website',
    siteName: 'VisQuery',
    images: [{ url: '/og/home.jpg', width: 1200, height: 630, alt: 'A dome in Seville printed as a cyan, magenta, yellow and black halftone' }],
  },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f8f5f1' },
    { media: '(prefers-color-scheme: dark)', color: '#0f172a' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${archivo.variable} ${mono.variable}`}>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <Masthead />
        <Providers>
          <main id="main">{children}</main>
        </Providers>
        <SiteFooter />
      </body>
    </html>
  );
}
