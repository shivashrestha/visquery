/// <reference lib="webworker" />
// SmolVLM-256M off the main thread, streaming its answer token by token.

import { AutoModelForVision2Seq, AutoProcessor, RawImage, TextStreamer, env, type Tensor } from '@huggingface/transformers';
import { VLM_ID, type VlmRequest, type VlmResponse, type VlmVariant } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

env.allowLocalModels = false;
env.useBrowserCache = true;

type Processor = Omit<Awaited<ReturnType<typeof AutoProcessor.from_pretrained>>, 'apply_chat_template' | 'batch_decode' | 'tokenizer'> & {
  apply_chat_template: (m: unknown, o: { add_generation_prompt: boolean }) => unknown;
  batch_decode: (t: Tensor, o: { skip_special_tokens: boolean }) => string[];
  tokenizer: ConstructorParameters<typeof TextStreamer>[0] & { convert_tokens_to_ids?: (t: string) => number };
};
type Generator = { generate: (o: Record<string, unknown>) => Promise<Tensor> };

let processor: Processor | null = null;
let model: Generator | null = null;
const images = new Map<string, RawImage>();

function post(msg: VlmResponse) {
  self.postMessage(msg);
}

async function load(v: VlmVariant) {
  const files = new Map<string, { loaded: number; total: number }>();
  const progress_callback = (p: { status: string; file?: string; loaded?: number; total?: number }) => {
    if (p.status !== 'progress' || !p.file || !p.total) return;
    files.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
    let loaded = 0;
    let total = 0;
    for (const f of files.values()) {
      loaded += f.loaded;
      total += f.total;
    }
    post({ type: 'progress', loaded, total });
  };
  const t0 = performance.now();
  const [p, m] = await Promise.all([
    AutoProcessor.from_pretrained(VLM_ID, { progress_callback }),
    AutoModelForVision2Seq.from_pretrained(VLM_ID, { device: v.device, dtype: v.dtype, progress_callback }),
  ]);
  processor = p as unknown as Processor;
  model = m as unknown as Generator;
  post({ type: 'ready', loadMs: performance.now() - t0 });
}

async function ask(id: string, url: string, prompt: string, maxTokens: number) {
  if (!processor || !model) throw new Error('Model not loaded');
  const t0 = performance.now();
  let image = images.get(url);
  if (!image) {
    image = await RawImage.fromURL(url);
    images.set(url, image);
  }
  const messages = [{ role: 'user', content: [{ type: 'image' }, { type: 'text', text: prompt }] }];
  const text = processor.apply_chat_template(messages, { add_generation_prompt: true }) as string;
  const inputs = (await (processor as unknown as (t: string, i: RawImage[], o: object) => Promise<Record<string, Tensor>>)(
    text,
    [image],
    { do_image_splitting: false },
  )) as Record<string, Tensor>;
  const promptTokens = inputs.input_ids.dims.at(-1)!;
  const imageId = processor.tokenizer.convert_tokens_to_ids?.('<image>');
  const imageTokens =
    imageId === undefined ? 0 : Array.from(inputs.input_ids.data as BigInt64Array).filter((t) => Number(t) === imageId).length;

  let firstTokenMs = 0;
  let streamed = '';
  const streamer = new TextStreamer(processor.tokenizer, {
    skip_prompt: true,
    skip_special_tokens: true,
    callback_function: (piece: string) => {
      if (!firstTokenMs) firstTokenMs = performance.now() - t0;
      streamed += piece;
      post({ type: 'token', partial: true, id, text: streamed });
    },
  });
  // Greedy decoding, but a 256M model left alone loops ("some boards, some boards, ..."):
  // penalise repeats and forbid any 3-token sequence from appearing twice.
  const out = await model.generate({
    ...inputs,
    max_new_tokens: maxTokens,
    do_sample: false,
    repetition_penalty: 1.3,
    no_repeat_ngram_size: 3,
    streamer,
  });
  const newIds = (out as unknown as { slice: (...a: unknown[]) => Tensor }).slice(null, [promptTokens, null]);
  const [answer] = processor.batch_decode(newIds, { skip_special_tokens: true });
  post({
    type: 'answer',
    id,
    text: answer.trim(),
    ms: performance.now() - t0,
    promptTokens,
    imageTokens,
    newTokens: newIds.dims.at(-1)!,
    firstTokenMs: firstTokenMs || performance.now() - t0,
  });
}

async function handle(msg: VlmRequest) {
  try {
    if (msg.type === 'load') await load(msg.variant);
    else if (msg.type === 'ask') await ask(msg.id, msg.url, msg.prompt, msg.maxTokens);
  } catch (err) {
    post({ type: 'error', id: 'id' in msg ? msg.id : undefined, message: err instanceof Error ? err.message : String(err) });
  }
}

let queue: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<VlmRequest>) => {
  queue = queue.then(() => handle(e.data));
};
