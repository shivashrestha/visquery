import type { Metadata } from 'next';
import { pageMeta } from '@/lib/seo';
import DocPage from '@/components/DocPage';

export const metadata: Metadata = pageMeta({
  image: 'site',
  path: '/credits',
  title: 'Credits and licences',
  description: 'The open models, libraries and data VisQuery is built on, with their licences.',
});

const MODELS = [
  ['CLIP ViT-B/32', 'OpenAI, via Xenova/clip-vit-base-patch32', 'MIT', 'Sort photos, select and search, check captions'],
  ['SlimSAM', 'Chen et al., via Xenova/slimsam-77-uniform', 'Apache-2.0', 'Select any object'],
  ['Depth Anything V2 Small', 'Yang et al., via onnx-community', 'Apache-2.0', 'Turn a photo into 3D'],
  ['MODNet', 'Ke et al., via Xenova/modnet', 'Apache-2.0', 'Remove a background'],
  ['BiRefNet lite', 'Zheng et al., via onnx-community', 'MIT', 'Remove a background'],
  ['BiRefNet lite 512', 'Zheng et al., via studioludens/birefnet-lite-512', 'MIT', 'Studio: Pro cut-out'],
  ['SmolVLM-256M-Instruct', 'Hugging Face', 'Apache-2.0', 'Check an AI caption'],
  ['all-MiniLM-L6-v2', 'sentence-transformers, via Xenova', 'Apache-2.0', 'Find new vision research'],
];

const LIBS = [
  ['Transformers.js', 'Hugging Face', 'Apache-2.0'],
  ['ONNX Runtime Web', 'Microsoft', 'MIT'],
  ['three.js', 'three.js authors', 'MIT'],
  ['Spark', 'World Labs', 'MIT'],
  ['Motion', 'Motion Division', 'MIT'],
  ['Next.js and React', 'Vercel and Meta', 'MIT'],
  ['Ollama (job planner, on VisQuery’s server)', 'Ollama', 'MIT'],
  ['Hono (VisQuery API)', 'Yusuke Wada and contributors', 'MIT'],
  ['FastAPI (studio server)', 'Sebastián Ramírez and contributors', 'MIT'],
  ['Pillow (studio server)', 'Jeffrey A. Clark and contributors', 'MIT-CMU'],
  ['OpenCV (studio server)', 'OpenCV team', 'Apache-2.0'],
  ['NumPy (studio server)', 'NumPy developers', 'BSD-3-Clause'],
  ['Funnel Display and Funnel Sans', 'NoirBlancRouge', 'SIL Open Font License'],
  ['JetBrains Mono', 'JetBrains', 'SIL Open Font License'],
];

export default function Credits() {
  return (
    <DocPage
      title="Credits and licences"
      lede="VisQuery stands on open models and open-source software. Thank you to everyone who published them."
    >
      <section>
        <h2>Models</h2>
        <div className="doc-table-wrap">
          <table className="doc-table">
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">From</th>
                <th scope="col">Licence</th>
                <th scope="col">Used in</th>
              </tr>
            </thead>
            <tbody>
              {MODELS.map(([name, from, lic, use]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td>{from}</td>
                  <td>{lic}</td>
                  <td>{use}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section>
        <h2>Software and type</h2>
        <div className="doc-table-wrap">
          <table className="doc-table">
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col">By</th>
                <th scope="col">Licence</th>
              </tr>
            </thead>
            <tbody>
              {LIBS.map(([name, by, lic]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td>{by}</td>
                  <td>{lic}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section>
        <h2>Data and media</h2>
        <ul>
          <li>Research Radar uses paper metadata from the arXiv API, released under CC0.</li>
          <li>The Splat Gallery’s demo captures are hosted by the Spark project at sparkjs.dev.</li>
          <li>The sample building photographs come from the VisQuery v1 archive.</li>
        </ul>
      </section>
    </DocPage>
  );
}
