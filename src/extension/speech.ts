// Spoken final answers: the worker turns the final answer of a finished run into audio with the chosen text-to-speech
// model, then the offscreen document plays it. Only that one text is sent to the provider, never the conversation.
import { synthesizeSpeech } from '@src/llm';
import { DEFAULT_SETTINGS, keysStorage, providersStorage, settingsStorage } from '@src/store/settings';
import { ensureOffscreen } from './downloads';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** The audio element used when there is no offscreen document (Firefox's background page can play audio). */
let localAudio: { el: HTMLAudioElement; url: string } | null = null;

function stopLocalAudio(): void {
  if (!localAudio) return;
  try {
    localAudio.el.pause();
    URL.revokeObjectURL(localAudio.url);
  } catch {
    // The element is already gone.
  }
  localAudio = null;
}

function hasOffscreen(): boolean {
  return typeof chrome.offscreen?.createDocument === 'function';
}

/** Speaks the text when TTS is on and its model is set; failures are logged and never fail the run. */
export async function speakFinalAnswer(text: string, signal: AbortSignal): Promise<void> {
  try {
    const settings = (await settingsStorage.get()) ?? DEFAULT_SETTINGS;
    if (!settings.ttsEnabled || !settings.ttsModel) return;
    const ref = settings.ttsModel;
    const provider = (await providersStorage.get()).find(p => p.id === ref.providerId);
    if (!provider) return;
    const apiKey = (await keysStorage.get())[provider.id] ?? '';
    const audio = await synthesizeSpeech(
      {
        kind: provider.kind,
        modelName: ref.model,
        apiKey,
        ...(provider.baseUrl ? { baseUrl: provider.baseUrl } : {}),
        ...(provider.headers && Object.keys(provider.headers).length ? { headers: provider.headers } : {}),
      },
      text,
      { voice: settings.ttsVoice, abortSignal: signal },
    );
    if (signal.aborted) return;
    if (!hasOffscreen()) {
      // No offscreen document: play here when this context has an audio element (Firefox's background page does).
      const Player = (globalThis as unknown as { Audio?: typeof Audio }).Audio;
      if (typeof Player !== 'function') return;
      stopLocalAudio();
      const url = URL.createObjectURL(new Blob([Uint8Array.from(audio.data).buffer], { type: audio.mediaType }));
      const el = new Player(url);
      localAudio = { el, url };
      el.onended = stopLocalAudio;
      await el.play().catch(() => stopLocalAudio());
      return;
    }
    await ensureOffscreen();
    await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'speak',
      audio: toBase64(audio.data),
      mimeType: audio.mediaType,
    });
  } catch (error) {
    if (!signal.aborted) {
      console.warn('[speech] spoken answer failed:', error instanceof Error ? error.message : String(error));
    }
  }
}

/** Stops any answer that is playing now. */
export async function stopSpeaking(): Promise<void> {
  stopLocalAudio();
  if (!hasOffscreen()) return;
  await chrome.runtime.sendMessage({ target: 'offscreen', type: 'stop-speaking' }).catch(() => undefined);
}
