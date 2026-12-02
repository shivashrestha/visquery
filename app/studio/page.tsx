import type { Metadata } from 'next';
import Link from 'next/link';
import { StudioTabs } from '@/components/studio/StudioFrame';
import { pageMeta } from '@/lib/seo';
import { STUDIO_TOOLS } from '@/lib/studio-tools';

export const metadata: Metadata = pageMeta({
  image: 'studio',
  path: '/studio',
  title: 'Studio: precise tools for finishing pictures',
  description:
    'A pro cut-out with a brush, exact colour palettes, crops for every channel, and batches. Exact image maths: the same picture and settings give the same file.',
});

export default function Page() {
  return (
    <div className="studio">
      <header className="studio-head">
        <StudioTabs />
        <h1>Studio</h1>
        <p>
          Finishing tools for pictures you will hand over. The cut-out uses an AI model in your browser and a brush you control;
          everything else is exact image maths: the same picture and settings give the same file, every time.
        </p>
      </header>
      <ul className="studio-cards">
        {STUDIO_TOOLS.map((t) => (
          <li key={t.slug} data-verb={t.verb}>
            <Link href={`/studio/${t.slug}`}>
              <i aria-hidden="true" />
              <h2>{t.title}</h2>
              <p>{t.task}</p>
              <span className="small muted">{t.runs}</span>
            </Link>
          </li>
        ))}
      </ul>
      <section className="studio-notes">
        <div>
          <h2>What runs where</h2>
          <p>
            AI models run only in your browser, on your graphics card when it has WebGPU. The studio server runs no AI: it measures
            colours, resamples pixels and refines edges with published, deterministic methods.
          </p>
        </div>
        <div>
          <h2>What is uploaded</h2>
          <p>
            Nothing, until you allow it for a tool. Then the picture is processed in memory and dropped when the answer is sent.
            Batch results wait on the server for 30 minutes so you can download them, then they are deleted.{' '}
            <Link href="/privacy#studio">Privacy details</Link>
          </p>
        </div>
      </section>
    </div>
  );
}
