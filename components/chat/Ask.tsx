'use client';

// "Ask": a small help chat about the tools, answered by the model on VisQuery's own Ollama server.
// Only the typed text and the path of the current page are sent; the conversation lives in this
// component's memory and is gone when the page is closed. Answers stream in as they are written.

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AnimatePresence, motion } from 'motion/react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { API_URL, hasApi } from '@/lib/api';
import { PLATES } from '@/lib/plates';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  failed?: boolean;
}

const EASE = [0.22, 1, 0.36, 1] as const;
const SUGGESTIONS = [
  'Which tool gives me exact brand colours from a photo?',
  'How do I get a clean cut-out of a product?',
  'I need this picture for Instagram, a story and a slide.',
];

// Small models sometimes shorten a path (/background-removal, /studio-palette); those still link to
// the right page.
const PLATE_SLUGS = PLATES.map((p) => p.slug).join('|');
const PATH = new RegExp(
  String.raw`(\/(?:studio(?:[/-][a-z-]+)?|plates\/[a-z0-9-]+|privacy|cookies|about|credits|(?:${PLATE_SLUGS})))(?=[\s.,;:)!?]|$)`,
  'g',
);
const fullPath = (p: string) =>
  p.startsWith('/studio-') ? `/studio/${p.slice(8)}` : PLATES.some((x) => `/${x.slug}` === p) ? `/plates${p}` : p;

/** Turn tool paths in an answer (/studio/palette, /plates/...) into links. */
function linkify(text: string, onNavigate: () => void) {
  const parts = text.split(PATH);
  return parts.map((p, i) =>
    i % 2 === 1 ? (
      <Link key={i} href={fullPath(p)} onClick={onNavigate}>
        {fullPath(p)}
      </Link>
    ) : (
      <Fragment key={i}>{p}</Fragment>
    ),
  );
}

export default function Ask() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [streaming, setStreaming] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const pathname = usePathname();

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (open) setTimeout(() => field.current?.focus(), 60);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [messages]);
  useEffect(() => () => abort.current?.abort(), []);

  if (!hasApi) return null;

  const send = async (text: string) => {
    const question = text.trim().slice(0, 1000);
    if (!question || streaming) return;
    const history = [...messages.filter((m) => !m.failed), { role: 'user' as const, content: question }];
    setMessages([...history, { role: 'assistant', content: '' }]);
    setDraft('');
    setStreaming(true);
    const ctrl = new AbortController();
    abort.current = ctrl;
    const update = (content: string, failed = false) =>
      setMessages((ms) => [...ms.slice(0, -1), { role: 'assistant', content, failed }]);
    try {
      const res = await fetch(`${API_URL}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history.slice(-8).map(({ role, content }) => ({ role, content })), page: pathname }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        update(body?.error ?? 'The assistant is unavailable right now.', true);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let answer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        answer += decoder.decode(value, { stream: true });
        // The server reports a failure mid-stream after a NUL character.
        const nul = answer.indexOf('\u0000');
        if (nul >= 0) {
          update(answer.slice(nul + 1).trim(), nul === 0);
          if (nul === 0) return;
          continue;
        }
        update(answer);
      }
      if (!answer.trim()) update('No answer came back. Try asking again.', true);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') update('Could not reach the assistant. Check your connection and try again.', true);
    } finally {
      setStreaming(false);
      abort.current = null;
    }
  };

  const close = () => setOpen(false);

  const panel = (
    <AnimatePresence>
      {open && (
        <motion.aside
          className="ask"
          role="dialog"
          aria-label="Ask about VisQuery"
          initial={{ opacity: 0, x: 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 24 }}
          transition={{ duration: 0.28, ease: EASE }}
        >
          <header className="ask-head">
            <div>
              <b>Ask</b>
              <span className="small muted">Which tool, and how. Answers come from a small model on our own server.</span>
            </div>
            <button type="button" className="ask-close" onClick={close} aria-label="Close">
              ×
            </button>
          </header>
          <div className="ask-list" ref={list} aria-live="polite">
            {messages.length === 0 ? (
              <div className="ask-empty">
                <p className="small muted">Try one of these, or ask your own.</p>
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" className="chip" onClick={() => void send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            ) : (
              messages.map((m, i) => (
                <div key={i} className={`ask-msg ${m.role}`} data-failed={m.failed || undefined}>
                  {m.content ? (
                    m.role === 'assistant' ? linkify(m.content, close) : m.content
                  ) : (
                    <span className="ask-typing" aria-label="Writing">
                      <i />
                      <i />
                      <i />
                    </span>
                  )}
                </div>
              ))
            )}
          </div>
          <form
            className="ask-form"
            onSubmit={(e) => {
              e.preventDefault();
              void send(draft);
            }}
          >
            <textarea
              ref={field}
              className="field"
              rows={2}
              maxLength={1000}
              value={draft}
              placeholder="Ask about a job or a tool"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send(draft);
                }
              }}
            />
            {streaming ? (
              <button type="button" className="btn btn-sm ghost" onClick={() => abort.current?.abort()}>
                Stop
              </button>
            ) : (
              <button type="submit" className="btn btn-sm" disabled={!draft.trim()}>
                Send
              </button>
            )}
          </form>
          <p className="ask-foot small muted">
            It can be wrong about details; the tool pages are the reference. Nothing you type is stored.
          </p>
        </motion.aside>
      )}
    </AnimatePresence>
  );

  return (
    <>
      <button type="button" className="find-btn ask-btn" aria-label="Ask about VisQuery" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        </svg>
        <span>Ask</span>
      </button>
      {mounted && createPortal(panel, document.body)}
    </>
  );
}
