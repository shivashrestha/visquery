import Link from 'next/link';
import Mark from '@/components/Mark';
import PixelBand from '@/components/PixelBand';
import { platesFor } from '@/lib/plates';
import { VERBS } from '@/lib/verbs';

const SITE = [
  { href: '/#start', label: 'Start here' },
  { href: '/#how', label: 'How it works' },
  { href: '/#device', label: 'Will it run on my device?' },
  { href: '/about', label: 'About' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/cookies', label: 'Cookies and storage' },
  { href: '/credits', label: 'Credits and licences' },
];

export default function SiteFooter() {
  return (
    <footer className="site-footer">
      <PixelBand />
      <div className="footer-inner">
        <div className="footer-brand">
          <Link href="/" className="wordmark" aria-label="VisQuery home">
            <Mark />
            VisQuery
          </Link>
          <p>Free AI tools for your pictures. Every model runs on your own device, so nothing you open is uploaded.</p>
          <ul className="footer-promises">
            <li>No uploads</li>
            <li>No account</li>
            <li>Open models</li>
          </ul>
        </div>

        <nav className="footer-cols" aria-label="Footer">
          {VERBS.map((v) => (
            <div key={v.id} data-verb={v.id}>
              <p className="footer-head">
                <i aria-hidden="true" />
                {v.title}
              </p>
              <ul>
                {platesFor(v.id).map((p) => (
                  <li key={p.slug}>
                    <Link href={`/plates/${p.slug}`}>{p.task}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div>
            <p className="footer-head">VisQuery</p>
            <ul>
              {SITE.map((s) => (
                <li key={s.href}>
                  <Link href={s.href}>{s.label}</Link>
                </li>
              ))}
            </ul>
          </div>
        </nav>
      </div>

      <div className="footer-bar">
        <p>© {new Date().getFullYear()} VisQuery. Paris, France.</p>
        <p>Model weights stream from the Hugging Face CDN and stay cached in your browser.</p>
        <a href="#main" className="to-top">
          Back to top
        </a>
      </div>
    </footer>
  );
}
