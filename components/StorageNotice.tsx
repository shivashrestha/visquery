'use client';

// A one-time note that VisQuery sets no cookies, linking to the cookies page. It is information,
// not a consent box: there is nothing to accept. Closing it is remembered in local storage.

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

const KEY = 'site:notice:storage';

export default function StorageNotice() {
  const [show, setShow] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    try {
      setShow(localStorage.getItem(KEY) !== 'closed');
    } catch {
      // Storage blocked: show the note; closing it lasts for this page.
      setShow(true);
    }
  }, []);

  const close = () => {
    setShow(false);
    try {
      localStorage.setItem(KEY, 'closed');
    } catch {}
  };

  if (!show || pathname === '/cookies') return null;

  return (
    <aside className="storage-notice" aria-label="Cookies">
      <p>
        No cookies, no tracking. The tools run on your device, and model files you load are cached in your browser.{' '}
        <Link href="/cookies" onClick={close}>
          See what and why
        </Link>
      </p>
      <button type="button" className="ask-close" onClick={close} aria-label="Close this note">
        ×
      </button>
    </aside>
  );
}
