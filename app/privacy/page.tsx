import type { Metadata } from 'next';
import DocPage from '@/components/DocPage';

export const metadata: Metadata = {
  title: 'Privacy',
  description: 'VisQuery never uploads your pictures. Here is exactly what stays on your device and what is downloaded.',
};

export default function Privacy() {
  return (
    <DocPage
      title="Privacy"
      lede="Your pictures never leave your device. VisQuery has no accounts, no upload endpoint and no database of user content."
      updated="30 November 2026"
    >
      <section>
        <h2>What stays on your device</h2>
        <ul>
          <li>
            <b>Your pictures.</b> Every photo you open is processed by a model running in your browser tab. It is never
            sent anywhere.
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
        <h2>Cookies and tracking</h2>
        <p>VisQuery sets no cookies and runs no advertising or tracking scripts.</p>
      </section>
    </DocPage>
  );
}
