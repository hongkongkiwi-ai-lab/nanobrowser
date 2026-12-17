// Spoken answers through a text-to-speech model: OpenAI or Gemini, called with the user's key. Only the final
// answer of a finished run is sent here, never the whole conversation. Knows nothing about browsers.
import { createGoogle } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { generateSpeech } from 'ai';
import type { ProviderKind } from './providers';
import type { VoiceModel } from './transcribe';

/** The text-to-speech models offered for each provider kind that has them. */
export const SPEECH_MODELS: Partial<Record<ProviderKind, VoiceModel[]>> = {
  openai: [
    { id: 'gpt-4o-mini-tts', label: 'GPT-4o mini TTS' },
    { id: 'tts-1', label: 'TTS 1' },
    { id: 'tts-1-hd', label: 'TTS 1 HD' },
  ],
  gemini: [
    { id: 'gemini-2.5-flash-preview-tts', label: 'Gemini 2.5 Flash TTS' },
    { id: 'gemini-2.5-pro-preview-tts', label: 'Gemini 2.5 Pro TTS' },
  ],
};

export function kindSupportsSpeech(kind: ProviderKind): boolean {
  return kind === 'openai' || kind === 'gemini';
}

export function speechModelsFor(kind: ProviderKind): VoiceModel[] {
  return SPEECH_MODELS[kind] ?? [];
}

export interface SpeechSpec {
  kind: ProviderKind;
  modelName: string;
  apiKey: string;
  baseUrl?: string;
  headers?: Record<string, string>;
}

export interface SpeechOptions {
  /** A provider voice name; omitted to use the provider's default. */
  voice?: string;
  abortSignal?: AbortSignal;
}

/** The most text one spoken answer may have; longer answers are cut so the request stays small. */
export const SPEECH_TEXT_MAX = 1_500;

/**
 * Turns text into speech audio. Returns the bytes and their media type. Throws when the provider fails or when the
 * kind has no speech models; the key never appears in an error.
 */
export async function synthesizeSpeech(
  spec: SpeechSpec,
  text: string,
  options: SpeechOptions = {},
): Promise<{ data: Uint8Array; mediaType: string }> {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) throw new Error('there is no text to speak');
  const spoken = clean.length > SPEECH_TEXT_MAX ? `${clean.slice(0, SPEECH_TEXT_MAX)}…` : clean;
  const apiKey = spec.apiKey.trim();
  if (!apiKey) throw new Error(`${spec.kind} needs an API key`);
  if (spec.kind !== 'openai' && spec.kind !== 'gemini') throw new Error(`${spec.kind} has no speech models`);
  const timeout = AbortSignal.timeout(60_000);
  const abortSignal = options.abortSignal ? AbortSignal.any([options.abortSignal, timeout]) : timeout;
  const model =
    spec.kind === 'openai'
      ? createOpenAI({
          apiKey,
          ...(spec.baseUrl?.trim() ? { baseURL: spec.baseUrl.trim() } : {}),
          ...(spec.headers && Object.keys(spec.headers).length ? { headers: spec.headers } : {}),
        }).speech(spec.modelName)
      : createGoogle({
          apiKey,
          ...(spec.baseUrl?.trim() ? { baseURL: spec.baseUrl.trim() } : {}),
        }).speech(spec.modelName);
  try {
    const result = await generateSpeech({
      model,
      text: spoken,
      ...(options.voice?.trim() ? { voice: options.voice.trim() } : {}),
      abortSignal,
      maxRetries: 1,
      ...(spec.kind === 'gemini' ? { providerOptions: { google: { responseModalities: ['AUDIO'] } } as never } : {}),
    });
    return { data: result.audio.uint8Array, mediaType: result.audio.mediaType || 'audio/mpeg' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`speech failed: ${message.split(apiKey).join('[key]')}`);
  }
}
