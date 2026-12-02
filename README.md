# VisQuery Lab · visquery.com

An atlas of machines that see: interactive plates on modern multimedia AI. Every plate runs a real
model **in the visitor's browser** (WebGPU, with a WASM fallback), so the Lab needs no inference
server and images never leave the visitor's device. A thin server layer only plans jobs across the
tools and refreshes the research feed (see Server).

Each plate has four layers:

| Layer | What it holds |
|---|---|
| I. Play | the live tool |
| II. Look inside | the model's internals made visible |
| III. Lineage | the papers it descends from |
| IV. Measure | a small evaluation on the visitor's own inputs |

## Who it is for

**Art directors, designers and photographers**, plus architects and design or computer-science
students: people whose work is pictures. They want **free AI tools that never upload their work**, and a
way to see what a model does before trusting it. Copy leads with the task in their words ("Remove a
background"), then the model.

## How the site works (UX)

1. **Scroll story** (`components/home/Story.tsx`). A viewer stays pinned while four steps scroll past:
   the introduction, then Read, Create and Explore. Each step switches the pass on the far side of the
   wipe. Drag across the picture to move the wipe; an info bar reads the pixel under the pointer on both
   sides. Visitors can drop their own photo on it at any point.
2. **Your picture** (`lib/picture.ts`). A photo brought once (home page or any tool) is kept in this
   browser's IndexedDB and is never uploaded. The masthead shows it, every tool tile is redrawn from it,
   and each tool's `<Dropzone>` adds it automatically once the model is ready.
3. **Tools** (`components/home/Tools.tsx`): a task-first grid with a verb filter. Each tile is an
   artboard; hovering or focusing it selects it (pass-coloured frame, corner handles, its pass name)
   and slides the wipe to show more of the pass.
4. **Plan a job** (`components/home/PlanBand.tsx`, and **Find a tool**, `⌘K` / `Ctrl K` / `/`, in
   `components/plan/CommandPalette.tsx`): type a task to jump to a tool, or paste a brief and get the
   tools in order, each with why and what to check. Plans can be copied as Markdown.
5. **Start here** (`components/home/Paths.tsx`): three routes of three tools each, one per audience.
6. Motion uses [Motion](https://motion.dev) (`motion/react`): one entrance (the hero wipe sweeps in),
   word-mask headline reveals, a page fade on every route, a masthead that hides while scrolling down.
   `MotionConfig reducedMotion="user"` turns it all off for visitors who ask for less motion.

## Design: passes

VisQuery means *vision query*: you **read**, **create** and **explore** pictures with AI. The identity
borrows from compositing, where one picture is pulled apart into passes (a matte, depth, an ID matte
with one flat colour per object), and from the designer's canvas: a neutral grey board holding white
artboards. Every picture on the site is shown as the photo and a pass, split by a wipe.

| Token | Light | Dark | Use |
|---|---|---|---|
| Canvas `--bg` | `#e6e6e3` | `#1c1c1d` | the page |
| Artboard `--paper` | `#ffffff` | `#2a2a2c` | panels, the viewer, tool frames |
| Ink `--ink` | `#000000` | `#f4f4f2` | text, primary buttons |
| Matte blue `--matte` | `#5b57ff` | same | **Read**, selection, focus (text-safe `#3d39e6` / `#a3a0ff`) |
| Key green `--key` | `#00b140` | same | **Create** (text-safe `#006b2b` / `#3fd67a`) |
| Marker orange `--marker` | `#ff5b14` | same | **Explore** (text-safe `#a83800` / `#ff8a52`) |

- Pass colours fill marks, tags, wipes and selections; text stays in ink, with the per-verb text-safe
  accent (4.5:1 or better on canvas, artboard and panel in both themes). Each plate page sets
  `data-verb`, which switches `--verb`, `--on-verb` and `--accent` for everything inside it. Status
  colours (`--ok`, `--warn`, `--bad`) never stand in for a verb.
- The transparency checkerboard (`--checker`) marks "nothing here yet": empty frames, drop zones, the
  viewer's backdrop.
- Type: **Funnel Display** (weights 700 to 800, tight tracking) for headlines, **Funnel Sans** for
  reading, JetBrains Mono only for pixel readouts and code. Labels are sentence case.
- Radii follow hierarchy: artboards are square, controls 6 px, panels and menus 12 px, chips round.
- Mark (`components/Mark.tsx`, `app/icon.svg`): a frame split by a wipe, solid picture on the left,
  transparency checker on the right, a matte-blue handle on the wipe.
- Passes (`lib/passes.ts`) are quick previews computed on a canvas with plain image processing
  (k-means segments and palette, Sobel edges, the forward diffusion step, a normal map from
  lightness), so they work on any photo, including the visitor's, and cost no image bytes. Each plate
  picks its pass in `lib/plate-art.json`. The UI says they are previews; the tools run the real models.
- Link previews are rendered at build time with `next/og` (`lib/og.tsx`, `app/**/opengraph-image.tsx`).

## API (Docker, on the VPS)

The tools need no server. `server/` is a small API (Node 24, [Hono](https://hono.dev), one bundled
file, about 40 MB of RAM) for what a static page cannot do. It runs as one container next to Ollama on
the VPS; the site calls it at `NEXT_PUBLIC_API_URL`.

| Route | What it does |
|---|---|
| `POST /plan` | Plans a job from a brief (`{ "brief": "..." }`, at most 800 characters). The Ollama model (`OLLAMA_PLAN_MODEL`, default `gemma4:e2b`) answers through Ollama's JSON-schema `format`, limited to real tool slugs; it writes the order, a short "why" per step and the gaps, and each step's "check" comes from the hand-written hints. On a CPU server that takes 10 to 40 s, so the site shows the keyword plan at once and swaps in the model's plan when it lands. With no Ollama configured, on a timeout, or past 8 plans per address in 10 minutes, the keyword planner in `lib/planner.ts` answers. |
| `POST /chat` | The *Ask* help panel: `{ messages, page }` (last 8 messages, 1,000 characters each, and the page path) to the Ollama model (`OLLAMA_CHAT_MODEL`, default the plan model) with the tool catalogue in its system prompt, streamed back as plain text. 20 questions per address per 10 minutes (`CHAT_LIMIT`). Never sees a picture; nothing is stored. |
| `GET /radar` | The newest 600 arXiv papers for the Research Radar, fetched at most once a day and held in memory. Serves the last good feed, or the snapshot baked into the image, when arXiv fails. |
| `GET /health` | Which of the above is on (`planner: "model" \| "local"`, `model`). |

The prompt and schema live in `server/src/planner.ts`; the tool catalogue the model sees is built from
`lib/plates.ts` and the hints in `lib/planner.ts` (bundled into the API), so a new plate is planned for
as soon as it has a hint entry. Without `NEXT_PUBLIC_API_URL` the site still works fully static: plans
come from the keyword planner in the browser and the radar from its snapshot.

Run it on the VPS (8 GB RAM, 4 cores is plenty: the container is capped at 1 CPU and 256 MB):

```bash
cp server/.env.example server/.env     # fill in OLLAMA_BASE_URL, OLLAMA_API_KEY, ALLOWED_ORIGINS
docker compose up -d --build           # API on 127.0.0.1:8080, healthcheck on /health
```

Put the host's reverse proxy in front with TLS and keep `TRUST_PROXY=1` so the rate limit sees real
addresses. The VPS uses nginx with certbot; save this as `/etc/nginx/sites-available/visquery.conf`,
link it into `sites-enabled`, then run `sudo certbot --nginx -d api.visquery.com` to add the 443 server:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name api.visquery.com;
    server_tokens off;
    client_max_body_size 1m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;            # /chat streams tokens as they arrive
        proxy_read_timeout 180s;        # plans and answers from a CPU model take up to ~2 minutes
        proxy_send_timeout 180s;
    }
}
```

The containers drop every capability and run read-only, but `docker-compose.yml` leaves out
`security_opt: no-new-privileges`: on Docker 29 with Ubuntu 24.04's AppArmor it makes every exec fail
with "operation not permitted", so both containers crash-loop with exit code 255.

If Ollama runs on the same VPS, a 2 to 5B model (`gemma4:e2b`, `qwen2.5:1.5b`) fits beside the API in
8 GB; set `OLLAMA_BASE_URL=http://host.docker.internal:11434` and add
`extra_hosts: ["host.docker.internal:host-gateway"]` to the `api` service.

## Studio (Python, Docker, no models)

`/studio` holds finishing tools for pictures people hand over. The rule: **AI runs only in the
browser; the server runs no model.** `studio/` is a FastAPI service doing exact, deterministic image
maths (NumPy, OpenCV, Pillow). The same upload and settings give the same bytes back, and no model
is loaded at start-up (about 110 MB of RAM when idle).

| Tool | Browser | Studio server |
|---|---|---|
| Pro cut-out (`/studio/cut-out`) | BiRefNet lite 512 (`studioludens/birefnet-lite-512`, MIT; WebGPU fp16 98 MB, else fp32 192 MB, CPU fallback) finds the subject; keep/remove brushes with undo; WebGL2 preview (cut-out, mask view, before/after wipe); full-size PNG/WebP/JPEG export | Optional `POST /cutout/refine`: re-solves the edge band from the photo's colours at full resolution (alpha = (I−B)·(F−B)/\|F−B\|², from nearby sure-subject and sure-background colours) and removes colour spill with blur-fusion foreground estimation (Forte and Pitié 2021) |
| Exact palette (`/studio/palette`) | Shows the strip, table, contrast pairs | `POST /palette`: median cut in CIELAB, k-means, merge below CIEDE2000 4.5; hex, RGB, Lab, CMYK (naive), share, nearest CSS name, WCAG pairs. `POST /palette/swatches`: CSS, JSON, GIMP `.gpl`, Adobe `.ase` |
| Deliverables (`/studio/export`) | Focus point and crop overlays (same `crop_box` maths as the server) | `POST /export`: crops at 1:1, 4:5, 3:2, 16:9, 9:16, 3:1 or original, Lanczos, never upscaled, ICC converted to sRGB, metadata stripped, JPEG/WebP/AVIF/PNG in one zip with `manifest.json` |
| Batch (`/studio/batch`) | For cut-outs, masks are made in the browser first | `POST /batch`, `GET /batch/{id}`, `GET /batch/{id}/download`, `DELETE /batch/{id}`: one queued job at a time, inputs deleted when it finishes, the zip after 30 minutes |

Uploads are opt-in **per tool** (the consent is kept in the browser's local storage), processed in
memory and never written to disk except batch files on a memory-backed tmpfs. Edge refinement works in
row strips, so a 16-megapixel photo peaks at about 600 MB and 15 s on one core; `STUDIO_WORKERS`
(default 2) caps heavy jobs across single requests and batches. Measured on test scenes with a mask
6x smaller than the photo, refinement cuts edge error by 10 to 40 % against plain upsampling.

```bash
cp studio/.env.example studio/.env     # ALLOWED_ORIGINS, TRUST_PROXY
docker compose up -d --build studio    # on 127.0.0.1:8090, healthcheck on /health

# tests (35): colour maths against published CIEDE2000 pairs, palette determinism, .ase layout,
# crop geometry, no upscaling, metadata stripping, edge refinement vs upsampling, the HTTP API
cd studio && python -m venv .venv && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/pytest
```

nginx, next to the API (`/etc/nginx/sites-available/visquery-studio.conf`, then
`sudo certbot --nginx -d studio.visquery.com` once the `studio` DNS record points at the VPS):

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name studio.visquery.com;
    server_tokens off;
    client_max_body_size 210m;          # batch uploads; the service enforces its own per-route limits

    location / {
        proxy_pass http://127.0.0.1:8090;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_request_buffering off;
        proxy_read_timeout 300s;        # a 16 MP cut-out refine takes ~15 s; batches stream back as a zip
        proxy_send_timeout 300s;
    }
}
```

Point the site at it with `NEXT_PUBLIC_STUDIO_URL`. Without it the Studio pages still load, the
browser cut-out works, and the server tools say the service is not set up.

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
npm run build      # every page prerenders

cd server && npm install && npm run dev   # the API on http://localhost:8080 (reads server/.env)
docker compose up -d --build studio       # the studio on http://localhost:8090 (reads studio/.env)
```

Point the site at them in `.env.local`:

```
NEXT_PUBLIC_API_URL=http://localhost:8080
NEXT_PUBLIC_STUDIO_URL=http://localhost:8090
```

## Deploy (Vercel)

The existing `visquery.com` Vercel project, with Root Directory = repo root (`./`), framework
Next.js. Every page is static; Vercel runs no functions for the site. The API is the Docker service
above, on the VPS.

| Env var (Vercel) | Needed? | Effect |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | optional | The API's address, e.g. `https://api.visquery.com`. Turns on model-written plans, the Ask panel and the live research feed. Read at build time, so redeploy after changing it. |
| `NEXT_PUBLIC_STUDIO_URL` | optional | The studio service's address, e.g. `https://studio.visquery.com`. Turns on the Studio's server tools (palette, deliverables, batch, cut-out refinement). |

`next.config.ts` permanently redirects the old v1 routes (`/library`, `/collections`, `/building/*`,
`/journal/*`, `/search`) to `/` so search engines drop them cleanly. `/studio` was a v1 route too; it
is the Studio again now.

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
- The VPS is only for light jobs. No model inference on the VPS: the API only forwards text to Ollama,
  and the studio service loads no model (image maths only). GPU work stays in the browser (WebGPU, WebGL2).

## Refresh the Research Radar

The API's `GET /radar` serves the live list (refetched daily). `public/radar/papers.json` is the fallback
snapshot of the newest arXiv papers in cs.CV, cs.MM, cs.GR and eess.IV (600 by default, abstracts
trimmed to 700 characters, about 570 KB).

```bash
npm run radar      # one arXiv API request, rewrites the snapshot; then commit or redeploy
```

Refresh the snapshot now and then so the fallback is not stale. arXiv metadata is CC0.

## Add a plate

1. Add or flip its entry in `lib/plates.ts` to `status: 'live'`, give it a sample, focus and pass in
   `lib/plate-art.json`, and a hint (keywords, why, check, limits) in `lib/planner.ts` so jobs can be planned with it.
2. Create `plates/<slug>/` with a worker (`*.worker.ts`), a message protocol and the client component.
   Load models inside the worker, never on the main thread, and serialise requests there.
   `lib/useModelWorker.ts` turns the worker's id-tagged replies into promises; `components/ModelGate`,
   `Dropzone` and `Timeline` cover the consent step, uploads and the lineage layer.
3. Create `app/plates/<slug>/page.tsx` with `PlateHeader`, `PlateIndex` and the four `Layer`s.
