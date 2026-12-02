import type { Metadata, Viewport } from 'next';
import { Funnel_Display, Funnel_Sans, JetBrains_Mono } from 'next/font/google';
import Masthead from '@/components/Masthead';
import Providers from '@/components/Providers';
import StorageNotice from '@/components/StorageNotice';
import SiteFooter from '@/components/SiteFooter';
import { SITE_DESCRIPTION } from '@/lib/seo';
import './globals.css';

// Funnel, one superfamily in two cuts: Display for headlines, Sans for reading.
// JetBrains Mono only for pixel readouts and code (model ids, file names).
const display = Funnel_Display({ subsets: ['latin'], variable: '--font-display', display: 'swap' });
const sans = Funnel_Sans({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL('https://visquery.com'),
  title: { default: 'VisQuery: pull any picture apart, on your own device', template: '%s · VisQuery' },
  description: SITE_DESCRIPTION,
  openGraph: { type: 'website', siteName: 'VisQuery', locale: 'en_GB' },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#e8e7ef' },
    { media: '(prefers-color-scheme: dark)', color: '#1a1a21' },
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
        <StorageNotice />
      </body>
    </html>
  );
}
