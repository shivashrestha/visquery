import RevealText from '@/components/motion/RevealText';

/** Layout for plain reading pages (about, privacy, cookies, credits). */
export default function DocPage({
  title,
  lede,
  updated,
  children,
}: {
  title: string;
  lede: string;
  updated?: string;
  children: React.ReactNode;
}) {
  return (
    <article className="doc">
      <header className="doc-head">
        <RevealText as="h1" text={title} />
        <p className="doc-lede">{lede}</p>
        {updated && <p className="doc-updated">Last updated {updated}</p>}
      </header>
      <div className="doc-body">{children}</div>
    </article>
  );
}
