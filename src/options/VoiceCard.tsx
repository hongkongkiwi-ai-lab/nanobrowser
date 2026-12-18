// Settings → Providers → Voice input: the voice model that turns a recording into text, offered for each OpenAI,
// Gemini, or OpenAI-compatible provider, and the language spoken. The microphone's status is in Settings → Permissions.
// Spoken replies use a provider's speech model, so both cards sit with the providers.
import { useEffect, useState } from 'react';
import {
  kindSupportsSpeech,
  listProviderVoiceModels,
  openAICompatibleBaseUrl,
  speechModelsFor,
  voiceModelsFor,
} from '@src/llm';
import type { VoiceModel } from '@src/llm';
import { DEFAULT_SETTINGS, keysStorage, providerUses, providersStorage, settingsStorage } from '@src/store/settings';
import type { ProviderConfig } from '@src/store/settings';
import { Input, Select, Switch } from '@src/ui/components';
import { SettingsCard, SettingsRow } from './SettingsCard';
import { useStorage } from '@src/ui/hooks';
import { t } from '@src/ui/i18n';

const LANGUAGES = ['en-US', 'en-GB', 'zh-CN', 'zh-TW', 'ja-JP', 'ko-KR', 'fr-FR', 'de-DE', 'es-ES', 'it-IT', 'pt-BR'];

const EMPTY_PROVIDERS: ProviderConfig[] = [];
const EMPTY_KEYS: Record<string, string> = {};

export function VoiceCard() {
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  const providers = useStorage(providersStorage, EMPTY_PROVIDERS);
  const keys = useStorage(keysStorage, EMPTY_KEYS);
  const [remoteModels, setRemoteModels] = useState<Record<string, VoiceModel[]>>({});

  useEffect(() => {
    let cancelled = false;
    const targets = providers.filter(
      p => p.kind === 'openai-compatible' && providerUses(p) !== 'chat' && openAICompatibleBaseUrl(p.kind, p.baseUrl),
    );
    void Promise.all(
      targets.map(async p => {
        try {
          const models = await listProviderVoiceModels({
            kind: p.kind,
            apiKey: keys[p.id],
            baseUrl: p.baseUrl,
            ...(p.headers && Object.keys(p.headers).length ? { headers: p.headers } : {}),
          });
          return [p.id, models] as const;
        } catch {
          return [p.id, []] as const;
        }
      }),
    ).then(entries => {
      if (!cancelled) setRemoteModels(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [providers, keys]);

  const usable = (p: ProviderConfig) =>
    providerUses(p) !== 'chat' &&
    (p.kind === 'openai-compatible'
      ? !!openAICompatibleBaseUrl(p.kind, p.baseUrl)
      : !!keys[p.id]?.trim() && voiceModelsFor(p.kind).length > 0);
  const choices = providers.filter(usable).flatMap(p => {
    const models = p.kind === 'openai-compatible' ? (remoteModels[p.id] ?? []) : voiceModelsFor(p.kind);
    return models.map(m => ({ value: `${p.id}\u0000${m.id}`, label: `${p.name} · ${m.label}` }));
  });
  const chosen = settings.voiceModel ? `${settings.voiceModel.providerId}\u0000${settings.voiceModel.model}` : '';
  const current = choices.some(c => c.value === chosen) ? chosen : '';

  const set = (patch: Partial<typeof settings>) => void settingsStorage.set(s => ({ ...s, ...patch }));

  return (
    <SettingsCard title={t('voice.title')} description={t('voice.description')} className="flex flex-col gap-6">
      <SettingsRow
        label={t('voice.model')}
        description={choices.length ? t('voice.modelHint') : t('voice.modelNeedsKey')}>
        <Select
          aria-label={t('voice.model')}
          className="sm:max-w-xs"
          value={current}
          disabled={!choices.length}
          onChange={e => {
            const [providerId, model] = e.target.value.split('\u0000');
            set({ voiceModel: providerId ? { providerId, model } : null });
          }}>
          <option value="">{t('models.none')}</option>
          {choices.map(c => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </Select>
      </SettingsRow>
      <SettingsRow label={t('voice.language')} description={t('voice.languageHint')}>
        <Select
          aria-label={t('voice.language')}
          value={settings.dictationLanguage}
          onChange={e => set({ dictationLanguage: e.target.value })}>
          <option value="auto">{t('voice.detect')}</option>
          {LANGUAGES.map(l => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </Select>
      </SettingsRow>
    </SettingsCard>
  );
}

/** Settings → Providers → Spoken replies: reads the key line of a finished answer aloud (OpenAI or Gemini speech). */
export function SpokenCard() {
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  const providers = useStorage(providersStorage, EMPTY_PROVIDERS);
  const keys = useStorage(keysStorage, EMPTY_KEYS);
  const speechChoices = providers
    .filter(p => kindSupportsSpeech(p.kind) && !!keys[p.id]?.trim())
    .flatMap(p =>
      speechModelsFor(p.kind).map(m => ({ value: `${p.id}\u0000${m.id}`, label: `${p.name} · ${m.label}` })),
    );
  const speechChosen = settings.ttsModel ? `${settings.ttsModel.providerId}\u0000${settings.ttsModel.model}` : '';
  const speechCurrent = speechChoices.some(c => c.value === speechChosen) ? speechChosen : '';
  const set = (patch: Partial<typeof settings>) => void settingsStorage.set(s => ({ ...s, ...patch }));
  return (
    <SettingsCard
      title={t('voice.spokenTitle')}
      description={t('voice.spokenDescription')}
      className="flex flex-col gap-6">
      <SettingsRow label={t('voice.readAloud')} description={t('voice.readAloudHint')}>
        <Switch
          aria-label={t('voice.readAloud')}
          checked={settings.ttsEnabled}
          onChange={checked => set({ ttsEnabled: checked })}
        />
      </SettingsRow>
      <SettingsRow
        label={t('voice.speechModel')}
        description={speechChoices.length ? t('voice.speechModelHint') : t('voice.speechModelNeedsKey')}>
        <Select
          aria-label={t('voice.speechModel')}
          className="sm:max-w-xs"
          value={speechCurrent}
          disabled={!speechChoices.length}
          onChange={e => {
            const [providerId, model] = e.target.value.split('\u0000');
            set({ ttsModel: providerId ? { providerId, model } : null });
          }}>
          <option value="">{t('models.none')}</option>
          {speechChoices.map(c => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </Select>
      </SettingsRow>
      <SettingsRow label={t('voice.speechVoice')} description={t('voice.speechVoiceHint')}>
        <Input
          aria-label={t('voice.speechVoice')}
          className="sm:max-w-xs"
          value={settings.ttsVoice}
          maxLength={40}
          placeholder={t('voice.speechVoiceDefault')}
          onChange={e => set({ ttsVoice: e.target.value })}
        />
      </SettingsRow>
    </SettingsCard>
  );
}
