import type { SearchRequest, SearchResponse, Building, FeedbackRequest, UploadResponse, ArchitecturalArtifacts, EphemeralAnalysis, SearchResultItem } from './types';

// Nginx default client_max_body_size is 1 MB. Compress before upload to stay safe.
const UPLOAD_MAX_BYTES = 900 * 1024; // 900 KB target
const UPLOAD_MAX_DIM = 1024;

async function compressForUpload(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width: w, height: h } = img;
      if (Math.max(w, h) > UPLOAD_MAX_DIM) {
        const scale = UPLOAD_MAX_DIM / Math.max(w, h);
        w = Math.round(w * scale);
        h = Math.round(h * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0, w, h);

      let quality = 0.85;
      const attempt = () => {
        canvas.toBlob(
          (blob) => {
            if (!blob) { reject(new Error('Canvas toBlob failed')); return; }
            if (blob.size <= UPLOAD_MAX_BYTES || quality <= 0.4) {
              resolve(blob);
            } else {
              quality = Math.max(quality - 0.1, 0.4);
              attempt();
            }
          },
          'image/jpeg',
          quality,
        );
      };
      attempt();
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image load failed')); };
    img.src = url;
  });
}

export async function searchByImage(file: File): Promise<SearchResponse> {
  const blob = await compressForUpload(file);
  const formData = new FormData();
  formData.append('file', blob, 'query.jpg');
  const res = await fetch('/api/search-by-image', {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Image search failed (${res.status}): ${text}`);
  }
  return res.json() as Promise<SearchResponse>;
}

const BACKEND_URL =
  process.env.NEXT_PUBLIC_BACKEND_URL ?? 'http://localhost:8000';

export function getImageUrl(imageId: string): string {
  return `${BACKEND_URL}/api/images/${imageId}/raw`;
}

export async function search(req: SearchRequest): Promise<SearchResponse> {
  const res = await fetch('/api/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Search failed (${res.status}): ${text}`);
  }
  return res.json() as Promise<SearchResponse>;
}

/** Fetch a single image, shaped as a search result — used to rehydrate a
 *  deep-linked detail view (?view=detail&id=...) without a prior search. */
export async function getImageById(imageId: string): Promise<SearchResultItem | null> {
  const res = await fetch(`/api/images?image_id=${encodeURIComponent(imageId)}&limit=1`, {
    cache: 'no-store',
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { results: SearchResultItem[] };
  return data.results[0] ?? null;
}

export async function getBuilding(id: string): Promise<Building> {
  const res = await fetch(`${BACKEND_URL}/api/buildings/${id}`);
  if (!res.ok) {
    throw new Error(`Building not found (${res.status})`);
  }
  return res.json() as Promise<Building>;
}

export async function submitFeedback(req: FeedbackRequest): Promise<void> {
  const payload = {
    query_text: req.query,
    result_image_id: req.image_id,
    rating: req.rating === 'up' ? 1 : -1,
    reason: req.reason ?? null,
    session_id: 'web-ui',
  };
  const res = await fetch('/api/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`Feedback failed (${res.status})`);
  }
}

export async function uploadImage(file: File): Promise<UploadResponse> {
  const formData = new FormData();
  formData.append('file', file);
  const res = await fetch(`${BACKEND_URL}/api/images/upload`, {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) {
    throw new Error(`Image upload failed (${res.status})`);
  }
  return (await res.json()) as UploadResponse;
}

export async function getImageStatus(imageId: string): Promise<{ ingest_status: string; metadata_ready: boolean }> {
  const res = await fetch(`${BACKEND_URL}/api/images/${imageId}/status`);
  if (!res.ok) {
    throw new Error(`Image status failed (${res.status})`);
  }
  return res.json() as Promise<{ ingest_status: string; metadata_ready: boolean }>;
}

export interface LibraryResponse {
  results: import('./types').SearchResultItem[];
  total: number;
  skip: number;
  limit: number;
}

export async function listImages(
  skip = 0,
  limit = 40,
  sort: 'created_at_desc' | 'created_at_asc' | 'year_desc' | 'year_asc' = 'created_at_desc',
  apiEndpoint = '/api/images',
): Promise<LibraryResponse> {
  const params = new URLSearchParams({ skip: String(skip), limit: String(limit), sort });
  const res = await fetch(`${apiEndpoint}?${params.toString()}`);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Library fetch failed (${res.status}): ${text}`);
  }
  return res.json() as Promise<LibraryResponse>;
}

export async function getArtifacts(imageId: string): Promise<{ artifacts: ArchitecturalArtifacts; generated: boolean }> {
  const res = await fetch(`/api/images/${imageId}/artifacts`);
  if (!res.ok) {
    throw new Error(`Artifacts fetch failed (${res.status})`);
  }
  return res.json() as Promise<{ artifacts: ArchitecturalArtifacts; generated: boolean }>;
}

export async function analyzeEphemeral(file: File): Promise<EphemeralAnalysis> {
  const blob = await compressForUpload(file);
  const formData = new FormData();
  formData.append('file', blob, 'image.jpg');
  const res = await fetch('/api/images/analyze-ephemeral', {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) {
    throw new Error(`Ephemeral analysis failed (${res.status})`);
  }
  const data = (await res.json()) as { analysis: EphemeralAnalysis };
  return data.analysis;
}

export async function chatEphemeral(artifacts: EphemeralAnalysis, message: string): Promise<string> {
  const res = await fetch('/api/images/chat-ephemeral', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artifacts, message }),
  });
  if (!res.ok) {
    throw new Error(`Ephemeral chat failed (${res.status})`);
  }
  const data = (await res.json()) as { answer: string };
  return data.answer;
}

export interface FacetValue { value: string; count: number; }
export interface FacetsResponse {
  style: FacetValue[];
  building_type: FacetValue[];
  material: FacetValue[];
  color: FacetValue[];
}

export async function getFacets(): Promise<FacetsResponse> {
  const res = await fetch('/api/facets');
  if (!res.ok) throw new Error(`Facets failed (${res.status})`);
  return res.json() as Promise<FacetsResponse>;
}

export async function getSimilarImages(imageId: string, k = 6): Promise<SearchResponse> {
  const res = await fetch(`/api/images/${imageId}/similar?k=${k}`);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Similar images failed (${res.status}): ${text}`);
  }
  return res.json() as Promise<SearchResponse>;
}

export type SegmentModel = 'fastsam';

export interface SegmentObject {
  id: number;
  confidence: number;
  bbox: [number, number, number, number]; // [x1,y1,x2,y2] normalised 0–1
  area_ratio: number;
  color: [number, number, number];        // [R, G, B]
  class_name: string | null;             // null = class-agnostic (FastSAM)
  crop_data_url: string;
}

export interface SegmentResponse {
  segments: SegmentObject[];
  annotated_data_url: string;
  image_width: number;
  image_height: number;
  model_used: string;
}

export async function segmentImage(imageId: string, model: SegmentModel = 'fastsam'): Promise<SegmentResponse> {
  const res = await fetch(`/api/images/${imageId}/segment?model=${model}`, { method: 'POST' });
  if (!res.ok) {
    if (res.status === 413) throw new Error('Image too large to segment.');
    const text = await res.text();
    throw new Error(`Segmentation failed (${res.status}): ${text}`);
  }
  return res.json() as Promise<SegmentResponse>;
}

/** Downscale an image URL to a JPEG blob with longest side <= maxSide. Avoids nginx 413 on big uploads. */
async function imageUrlToScaledBlob(imageUrl: string, maxSide = 1280): Promise<Blob> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    if (/^https?:/i.test(imageUrl)) el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not load image for segmentation'));
    el.src = imageUrl;
  });
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => b ? resolve(b) : reject(new Error('Canvas toBlob failed')), 'image/jpeg', 0.88),
  );
}

export async function segmentImageFromUrl(imageUrl: string, model: SegmentModel = 'fastsam'): Promise<SegmentResponse> {
  const blob = await imageUrlToScaledBlob(imageUrl);
  const form = new FormData();
  form.append('file', blob, 'image.jpg');
  const res = await fetch(`/api/images/segment-upload?model=${model}`, { method: 'POST', body: form });
  if (!res.ok) {
    if (res.status === 413) throw new Error('Image too large to segment.');
    const text = await res.text();
    throw new Error(`Segmentation failed (${res.status}): ${text}`);
  }
  return res.json() as Promise<SegmentResponse>;
}

// ── Component-level segment search ───────────────────────────────────────────
export interface SegmentSearchSegment {
  id: string;
  label: string | null;
  bbox: [number, number, number, number]; // [x, y, w, h] normalised 0–1
  mask_area_ratio: number;
  crop_url: string;
}

export type SegmentSearchResultItem = import('./types').SearchResultItem & {
  segment?: SegmentSearchSegment;
};

export interface SegmentSearchResponse {
  results: SegmentSearchResultItem[];
  query: { label: string | null; crop_url: string | null };
}

/** Resize a data URL to fit within maxPx on longest side, returning a JPEG blob. */
async function resizeCropBlob(dataUrl: string, maxPx = 224): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
      canvas.toBlob((b) => b ? resolve(b) : reject(new Error('Canvas toBlob failed')), 'image/jpeg', 0.88);
    };
    img.onerror = () => reject(new Error('Image load failed'));
    img.src = dataUrl;
  });
}

/** Search similar components from a crop data URL (panel "Find similar"). */
export async function searchBySegmentCrop(
  cropDataUrl: string,
  k = 12,
  excludeImageId?: string,
): Promise<SegmentSearchResponse> {
  const blob = await resizeCropBlob(cropDataUrl, 512);
  const form = new FormData();
  form.append('file', blob, 'crop.jpg');
  if (excludeImageId) form.append('exclude_image_id', excludeImageId);
  const res = await fetch(`/api/search/by-segment?k=${k}`, { method: 'POST', body: form });
  if (!res.ok) {
    const text = await res.text();
    if (res.status === 413) throw new Error('Segment crop too large to search — try a smaller region.');
    throw new Error(`Segment search failed (${res.status}): ${text}`);
  }
  return res.json() as Promise<SegmentSearchResponse>;
}

export class SegmentNotIndexedError extends Error {
  constructor() { super('Segments not indexed for this image'); }
}

/** Search similar components from an already-indexed segment reference. */
export async function searchBySegmentRef(
  imageId: string,
  segmentIndex: number,
  k = 12,
): Promise<SegmentSearchResponse> {
  const form = new FormData();
  form.append('image_id', imageId);
  form.append('segment_index', String(segmentIndex));
  const res = await fetch(`/api/search/by-segment?k=${k}`, { method: 'POST', body: form });
  if (!res.ok) {
    if (res.status === 404) throw new SegmentNotIndexedError();
    const text = await res.text();
    throw new Error(`Segment search failed (${res.status}): ${text}`);
  }
  return res.json() as Promise<SegmentSearchResponse>;
}

// ── Precedent reports ─────────────────────────────────────────────────────────
export interface ReportSection {
  heading: string;
  body_md: string;
  image_refs: number[];
}

export interface ReportImageEntry {
  ref: number;
  image_id: string | null;
  title: string;
  image_url: string | null;
}

export interface PrecedentReport {
  report_id: string;
  cached: boolean;
  sections: ReportSection[];
  images: ReportImageEntry[];
  focus: string | null;
  generated_at: string;
}

export type ReportFocus = 'materials' | 'structure' | 'typology' | 'climate';

export async function imageUrlToDataUrl(url: string): Promise<string | null> {
  if (!url) return null;
  if (url.startsWith('data:')) return url;
  if (!url.startsWith('blob:')) return null;
  try {
    const blob = await (await fetch(url)).blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/**
 * Generate a precedent report from one or more result items.
 * Stored images go first, ephemeral (tryout) items after — IMG-n refs follow
 * that order, so callers should map refs against the returned `images` list.
 */
export async function generatePrecedentReport(
  items: import('./types').SearchResultItem[],
  focus?: ReportFocus,
): Promise<PrecedentReport> {
  const stored = items.filter((i) => !i.ephemeral_artifacts && !i.image_id.startsWith('ephemeral-'));
  const ephemeral = items.filter((i) => i.ephemeral_artifacts || i.image_id.startsWith('ephemeral-'));
  const ephemeralItems = await Promise.all(
    ephemeral.map(async (i) => ({
      analysis: i.ephemeral_artifacts ?? {},
      image_data_url: await imageUrlToDataUrl(i.image_url),
      title: i.metadata.name ?? i.source.title ?? i.image_metadata?.title ?? i.ephemeral_artifacts?.title ?? null,
    })),
  );
  const res = await fetch('/api/reports/precedent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      image_ids: stored.map((i) => i.image_id),
      ephemeral_items: ephemeralItems,
      focus: focus ?? null,
    }),
  });
  if (!res.ok) {
    if (res.status === 413) throw new Error('Image too large to generate a report.');
    const text = await res.text();
    throw new Error(`Report generation failed (${res.status}): ${text}`);
  }
  return res.json() as Promise<PrecedentReport>;
}

export function reportPdfUrl(reportId: string): string {
  return `/api/reports/${reportId}/pdf`;
}

/**
 * Generate a single-image precedent report using all available item metadata.
 * Uses a dedicated backend endpoint with a deep single-image analysis prompt.
 * Falls back to the multi-image path for ephemeral items.
 */
export async function generateSinglePrecedentReport(
  item: import('./types').SearchResultItem,
  focus?: ReportFocus,
): Promise<PrecedentReport> {
  const meta = item.metadata;
  const imeta = item.image_metadata ?? {};

  const locationParts = [meta.location_city, meta.location_country].filter(Boolean);
  const ctx: Record<string, unknown> = {};

  const title =
    (meta as Record<string, unknown>).name as string | undefined ||
    item.source.title ||
    meta.architect ||
    (imeta.title as string | undefined) ||
    '';
  if (title) ctx.title = title;
  if (meta.architect) ctx.architect = meta.architect;
  if (meta.year_built) ctx.year_built = meta.year_built;
  if (locationParts.length) ctx.location = locationParts.join(', ');
  if ((meta.typology?.length ?? 0) > 0) ctx.building_type = meta.typology![0].replace(/_/g, ' ');
  if ((meta.materials?.length ?? 0) > 0) ctx.materials = meta.materials;
  if (meta.structural_system) ctx.structural_system = meta.structural_system.replace(/_/g, ' ');
  if (meta.climate_zone) ctx.climate_zone = meta.climate_zone.replace(/_/g, ' ');

  const description = meta.description || item.explanation || '';
  if (description) ctx.description = description;
  if (item.explanation && item.explanation !== description) ctx.explanation = item.explanation;

  const styleClassified = typeof imeta.architecture_style_classified === 'string'
    ? imeta.architecture_style_classified : '';
  if (styleClassified) ctx.style_classified = styleClassified;

  const styleTop = Array.isArray(imeta.architecture_style_top) ? imeta.architecture_style_top : [];
  if (styleTop.length) ctx.style_top = styleTop;

  const rawText = typeof imeta.raw_text === 'string' ? imeta.raw_text : '';
  if (rawText) ctx.raw_text = rawText;

  if ((item.tags?.length ?? 0) > 0) ctx.tags = item.tags;
  if (item.source.photographer) ctx.photographer = item.source.photographer;

  const res = await fetch('/api/reports/single', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image_id: item.image_id, metadata_context: ctx, focus: focus ?? null }),
  });
  if (!res.ok) {
    if (res.status === 413) throw new Error('Image too large to generate a report.');
    const text = await res.text();
    throw new Error(`Report generation failed (${res.status}): ${text}`);
  }
  return res.json() as Promise<PrecedentReport>;
}

// ── Ask the Archive — RAG chat over ingested documents ───────────────────────
export interface ArchiveSource {
  source_id: string;
  title: string;
  file_type: string;
  page_count: number | null;
  chunk_count: number;
  index_status: 'queued' | 'indexing' | 'ready' | 'failed';
  index_error: string | null;
  summary: string | null;
}

export interface ArchiveStatus {
  has_documents: boolean;
  document_count: number;
  sources: ArchiveSource[];
}

export interface ArchiveCitation {
  source_id: string;
  title: string;
  page: number;
  snippet: string;
}

export interface ArchiveChatResponse {
  answer: string;
  citations: ArchiveCitation[];
}

/** Studio-gated: returns null for anonymous users (401) or any error. */
export async function getArchiveStatus(): Promise<ArchiveStatus | null> {
  try {
    const res = await fetch('/api/archive/status', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as ArchiveStatus;
  } catch {
    return null;
  }
}

export async function chatArchive(
  message: string,
  history: { who: 'user' | 'ai'; text: string }[] = [],
  sourceIds?: string[],
): Promise<ArchiveChatResponse> {
  const res = await fetch('/api/archive/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message,
      history,
      source_ids: sourceIds && sourceIds.length > 0 ? sourceIds : null,
    }),
  });
  if (!res.ok) {
    throw new Error(`Archive chat failed (${res.status})`);
  }
  return (await res.json()) as ArchiveChatResponse;
}

export async function deleteArchiveSource(sourceId: string): Promise<void> {
  const res = await fetch(`/api/archive/sources/${encodeURIComponent(sourceId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(`Document delete failed (${res.status})`);
  }
}

// ── Collections (boards/lightboxes) ──────────────────────────────────────────
export interface CollectionSummary {
  id: string;
  name: string;
  description: string | null;
  item_count: number;
  cover_image_id: string | null;
  created_at: string | null;
}

export interface CollectionDetail {
  id: string;
  name: string;
  description: string | null;
  created_at: string | null;
  items: import('./types').SearchResultItem[];
}

export async function listCollections(): Promise<CollectionSummary[]> {
  const res = await fetch('/api/studio/collections', { cache: 'no-store' });
  if (!res.ok) throw new Error(`Collections fetch failed (${res.status})`);
  const data = (await res.json()) as { collections: CollectionSummary[] };
  return data.collections;
}

export async function createCollection(name: string, description?: string): Promise<CollectionSummary> {
  const res = await fetch('/api/studio/collections', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, description: description ?? null }),
  });
  if (!res.ok) throw new Error(`Collection create failed (${res.status})`);
  return res.json() as Promise<CollectionSummary>;
}

export async function deleteCollection(id: string): Promise<void> {
  const res = await fetch(`/api/studio/collections/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Collection delete failed (${res.status})`);
}

export async function getCollection(id: string): Promise<CollectionDetail> {
  const res = await fetch(`/api/studio/collections/${encodeURIComponent(id)}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Collection fetch failed (${res.status})`);
  return res.json() as Promise<CollectionDetail>;
}

export async function addToCollection(collectionId: string, imageId: string): Promise<void> {
  const res = await fetch(`/api/studio/collections/${encodeURIComponent(collectionId)}/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image_id: imageId }),
  });
  if (!res.ok) throw new Error(`Add to collection failed (${res.status})`);
}

export async function removeFromCollection(collectionId: string, imageId: string): Promise<void> {
  const res = await fetch(
    `/api/studio/collections/${encodeURIComponent(collectionId)}/items/${encodeURIComponent(imageId)}`,
    { method: 'DELETE' },
  );
  if (!res.ok) throw new Error(`Remove from collection failed (${res.status})`);
}

// ── Bulk library operations ───────────────────────────────────────────────────
export async function bulkDeleteImages(imageIds: string[]): Promise<{ deleted: string[] }> {
  const res = await fetch('/api/studio/images/bulk-delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image_ids: imageIds }),
  });
  if (!res.ok) throw new Error(`Bulk delete failed (${res.status})`);
  return res.json() as Promise<{ deleted: string[] }>;
}

// ── Rights / source provenance ────────────────────────────────────────────────
export interface RightsUpdate {
  license?: string;
  license_url?: string;
  photographer?: string;
  source_title?: string;
  source_url?: string;
}

export async function updateImageRights(imageId: string, patch: RightsUpdate): Promise<void> {
  const res = await fetch(`/api/studio/images/${encodeURIComponent(imageId)}/rights`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`Rights update failed (${res.status})`);
}

export async function chatImage(imageId: string, message: string): Promise<string> {
  const res = await fetch(`${BACKEND_URL}/api/images/${imageId}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  });
  if (!res.ok) {
    throw new Error(`Image chat failed (${res.status})`);
  }
  const data = (await res.json()) as { answer: string };
  return data.answer;
}
