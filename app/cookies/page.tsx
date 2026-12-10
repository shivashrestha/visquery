import type { Metadata } from 'next';
import Link from 'next/link';
import { pageMeta } from '@/lib/seo';
import DocPage from '@/components/DocPage';

export const metadata: Metadata = pageMeta({
  image: 'site',
  path: '/cookies',
  title: 'Cookies and storage',
  description: 'VisQuery sets no cookies and runs no tracking. Here is the short list of things it keeps in your browser, why, and how to remove them.',
});

const STORED: { name: string; where: string; why: string; kept: string }[] = [
  {
    name: 'visquery › picture',
    where: 'IndexedDB',
    why: 'The last photo you added, so every tool can open it without asking again. It never leaves your device.',
    kept: 'Until you choose Forget it, or the × next to it in the header.',
  },
  {
    name: 'lab:matte:variant, lab:clip:variant, lab:vlm:variant, lab:depth:variant, lab:seg:variant, lab:radar:variant',
    where: 'Local storage',
    why: 'Which model a tool should load, saved when you load one with Remember my choice on this device ticked (it is by default).',
    kept: 'Until you choose Ask me each time in that tool.',
  },
  {
    name: 'studio:upload:cut-out, studio:upload:palette, studio:upload:export, studio:upload:batch',
    where: 'Local storage',
    why: 'That you allowed a Studio tool to send pictures to VisQuery’s server. Without it, the tool asks again on every visit.',
    kept: 'Until you choose Stop sending in that tool.',
  },
  {
    name: 'site:notice:storage',
    where: 'Local storage',
    why: 'That you closed the note about cookies, so it is not shown again.',
    kept: 'Until you clear this site’s data.',
  },
  {
    name: 'transformers-cache',
    where: 'Cache storage',
    why: 'Model files you chose to download, so the next visit does not download them again. They can be hundreds of megabytes.',
    kept: 'Until you clear this site’s data, or your browser frees space.',
  },
];

export default function Cookies() {
  return (
    <DocPage
      title="Cookies and storage"
      lede="VisQuery sets no cookies and runs no analytics, advertising or tracking. Its tools run on your device, and it keeps a few things in your browser, each because you asked for it."
      updated="2 December 2026"
    >
      <section>
        <h2>No cookies</h2>
        <p>
          No page on visquery.com, and neither of VisQuery&rsquo;s servers, sets a cookie. There are no analytics, no
          advertising, no social buttons and no embedded content from other sites that could set their own. That is why
          there is no cookie banner: there is nothing to accept or refuse.
        </p>
      </section>
      <section>
        <h2>Your device does the work</h2>
        <p>
          The tools run AI models in your browser, on your device&rsquo;s graphics chip (WebGPU) or processor. Your
          pictures and the model&rsquo;s working data stay in the tab&rsquo;s memory and are gone when you close it.
        </p>
        <p>
          To offer models your device can run, the site checks once per visit whether WebGPU is available, roughly how
          much memory and how many processor cores the device has, and the name of its graphics chip. That check runs in
          your browser and its result is never sent anywhere.
        </p>
        <p>
          A model is downloaded only after you choose it and press <i>Load model</i>; the tool shows its size first.
          Your browser then keeps the files (see <code>transformers-cache</code> below) so the next visit does not
          download them again.
        </p>
      </section>
      <section>
        <h2>What is kept in your browser</h2>
        <p>
          Some tools save small things in your browser&rsquo;s own storage. Nothing here identifies you, and none of it is
          ever read by VisQuery&rsquo;s servers or anyone else. Each item exists only because you used the feature it
          serves.
        </p>
        <div className="doc-table-wrap">
          <table className="doc-table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Kept in</th>
                <th scope="col">Why</th>
                <th scope="col">How long</th>
              </tr>
            </thead>
            <tbody>
              {STORED.map((s) => (
                <tr key={s.name}>
                  <th scope="row">
                    <code>{s.name}</code>
                  </th>
                  <td>{s.where}</td>
                  <td>{s.why}</td>
                  <td>{s.kept}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          Your browser also keeps its usual cache of the site&rsquo;s own files and of the ONNX Runtime engine downloaded
          from jsDelivr, as it does for any website.
        </p>
      </section>
      <section>
        <h2>Why no consent is asked</h2>
        <p>
          European rules (the ePrivacy Directive, applied in France by the CNIL) require consent before a site stores or
          reads information on your device, except when it is strictly necessary for a service you explicitly asked for.
          Everything on this page falls under that exception, including the model cache and the device check: each is
          used only to run the tool you chose, never to measure audiences, profile or recognise you, and nothing is
          shared.
        </p>
        <p>If VisQuery ever adds anything that needs your consent, it will ask first and update this page.</p>
      </section>
      <section>
        <h2>How to remove it</h2>
        <ul>
          <li>Use the controls named in the table, inside each tool.</li>
          <li>
            Or remove all of it at once by clearing the site data for visquery.com in your browser&rsquo;s settings. The
            tools keep working; they will ask again and download models again when needed.
          </li>
          <li>In a private or incognito window, all of it is removed when you close the window.</li>
        </ul>
      </section>
      <section>
        <h2>More</h2>
        <p>
          What is sent to VisQuery&rsquo;s servers, and what is never sent, is set out in the{' '}
          <Link href="/privacy">privacy page</Link>.
        </p>
      </section>
    </DocPage>
  );
}
