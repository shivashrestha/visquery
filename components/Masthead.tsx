'use client';

// Site header. Desktop: wordmark, a Tools menu (every tool, grouped by verb), the main pages,
// and one action: add your photo (or the photo you already added). Mobile: the same in a sheet.
// The bar steps out of the way while scrolling down and returns on the way back up.

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AnimatePresence, motion, useMotionValueEvent, useScroll } from 'motion/react';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Ask from '@/components/chat/Ask';
import Mark from '@/components/Mark';
import CommandPalette, { openPalette } from '@/components/plan/CommandPalette';
import { clearPicture, setPicture, usePicture } from '@/lib/picture';
import { platesFor } from '@/lib/plates';
import { VERBS } from '@/lib/verbs';

const EASE = [0.22, 1, 0.36, 1] as const;

const PAGES = [
  { href: '/studio', label: 'Studio' },
  { href: '/#plan', label: 'Plan a job' },
  { href: '/#start', label: 'Start here' },
  { href: '/#how', label: 'How it works' },
  { href: '/about', label: 'About' },
];

export default function Masthead() {
  const { scrollY } = useScroll();
  const [hidden, setHidden] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState(false);
  const picture = usePicture();
  const pathname = usePathname();
  const fileInput = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [mounted, setMounted] = useState(false);
  const [isMac, setIsMac] = useState(true);
  useEffect(() => {
    setMounted(true);
    setIsMac(/Mac|iPhone|iPad/.test(navigator.platform));
  }, []);

  useMotionValueEvent(scrollY, 'change', (y) => {
    const prev = scrollY.getPrevious() ?? 0;
    setScrolled(y > 8);
    if (menu || sheet || y < 80) setHidden(false);
    else if (y > prev + 4) setHidden(true);
    else if (y < prev - 4) setHidden(false);
  });

  // Close menus on navigation, Escape, or a click elsewhere.
  useEffect(() => {
    setMenu(false);
    setSheet(false);
  }, [pathname]);
  useEffect(() => {
    if (!menu && !sheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenu(false);
        setSheet(false);
      }
    };
    const onClick = (e: MouseEvent) => {
      if (menu && menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
    };
  }, [menu, sheet]);
  useEffect(() => {
    document.documentElement.style.overflow = sheet ? 'hidden' : '';
  }, [sheet]);

  const choose = (files: FileList | null) => {
    const f = files && Array.from(files).find((x) => x.type.startsWith('image/'));
    if (f) void setPicture(f);
  };

  const pictureControl = picture ? (
    <span className="my-picture">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={picture.url} alt="" />
      <span className="my-picture-label">Your picture</span>
      <button type="button" aria-label="Forget your picture" onClick={() => void clearPicture()}>
        ×
      </button>
    </span>
  ) : (
    <button type="button" className="btn btn-sm" onClick={() => fileInput.current?.click()}>
      Add your photo
    </button>
  );

  // The sheet is portalled to <body>: the header's transform and backdrop blur would otherwise
  // become the containing block of its position: fixed.
  const sheetEl = (
      <AnimatePresence>
        {sheet && (
          <motion.div
            className="sheet"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.28, ease: EASE }}
          >
            {VERBS.map((v) => (
              <div key={v.id} className="sheet-group" data-verb={v.id}>
                <p className="mega-head">
                  <i aria-hidden="true" />
                  {v.title}
                </p>
                {platesFor(v.id).map((p) => (
                  <Link key={p.slug} href={`/plates/${p.slug}`} className="sheet-link">
                    {p.task}
                  </Link>
                ))}
              </div>
            ))}
            <div className="sheet-group">
              {PAGES.map((p) => (
                <Link key={p.href} href={p.href} className="sheet-link" onClick={() => setSheet(false)}>
                  {p.label}
                </Link>
              ))}
              <Link href="/privacy" className="sheet-link">
                Privacy
              </Link>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
  );

  return (
    <motion.header
      className={`site-header ${scrolled ? 'is-scrolled' : ''}`}
      animate={{ y: hidden ? '-100%' : '0%' }}
      transition={{ duration: 0.35, ease: EASE }}
    >
      <div className="site-header-inner">
        <Link href="/" className="wordmark" aria-label="VisQuery home">
          <Mark />
          VisQuery
        </Link>

        <nav className="primary-nav" aria-label="Main">
          <div className="menu" ref={menuRef} onMouseLeave={() => setMenu(false)}>
            <button
              type="button"
              className="nav-link menu-trigger"
              aria-expanded={menu}
              aria-controls={menuId}
              onClick={() => setMenu((m) => !m)}
              onMouseEnter={() => setMenu(true)}
            >
              Tools
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <path d="M1.5 3.5 5 7l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            </button>
            <AnimatePresence>
              {menu && (
                <motion.div
                  id={menuId}
                  className="mega"
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.22, ease: EASE }}
                >
                  <div className="mega-cols">
                    {VERBS.map((v) => (
                      <div key={v.id} className="mega-col" data-verb={v.id}>
                        <p className="mega-head">
                          <i aria-hidden="true" />
                          {v.title}
                        </p>
                        <ul>
                          {platesFor(v.id).map((p) => (
                            <li key={p.slug}>
                              <Link href={`/plates/${p.slug}`} className="mega-link">
                                <b>{p.task}</b>
                                <span>{p.title}</span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                  <div className="mega-foot">
                    <span>Every tool runs in your browser. Nothing you open is uploaded.</span>
                    <Link href="/#tools">See all tools</Link>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          {PAGES.map((p) => (
            <Link key={p.href} href={p.href} className="nav-link" aria-current={pathname === p.href || (p.href === '/studio' && pathname.startsWith('/studio/')) ? 'page' : undefined}>
              {p.label}
            </Link>
          ))}
        </nav>

        <div className="header-actions">
          <button
            type="button"
            className="find-btn"
            onClick={() => openPalette()}
            aria-label="Find a tool or plan a job"
            aria-keyshortcuts="Control+K Meta+K"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
              <path d="m15.5 15.5 5 5" stroke="currentColor" strokeWidth="2" />
            </svg>
            <span>Find a tool</span>
            <kbd>{isMac ? '⌘K' : 'Ctrl K'}</kbd>
          </button>
          <Ask />
          {pictureControl}
          <button
            type="button"
            className="menu-toggle"
            aria-label={sheet ? 'Close menu' : 'Open menu'}
            aria-expanded={sheet}
            onClick={() => setSheet((s) => !s)}
          >
            <span />
            <span />
          </button>
        </div>
        <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => choose(e.target.files)} />
      </div>

      {mounted && createPortal(sheetEl, document.body)}
      <CommandPalette />
    </motion.header>
  );
}
