import type { Metadata } from 'next';
import { pageMeta } from '@/lib/seo';
import Link from 'next/link';
import DocPage from '@/components/DocPage';
import { PLATES } from '@/lib/plates';

export const metadata: Metadata = pageMeta({
  image: 'site',
  path: '/about',
  title: 'About',
  description: 'What VisQuery is, who it is for, and how its AI tools run entirely in your browser.',
});

export default function About() {
  return (
    <DocPage
      title="About VisQuery"
      lede="VisQuery is a set of free AI tools for pictures, built for people who work with them: designers, architects, photographers and students."
    >
      <section>
        <h2>What it does</h2>
        <p>
          Each tool does one job with a picture: remove a background, estimate depth and turn a photo into 3D, select an
          object and find similar ones, check whether an AI caption is true, and more. There are {PLATES.length} tools
          today, grouped by what they do with a picture: <b>read</b> it, <b>create</b> from it, or <b>explore</b> it.
        </p>
      </section>
      <section>
        <h2>Why it runs on your device</h2>
        <p>
          Every model runs inside your browser, on your graphics card when it can (WebGPU) and on your processor when it
          cannot (WebAssembly). Your pictures are never sent to a server, so you can use client work, unpublished
          drawings or personal photos without asking anyone’s permission. It also means VisQuery costs nothing to use
          and needs no account.
        </p>
      </section>
      <section>
        <h2>Why each tool explains itself</h2>
        <p>
          A model you cannot inspect is a model you cannot trust. So every tool opens in four layers: the tool itself, a
          look inside the model, the research it comes from, and a small test you can run on your own pictures to see
          how often it gets things right. Use only the first layer if you just need the result.
        </p>
      </section>
      <section>
        <h2>How it is built</h2>
        <p>
          VisQuery is built from three things: published research, AI agents and an AI engineer. Every tool starts from a
          paper and an open model, credited on its own page. AI coding agents do much of the building, and an AI
          engineer in Paris decides what to make, checks the results and measures each model before it ships. It started
          as a search engine for architectural precedents and became this collection of tools.
        </p>
      </section>
      <section>
        <h2>Read more</h2>
        <ul>
          <li>
            <Link href="/privacy">Privacy</Link>: what stays on your device, and the few things that are downloaded.
          </li>
          <li>
            <Link href="/credits">Credits and licences</Link>: the open models and libraries VisQuery is built on.
          </li>
        </ul>
      </section>
    </DocPage>
  );
}
