// Messages between the Caption Trust page and its vision-language model worker.
// CLIP, used to check the VLM's claims, runs in its own worker (Plate 01's).

export const VLM_ID = 'HuggingFaceTB/SmolVLM-256M-Instruct';

type DType = 'q4' | 'q8' | 'fp16' | 'q4f16' | 'fp32';

export interface VlmVariant {
  key: 'light' | 'full';
  device: 'wasm' | 'webgpu';
  dtype: { vision_encoder: DType; embed_tokens: DType; decoder_model_merged: DType };
  /** VLM download only; CLIP adds its own. */
  sizeMB: number;
}

export type VlmRequest =
  | { type: 'load'; variant: VlmVariant }
  | { type: 'ask'; id: string; url: string; prompt: string; maxTokens: number };

export type VlmResponse =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; loadMs: number }
  | { type: 'token'; partial: true; id: string; text: string }
  | {
      type: 'answer';
      id: string;
      text: string;
      ms: number;
      /** Prompt length in tokens, most of them image tokens. */
      promptTokens: number;
      imageTokens: number;
      newTokens: number;
      firstTokenMs: number;
    }
  | { type: 'error'; id?: string; message: string };

export function vlmVariantsFor(webgpu: boolean, shaderF16: boolean): VlmVariant[] {
  const light: VlmVariant = {
    key: 'light',
    device: 'wasm',
    dtype: { vision_encoder: 'q4', embed_tokens: 'q8', decoder_model_merged: 'q4' },
    sizeMB: 171,
  };
  if (!webgpu || !shaderF16) return [light];
  return [
    light,
    {
      key: 'full',
      device: 'webgpu',
      dtype: { vision_encoder: 'fp16', embed_tokens: 'fp16', decoder_model_merged: 'q4f16' },
      sizeMB: 306,
    },
  ];
}
