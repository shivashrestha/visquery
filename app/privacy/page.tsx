import type { Metadata } from 'next';
import Link from 'next/link';
import { pageMeta } from '@/lib/seo';
import DocPage from '@/components/DocPage';

export const metadata: Metadata = pageMeta({
  image: 'site',
  path: '/privacy',
  title: 'Privacy',
  description: 'VisQuery never uploads your pictures unless you allow it for a Studio tool. Here is exactly what stays on your device, what is downloaded and what is sent.',
});

export default function Privacy() {
  return (
    <DocPage
      title="Privacy"
      lede="Your pictures stay on your device unless you allow a Studio tool to send one. VisQuery has no accounts and no database of user content."
      updated="2 December 2026"
    >
      <section>
        <h2>What stays on your device</h2>
        <ul>
          <li>
            <b>Your pictures.</b> Every photo you open in a plate, and in the Pro cut-out unless you choose to refine it on
            the server, is processed by a model running in your browser tab. It is not sent anywhere.
          </li>
          <li>
            <b>Your picture across tools.</b> The last photo you add is kept in your browser’s IndexedDB so each tool can
            open it. Choose <i>Forget it</i>, or the × next to it in the header, to delete it.
          </li>
          <li>
            <b>Model choices.</b> If you ask a tool to remember which model to load, that choice is saved in your
            browser’s local storage. Use <i>Ask me each time</i> in the tool to clear it.
          </li>
          <li>
            <b>Model files.</b> Downloaded weights are cached by your browser so the next visit is fast. Clearing your
            browser’s site data removes them.
          </li>
        </ul>
      </section>
      <section>
        <h2>What is downloaded, and from where</h2>
        <ul>
          <li>The site itself, from Vercel.</li>
          <li>Model weights, from the Hugging Face CDN, only after you choose a model and press Load model.</li>
          <li>The ONNX Runtime engine that runs the models, from the jsDelivr CDN.</li>
          <li>Demo 3D captures in the Splat Gallery, from the Spark project’s site.</li>
        </ul>
        <p>
          These services see a normal web request (your IP address and browser), as with any website. None of them
          receives your pictures.
        </p>
      </section>
      <section>
        <h2>Planning a job</h2>
        <p>
          When you describe a job in <i>Plan a job</i> or the <i>Find a tool</i> box, a quick plan is made in your browser
          from the words you typed. The text is also sent to VisQuery&rsquo;s own server, where an open language model
          (run with Ollama on hardware VisQuery controls, not a third-party AI service) writes a more detailed plan. The
          page says so next to the button before you send anything. Only the words you type are sent, never a picture,
          and VisQuery does not store them.
        </p>
      </section>
      <section id="studio">
        <h2>Studio uploads</h2>
        <p>
          The Studio&rsquo;s exact palette, deliverables, batch and server refinement of cut-outs run on VisQuery&rsquo;s
          own studio server. Nothing is sent until you choose <i>Allow uploads for this tool</i>; that choice is remembered
          per tool in your browser&rsquo;s local storage, and <i>Stop sending</i> turns it off again.
        </p>
        <ul>
          <li>
            <b>Single pictures</b> (palette, deliverables, cut-out refinement) are processed in memory and dropped as soon
            as the answer is sent. They are never written to disk or logged.
          </li>
          <li>
            <b>Batches</b> are kept in the server&rsquo;s memory-backed temporary storage while they run. The pictures are
            deleted when the batch finishes, and the result zip 30 minutes later, or at once when you choose{' '}
            <i>Delete it from the server now</i>.
          </li>
          <li>
            <b>No AI looks at them.</b> The studio server runs only image maths (colour measurement, resampling, edge
            refinement); it has no machine-learning models. Results are stripped of camera data and GPS.
          </li>
        </ul>
      </section>
      <section>
        <h2>Ask</h2>
        <p>
          The <i>Ask</i> panel sends the words you type, the last few messages of the conversation and the address of the
          page you are on to the same language model on VisQuery&rsquo;s server that writes job plans. It never sees a
          picture. The conversation is not stored: it lives in the open page and is gone when you close it.
        </p>
      </section>
      <section>
        <h2>Research Radar</h2>
        <p>
          The list of new papers comes from VisQuery&rsquo;s server, which fetches it from arXiv once a day. Your searches
          on the map run in your browser and are not sent anywhere.
        </p>
      </section>
      <section>
        <h2>Cookies and tracking</h2>
        <p>
          VisQuery sets no cookies and runs no analytics, advertising or tracking scripts. What it keeps in your browser,
          and how to remove it, is listed on the <Link href="/cookies">cookies and storage page</Link>.
        </p>
      </section>
    </DocPage>
  );
}
