import type { Metadata, Viewport } from 'next';
import { Funnel_Display, Funnel_Sans, JetBrains_Mono } from 'next/font/google';
import Masthead from '@/components/Masthead';
import Providers from '@/components/Providers';
import SiteFooter from '@/components/SiteFooter';
import './globals.css';

// Funnel, one superfamily in two cuts: Display for headlines, Sans for reading.
// JetBrains Mono only for pixel readouts and code (model ids, file names).
const display = Funnel_Display({ subsets: ['latin'], variable: '--font-display', display: 'swap' });
const sans = Funnel_Sans({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL('https://visquery.com'),
  title: { default: 'VisQuery: pull any picture apart, on your own device', template: '%s · VisQuery' },
  description:
    'Cut-outs, masks, depth and captions you can check, from open AI models running in your browser. Free tools for art directors, designers and photographers. Your pictures are never uploaded.',
  openGraph: {
    type: 'website',
    siteName: 'VisQuery',
  },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#e6e6e3' },
    { media: '(prefers-color-scheme: dark)', color: '#1c1c1d' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable}`}>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <Providers>
          <Masthead />
          <main id="main">{children}</main>
        </Providers>
        <SiteFooter />
      </body>
    </html>
  );
}
