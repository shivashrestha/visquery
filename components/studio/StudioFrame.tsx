'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { STUDIO_TOOLS, hasStudio, useUploadConsent, type StudioTool } from '@/lib/studio';

/** Page frame for every Studio tool: tool tabs, title, one-line lede, then the workbench. */
export default function StudioFrame({
  tool,
  title,
  lede,
  children,
}: {
  tool: StudioTool;
  title: string;
  lede: string;
  children: React.ReactNode;
}) {
  const verb = STUDIO_TOOLS.find((t) => t.slug === tool)!.verb;
  return (
    <div className="studio" data-verb={verb}>
      <header className="studio-head">
        <StudioTabs />
        <h1>{title}</h1>
        <p>{lede}</p>
      </header>
      {children}
    </div>
  );
}

export function StudioTabs() {
  const path = usePathname();
  return (
    <nav className="studio-tabs" aria-label="Studio tools">
      <Link href="/studio" aria-current={path === '/studio' ? 'page' : undefined}>
        Studio
      </Link>
      {STUDIO_TOOLS.map((t) => (
        <Link key={t.slug} href={`/studio/${t.slug}`} data-verb={t.verb} aria-current={path === `/studio/${t.slug}` ? 'page' : undefined}>
          <i aria-hidden="true" />
          {t.title}
        </Link>
      ))}
    </nav>
  );
}

/**
 * The opt-in for sending pictures to the studio server, per tool. Off: a card that says exactly
 * what happens to the picture, with one button to allow it. On: a single line to turn it off.
 */
export function UploadConsent({ tool, what }: { tool: StudioTool; what: string }) {
  const [on, set] = useUploadConsent(tool);
  if (!hasStudio) {
    return (
      <div className="consent consent-off" role="note">
        <b>The studio server is not set up on this copy of the site.</b>
        <span>Set NEXT_PUBLIC_STUDIO_URL to the studio service to use this tool.</span>
      </div>
    );
  }
  if (on) {
    return (
      <p className="consent-on">
        <span className="consent-dot" aria-hidden="true" />
        <span>Pictures you choose here are sent to the studio server.</span>
        <button type="button" className="link-btn" onClick={() => set(false)}>
          Stop sending
        </button>
      </p>
    );
  }
  return (
    <div className="consent" role="group" aria-label="Allow uploads for this tool">
      <b>This tool runs on VisQuery&rsquo;s studio server.</b>
      <span>
        {what} The picture is processed in memory and dropped as soon as the answer is sent: it is never saved, logged or used
        for anything else, and no AI model looks at it.
      </span>
      <div className="row">
        <button type="button" className="btn btn-sm" onClick={() => set(true)}>
          Allow uploads for this tool
        </button>
        <Link href="/privacy#studio" className="small">
          Privacy details
        </Link>
      </div>
    </div>
  );
}
