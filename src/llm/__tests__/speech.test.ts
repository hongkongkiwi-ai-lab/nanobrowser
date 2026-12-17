import { describe, expect, it } from 'vitest';
import { kindSupportsSpeech, SPEECH_TEXT_MAX, speechModelsFor, synthesizeSpeech } from '../speech';

describe('speech models', () => {
  it('offers speech models for OpenAI and Gemini only', () => {
    expect(kindSupportsSpeech('openai')).toBe(true);
    expect(kindSupportsSpeech('gemini')).toBe(true);
    expect(kindSupportsSpeech('anthropic')).toBe(false);
    expect(speechModelsFor('openai').length).toBeGreaterThan(0);
    expect(speechModelsFor('gemini').length).toBeGreaterThan(0);
    expect(speechModelsFor('deepgram')).toEqual([]);
  });

  it('refuses kinds without speech models and empty text before any request', async () => {
    await expect(synthesizeSpeech({ kind: 'anthropic', modelName: 'x', apiKey: 'k' }, 'hello')).rejects.toThrow(
      'no speech models',
    );
    await expect(synthesizeSpeech({ kind: 'openai', modelName: 'tts-1', apiKey: 'k' }, '   ')).rejects.toThrow(
      'no text to speak',
    );
    await expect(synthesizeSpeech({ kind: 'openai', modelName: 'tts-1', apiKey: ' ' }, 'hello')).rejects.toThrow(
      'needs an API key',
    );
    expect(SPEECH_TEXT_MAX).toBeGreaterThan(100);
  });
});
