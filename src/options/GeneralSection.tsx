// Settings → General: the default mode and the turn cap, the interface and answer languages, the theme and the page
// border, and the keyboard shortcut that opens the panel.
import { useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, keysStorage, providersStorage, settingsStorage } from '@src/store/settings';
import type { ProviderConfig, Theme, UiLanguage } from '@src/store/settings';
import type { ModelRef } from '@src/store/types';
import { AutoNotice } from '@src/ui/auto-notice';
import { Button, Input, Select, Switch } from '@src/ui/components';
import { useStorage } from '@src/ui/hooks';
import { t } from '@src/ui/i18n';
import { KeyboardIcon } from '@src/ui/icons';
import { LANGUAGE_NAMES, RESPONSE_LANGUAGES } from '@src/ui/language';
import { ModeMenu } from '@src/ui/mode-menu';
import { KeyField } from './ProvidersSection';
import { SettingsCard, SettingsRow } from './SettingsCard';

/**
 * The `open-panel` command's key. Chrome keeps it on its own page (chrome://extensions/shortcuts), so it is read again
 * when this page gets the focus back.
 */
function KeyboardShortcut() {
  const [shortcut, setShortcut] = useState<string | null>(null);
  useEffect(() => {
    const read = () =>
      void chrome.commands
        .getAll()
        .then(list => setShortcut(list.find(c => c.name === 'open-panel')?.shortcut ?? ''))
        .catch(() => setShortcut(''));
    read();
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, []);
  return (
    <SettingsCard title={t('general.keyboard')} description={t('general.keyboardHint')}>
      <SettingsRow
        label={t('general.openPanel')}
        description={
          <>
            {t('general.currentShortcut')}{' '}
            {shortcut ? (
              <kbd className="rounded-md border border-nb-border bg-nb-surface px-2 py-0.5 font-sans text-base tracking-[0.15em] text-nb-fg">
                {shortcut}
              </kbd>
            ) : shortcut === '' ? (
              t('general.noShortcut')
            ) : null}
          </>
        }>
        <Button
          className="inline-flex items-center gap-2"
          onClick={() => void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })}>
          <KeyboardIcon />
          {t('general.configure')}
        </Button>
      </SettingsRow>
    </SettingsCard>
  );
}

const NO_PROVIDERS: ProviderConfig[] = [];

/** The model for the fast finish check: a configured chat model, or None. */
function DecisionModelRow() {
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  const providers = useStorage(providersStorage, NO_PROVIDERS);
  const options = providers.flatMap(p =>
    p.models
      .filter(m => !m.noToolCalling)
      .map(m => ({
        key: `${p.id}::${m.name}`,
        ref: { providerId: p.id, model: m.name } as ModelRef,
        label: `${m.name} · ${p.name}`,
      })),
  );
  const value = settings.decisionModel ? `${settings.decisionModel.providerId}::${settings.decisionModel.model}` : '';
  return (
    <SettingsRow label={t('general.decisionModel')} description={t('general.decisionModelHint')}>
      <Select
        aria-label={t('general.decisionModel')}
        value={options.some(o => o.key === value) ? value : ''}
        onChange={e => {
          const found = options.find(o => o.key === e.target.value);
          void settingsStorage.set(s => ({ ...s, decisionModel: found ? found.ref : null }));
        }}>
        <option value="">{t('general.decisionModelNone')}</option>
        {options.map(o => (
          <option key={o.key} value={o.key}>
            {o.label}
          </option>
        ))}
      </Select>
    </SettingsRow>
  );
}

/** The mode new conversations start in; the composer changes it per conversation. */
function ModeSelect() {
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  return (
    <>
      <SettingsRow label={t('agent.defaultMode')} description={t('agent.defaultModeHint')}>
        <ModeMenu
          size="large"
          label={t('agent.defaultMode')}
          mode={settings.defaultMode}
          onMode={mode => void settingsStorage.set(s => ({ ...s, defaultMode: mode }))}
        />
      </SettingsRow>
      {settings.defaultMode === 'auto' ? <AutoNotice dismissible={false} /> : null}
    </>
  );
}

/** Jev fast mode: the TypeSafe key uses the standard hidden key field. */
function JevControls() {
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  const keys = useStorage(keysStorage, {});
  const key = keys.jev ?? '';
  return (
    <>
      <SettingsRow label={t('data.jevToggle')} description={t('data.jevHint')}>
        <Switch
          aria-label={t('data.jevToggle')}
          checked={settings.jevEnabled}
          onChange={on => void settingsStorage.set(s => ({ ...s, jevEnabled: on }))}
        />
      </SettingsRow>
      <SettingsRow label={t('data.jevKey')}>
        <KeyField
          label={t('data.jevKey')}
          saved={key}
          onSave={value => void keysStorage.set(k => ({ ...k, jev: value }))}
          onClear={() => void keysStorage.set(({ jev: _removed, ...rest }) => rest)}
        />
      </SettingsRow>
      <SettingsRow label={t('data.jevThreshold')}>
        <Input
          aria-label={t('data.jevThreshold')}
          type="number"
          min={0.5}
          max={0.99}
          step={0.05}
          className="w-24"
          value={settings.jevThreshold}
          onChange={e => void settingsStorage.set(s => ({ ...s, jevThreshold: Number(e.target.value) }))}
        />
      </SettingsRow>
      <p className="text-sm text-nb-muted">{t('data.jevNote')}</p>
    </>
  );
}

/** The fast finish check: a configured chat model or Jev, which takes priority when it is on. */
function FastFinishCard() {
  return (
    <SettingsCard
      title={t('general.finishCheck')}
      description={t('general.finishCheckHint')}
      className="flex flex-col gap-6">
      <DecisionModelRow />
      <JevControls />
    </SettingsCard>
  );
}

/** The interface language, the browser's by default. */
export function UiLanguageRow() {
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  return (
    <SettingsRow label={t('language.ui')} description={t('language.uiHint')}>
      <Select
        aria-label={t('language.ui')}
        value={settings.uiLanguage}
        onChange={e => void settingsStorage.set(s => ({ ...s, uiLanguage: e.target.value as UiLanguage }))}>
        <option value="auto">{t('language.auto')}</option>
        {Object.entries(LANGUAGE_NAMES).map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </Select>
    </SettingsRow>
  );
}

export function GeneralSection() {
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  return (
    <div className="flex flex-col gap-6">
      <h2 className="sr-only">{t('settings.nav.general')}</h2>
      <SettingsCard title={t('general.agent')} className="flex flex-col gap-6">
        <ModeSelect />
        <SettingsRow label={t('general.pauseOnInput')} description={t('general.pauseOnInputHint')}>
          <Switch
            aria-label={t('general.pauseOnInput')}
            checked={settings.pauseOnInput}
            onChange={on => void settingsStorage.set(s => ({ ...s, pauseOnInput: on }))}
          />
        </SettingsRow>
        <SettingsRow label={t('general.singleTab')} description={t('general.singleTabHint')}>
          <Switch
            aria-label={t('general.singleTab')}
            checked={settings.singleTab}
            onChange={on => void settingsStorage.set(s => ({ ...s, singleTab: on }))}
          />
        </SettingsRow>
        <SettingsRow label={t('agent.turnCap')} description={t('agent.turnCapHint')}>
          <Input
            aria-label={t('agent.turnCap')}
            type="number"
            min={5}
            max={500}
            className="w-24"
            value={settings.turnCap}
            onChange={e => {
              const n = Math.round(Number(e.target.value));
              if (Number.isFinite(n) && n >= 1) void settingsStorage.set(s => ({ ...s, turnCap: Math.min(500, n) }));
            }}
          />
        </SettingsRow>
      </SettingsCard>
      <FastFinishCard />
      <SettingsCard title={t('general.language')} className="flex flex-col gap-6">
        <UiLanguageRow />
        <SettingsRow label={t('language.response')} description={t('language.responseHint')}>
          <Select
            aria-label={t('language.response')}
            value={settings.responseLanguage}
            onChange={e => void settingsStorage.set(s => ({ ...s, responseLanguage: e.target.value }))}>
            <option value="auto">{t('language.responseAuto')}</option>
            {RESPONSE_LANGUAGES.map(l => (
              <option key={l.value} value={l.value}>
                {l.name}
              </option>
            ))}
          </Select>
        </SettingsRow>
      </SettingsCard>
      <SettingsCard title={t('general.appearance')} className="flex flex-col gap-6">
        <SettingsRow label={t('language.theme')}>
          <Select
            aria-label={t('language.theme')}
            value={settings.theme}
            onChange={e => void settingsStorage.set(s => ({ ...s, theme: e.target.value as Theme }))}>
            <option value="system">{t('theme.system')}</option>
            <option value="light">{t('theme.light')}</option>
            <option value="dark">{t('theme.dark')}</option>
          </Select>
        </SettingsRow>
        <SettingsRow label={t('general.pageBorder')} description={t('general.pageBorderHint')}>
          <Switch
            aria-label={t('general.pageBorder')}
            checked={settings.pageBorder}
            onChange={on => void settingsStorage.set(s => ({ ...s, pageBorder: on }))}
          />
        </SettingsRow>
      </SettingsCard>
      <KeyboardShortcut />
    </div>
  );
}
