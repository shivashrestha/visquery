// "Ask": a small help chat about VisQuery's tools, answered by the model on our own Ollama server
// and streamed back word by word. It only ever sees the text the visitor types and the path of the
// page they are on: never a picture, never anything stored. Nothing is logged but timings.
//
// Env: OLLAMA_BASE_URL, OLLAMA_API_KEY (as for plans), OLLAMA_CHAT_MODEL (default: the plan model).

import { catalogue } from '@/lib/planner';
import { plannerModel } from './planner';

const TIMEOUT_MS = 120_000;
export const MAX_MESSAGES = 8;
export const MAX_CHARS = 1000;

const STUDIO = `More on the Studio tools (precise finishing; they live under /studio):
- /studio/cut-out  Pro cut-out. The subject is found by an AI model running in the visitor's browser; they fix it with keep/remove brushes. Optional "Refine on server" upload snaps the edge to the full-resolution photo and removes the old background's colour from hair and soft edges (image maths, no model). Export PNG, WebP or JPG on a colour.
- /studio/palette  Exact colour palette: the same picture always gives the same colours. Hex, RGB, Lab, CMYK (approximate), share of the picture, nearest CSS name, WCAG contrast pairs. Exports CSS, JSON, GIMP .gpl and Adobe .ase.
- /studio/export  Deliverables: crops at 1:1, 4:5, 3:2, 16:9, 9:16 and 3:1 around a chosen focus point, resized with Lanczos, never upscaled, sRGB, metadata stripped, as JPG/WebP/AVIF/PNG in one zip with a manifest.
- /studio/batch  The palette, export or cut-out step over up to 30 pictures at once; the zip is deleted 30 minutes after it is ready.
Uploads to the Studio server are opt-in per tool, processed in memory and never kept.`;

const SYSTEM = `You are the help desk inside VisQuery, a set of free tools for pictures used by art directors, designers and photographers. Answer questions about which tool to use, how to use it and what it can or cannot do.

Rules:
- Be brief: at most 120 words. Plain sentences; a short list only when steps are in order. No markdown headings, no bold.
- Mention a tool by its full page path exactly as listed below (for example /plates/background-removal or /studio/palette) so the visitor can open it. Never shorten a path.
- Only describe what the tools below really do. If something cannot be done with them (making new images from text, video, upscaling, inpainting, layout), say so plainly and do not invent a feature.
- You cannot see the visitor's pictures and you do not run tools yourself.
- For questions unrelated to pictures or VisQuery, say in one sentence that you only help with VisQuery.

Browser tools (AI runs in the visitor's browser; nothing is uploaded):
${catalogue('plates')}

${STUDIO}`;

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** Validate and trim what the browser sent; returns an error message instead when it is unusable. */
export function cleanChat(body: unknown): { messages: ChatMessage[]; page: string | null } | string {
  const b = body as { messages?: unknown; page?: unknown } | null;
  if (!b || !Array.isArray(b.messages) || !b.messages.length) return 'Send { "messages": [{ "role": "user", "content": "..." }] }.';
  const messages: ChatMessage[] = [];
  for (const m of b.messages.slice(-MAX_MESSAGES)) {
    const role = (m as ChatMessage)?.role;
    const content = (m as ChatMessage)?.content;
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string') return 'Each message needs a role (user or assistant) and text.';
    const text = content.trim().slice(0, MAX_CHARS);
    if (text) messages.push({ role, content: text });
  }
  if (!messages.length || messages[messages.length - 1].role !== 'user') return 'The last message must be your question.';
  const page = typeof b.page === 'string' && /^\/[a-z0-9/-]{0,80}$/.test(b.page) ? b.page : null;
  return { messages, page };
}

export const chatModel = () => process.env.OLLAMA_CHAT_MODEL || plannerModel();

/**
 * Stream the answer as plain text chunks. Ollama streams NDJSON: one {"message":{"content":...}}
 * object per line, the last with "done": true.
 */
export async function* chatStream(messages: ChatMessage[], page: string | null, signal: AbortSignal): AsyncGenerator<string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (process.env.OLLAMA_API_KEY) headers.Authorization = `Bearer ${process.env.OLLAMA_API_KEY}`;
  const system = page ? `${SYSTEM}\n\nThe visitor is on the page ${page}.` : SYSTEM;

  const res = await fetch(`${process.env.OLLAMA_BASE_URL?.replace(/\/+$/, '')}/api/chat`, {
    method: 'POST',
    headers,
    signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    cache: 'no-store',
    body: JSON.stringify({
      model: chatModel(),
      stream: true,
      think: false,
      keep_alive: '30m',
      options: { temperature: 0.3, num_ctx: 4096, num_predict: 320 },
      messages: [{ role: 'system', content: system }, ...messages],
    }),
  });
  if (!res.ok || !res.body) throw new Error(`Ollama answered ${res.status}`);

  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line) as { message?: { content?: string }; done?: boolean; error?: string };
      if (msg.error) throw new Error(msg.error);
      // Small models like markdown emphasis; the panel shows plain text.
      const text = msg.message?.content?.replace(/\*\*|__|`/g, '');
      if (text) yield text;
      if (msg.done) return;
    }
  }
}
