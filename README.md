# VisQuery Lab · visquery.com

An atlas of machines that see: interactive plates on modern multimedia AI. Every plate runs a real
model **in the visitor's browser** (WebGPU, with a WASM fallback), so the Lab needs no inference
server and images never leave the visitor's device.

Each plate has four layers:

| Layer | What it holds |
|---|---|
| I. Play | the live tool |
| II. Look inside | the model's internals made visible |
| III. Lineage | the papers it descends from |
| IV. Measure | a small evaluation on the visitor's own inputs |

## Who it is for

**People who work with pictures**: designers, architects, photographers and design or computer-science
students. They want **free AI tools that never upload their work**, and a way to see what a model does
before trusting it. Copy leads with the task in their words ("Remove a background"), then the model.

## How the site works (UX)

1. **Scroll story** (`components/home/Story.tsx`). The hero photo stays pinned as a live halftone
   while four steps scroll past: the introduction, then Read, Create and Explore. Each step re-forms the
   dots, and a rail and a progress bar show where you are. Visitors can drop their own photo in at any point.
2. **Your picture** (`lib/picture.ts`). A photo brought once (home page or any tool) is kept in this
   browser's IndexedDB and is never uploaded. The masthead shows it, every tool tile is reprinted from
   it, and each tool's `<Dropzone>` adds it automatically once the model is ready.
3. **Tools** (`components/home/Tools.tsx`): a task-first grid with a verb filter (sliding pill,
   spring layout re-flow). Hovering a tile knocks its two ink plates out of register.
4. **Start here** (`components/home/Paths.tsx`): three routes of three tools each, one per audience.
5. Motion uses [Motion](https://motion.dev) (`motion/react`): word-mask text reveals
   (`components/motion/RevealText.tsx`), a page fade on every route (`app/template.tsx`), a masthead
   that hides while scrolling down, and a sliding marker in each plate's index. `MotionConfig
   reducedMotion="user"` turns it all off for visitors who ask for less motion.

## Design: registration

VisQuery means *vision query*: you **read**, **create** and **explore** pictures with AI. The identity
borrows from printing, where three ink plates line up ("register") to make one picture.

| Token | Value | Use |
|---|---|---|
| Paper | `#f8f5f1` | page, the v1 parchment (dark theme: v1 ink blue `#0f172a`) |
| Key | `#16171d` | text, rules, the black ink |
| Cyan | `#00a0dc` | **Read** (text-safe accent `#0073a6`) |
| Magenta | `#e6007e` | **Create** (text-safe accent `#c2006a`) |
| Yellow | `#ffdd00` | **Explore** (text-safe accent `#7a6100`) |

- Inks are for fills and marks only; text stays in ink tones. Each plate page sets `data-verb`, which
  switches `--verb` and `--accent` for everything inside it. Status colours (`--ok`, `--warn`,
  `--bad`) are separate and never stand in for a verb.
- Type: **Archivo**, one variable family in two widths. Expanded (`font-stretch: 125%`, weight 820)
  for display, normal width for reading. JetBrains Mono only for code.
- Mark: a printer's registration target (`components/Mark.tsx`, `app/icon.svg`).
- Hero (`components/hero/Field.tsx`, three.js): a photo drawn as a live CMYK halftone, one dot per
  ink per cell, multiplied over the paper (added as light in the dark theme). Clicking a verb in the
  headline moves the same dots. **Read** is the flat photo with a loupe under the pointer.
  **Create** scatters them into Gaussian noise and pulls them back on a cosine diffusion schedule.
  **Explore** sorts them in OKLab colour space; you can drag to turn it. It respects
  `prefers-reduced-motion` and falls back to the plain photo without WebGL.
- Plate pictures (`components/Halftone.tsx`) are two-ink halftones drawn on a canvas at device
  resolution from the sample photos, so they cost no extra bytes.

## Assets (Python)

```bash
pip install pillow
python scripts/build_assets.py
```

This builds `public/hero/*.bin` (the hero point fields: colour, OKLab position and edge strength
for each cell) and `public/og/*.jpg` (halftone link-preview images). The plate-to-photo mapping
lives in `lib/plate-art.json` and is shared by the site and the script. Run it again when a sample
photo or the plate list changes, and commit the output.

## Plates

| No. | Plate | Status | Model |
|---|---|---|---|
| 01 | Embedding Space | live | CLIP ViT-B/32 (`Xenova/clip-vit-base-patch32`), q8 on CPU or fp16/fp32 on WebGPU |
| 02 | Segment and Search | live | SlimSAM (`Xenova/slimsam-77-uniform`) for click-to-mask, CLIP image tower for component search over 10 windows per photo |
| 03 | Photo to 3D | live | Depth Anything V2 small (`onnx-community/depth-anything-v2-small`), relief rendered with three.js (WebGL), PNG and PLY export |
| 04 | Cut Out | live | MODNet (`Xenova/modnet`, Apache-2.0, CPU) and BiRefNet lite (`onnx-community/BiRefNet_lite-ONNX`, MIT, GPU), one worker each; blind A/B preference as the measure |
| 05 | Can You Trust This Caption? | live | SmolVLM-256M (`HuggingFaceTB/SmolVLM-256M-Instruct`) writes, CLIP checks each object word against decoys; measure is a mini POPE (yes/no on present and absent objects, visitor as ground truth) |
| 06 | Splat Gallery | live | Spark (`@sparkjsdev/spark`) renders Gaussian splats in three.js; demo captures streamed from sparkjs.dev, visitors can open their own .spz/.ply/.splat; measure is frame time per capture |
| 07 | Denoising Theater | live | No download: a 5,506-parameter MLP diffusion model written from scratch (`plates/denoising-theater/diffusion.ts`) trains in a worker; measure is sliced Wasserstein distance vs sampling steps, DDIM vs DDPM |
| 08 | Research Radar | live | MiniLM-L6 (`Xenova/all-MiniLM-L6-v2`) embeds a static arXiv snapshot; k-means clusters, semantic search; measure is title-to-abstract retrieval (Recall@1/5, MRR) vs a BM25 baseline |

Plate 04 notes: RMBG-1.4 was skipped for its non-commercial licence. BiRefNet lite is GPU only: on the
CPU its fp32 activations at the fixed 1024 x 1024 input exceed WebAssembly memory, and some GPUs refuse
it (an AMD RDNA2 adapter allows 16 storage buffers per shader stage; one BiRefNet layer needs 17, and
BEN2 failed the same way). The page detects this and continues with MODNet. Keep GPU and CPU models
in separate workers: in one worker, a WebGPU session broke a later WASM session.

Known issue: SAM 2.1 tiny (`onnx-community/sam2.1-hiera-tiny-ONNX`) loads under transformers.js 4.3
but returns degraded masks (predicted IoU around 0.2 on clean clicks, on WebGPU and WASM alike).
Plate 02 uses SlimSAM until that path is fixed upstream; switching back means using `Sam2Model` in the worker and its 1024 by 1024 stretched input.

## Run

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # every route prerenders as static content
```

## Deploy (Vercel)

The existing `visquery.com` Vercel project, with Root Directory = repo root (`./`), framework
Next.js and no env vars. The pages are all static, so the Lab uses no serverless functions.

`next.config.ts` permanently redirects the old v1 routes (`/library`, `/collections`, `/building/*`,
`/journal/*`, `/studio`, `/search`) to `/` so search engines drop them cleanly.

## History

Until November 2026 this repo was **VisQuery v1**, an architecture precedent search engine (FastAPI,
PostgreSQL, FAISS, fine-tuned CLIP, Next.js). That code is archived at the git tag `legacy-v1`:

```bash
git checkout legacy-v1
```

Other projects under `visquery.com` subdomains are separate and are deliberately not linked from here.

## Infrastructure rules

- **Model weights never go through Vercel.** transformers.js streams them from the Hugging Face CDN
  and the browser caches them (second visit: a few seconds). Vercel Hobby includes only 100 GB of
  transfer a month; one fp16 CLIP download is about 290 MB.
- The build also emits ONNX Runtime's 25 MB `.wasm` into `.next/static/media`, but it is never requested:
  transformers.js points `wasmPaths` at jsDelivr, so the runtime loads from the CDN too. Keep it that way
  (do not set `env.backends.onnx.wasm.wasmPaths` to a local path).
- Large static assets for future plates (precomputed embeddings, splats, diffusion trajectories) go
  to a Hugging Face dataset repo or Cloudflare R2, not `public/`.
- `next.config.ts` sends `COOP: same-origin` and `COEP: credentialless`. That makes the page
  cross-origin isolated (multi-threaded WASM) while still allowing cross-origin CDN weights.
- Every plate asks before downloading, shows the size, and remembers the choice in `localStorage`.
- Device tiers (`lib/device.ts`): **A** desktop WebGPU, **B** compressed models, **C** fallbacks.
- The VPS is only for light jobs (for example the Research Radar cron). No inference for the Lab.

## Refresh the Research Radar

`public/radar/papers.json` is a snapshot of the newest arXiv papers in cs.CV, cs.MM, cs.GR and
eess.IV (600 by default, abstracts trimmed to 700 characters, about 570 KB).

```bash
npm run radar      # one arXiv API request, rewrites the snapshot; then commit or redeploy
```

To keep it fresh without a server, run it weekly from a scheduled job (the VPS cron or a CI schedule)
and trigger a Vercel deploy hook afterwards. arXiv metadata is CC0.

## Add a plate

1. Add or flip its entry in `lib/plates.ts` to `status: 'live'`.
2. Create `plates/<slug>/` with a worker (`*.worker.ts`), a message protocol and the client component.
   Load models inside the worker, never on the main thread, and serialise requests there.
   `lib/useModelWorker.ts` turns the worker's id-tagged replies into promises; `components/ModelGate`,
   `Dropzone` and `Timeline` cover the consent step, uploads and the lineage layer.
3. Create `app/plates/<slug>/page.tsx` with `PlateHeader`, `PlateIndex` and the four `Layer`s.
