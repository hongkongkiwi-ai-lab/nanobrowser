// Settings → Passwords: the encrypted vault of logins and the opt-in that lets the agent fill them. With the opt-in
// off (the default), password fields stay the user's step. The vault is unlocked for this browser session only.
import { useCallback, useEffect, useState } from 'react';
import {
  addVaultEntry,
  createVault,
  deleteVault,
  deleteVaultEntry,
  importVaultCsv,
  lockVault,
  readVault,
  unlockVault,
  vaultHost,
  vaultState,
} from '@src/store/vault';
import type { VaultEntry, VaultState } from '@src/store/vault';
import { DEFAULT_SETTINGS, settingsStorage } from '@src/store/settings';
import { useStorage } from '@src/ui/hooks';
import { t } from '@src/ui/i18n';
import { TrashIcon } from '@src/ui/icons';
import { Button, Field, Input, Notice, Switch } from '@src/ui/components';
import { SettingsCard, SettingsRow } from './SettingsCard';

const NO_VAULT: VaultState = { exists: false, unlocked: false, count: 0 };

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The opt-in switch: off by default, so password fields stay the user's step. */
function AccessCard() {
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  return (
    <SettingsCard title={t('vault.title')} description={t('vault.hint')} className="flex flex-col gap-4">
      <SettingsRow label={t('vault.access')} description={t('vault.accessHint')}>
        <Switch
          aria-label={t('vault.access')}
          checked={settings.passwordManagerEnabled}
          onChange={checked => void settingsStorage.set(s => ({ ...s, passwordManagerEnabled: checked }))}
        />
      </SettingsRow>
      <p className="text-sm text-nb-muted">{t('vault.accessPolicy')}</p>
    </SettingsCard>
  );
}

/** The vault: create, unlock, list, add, import and delete logins. */
function VaultCard() {
  const [state, setState] = useState<VaultState>(NO_VAULT);
  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({ name: '', url: '', username: '', password: '' });
  const [csv, setCsv] = useState('');

  const refresh = useCallback(async () => {
    const next = await vaultState();
    setState(next);
    if (next.unlocked) {
      try {
        setEntries(await readVault());
      } catch {
        setEntries([]);
      }
    } else {
      setEntries([]);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const unlockOrCreate = () =>
    run(async () => {
      if (state.exists) await unlockVault(passphrase);
      else await createVault(passphrase);
      setPassphrase('');
    });

  const add = () =>
    run(async () => {
      await addVaultEntry(draft);
      setDraft({ name: '', url: '', username: '', password: '' });
      setNotice(t('vault.entryAdded'));
    });

  const importCsv = () =>
    run(async () => {
      const result = await importVaultCsv(csv);
      setCsv('');
      setNotice(t('vault.imported', { added: String(result.added), skipped: String(result.skipped) }));
    });

  return (
    <SettingsCard title={t('vault.vaultTitle')} description={t('vault.vaultHint')} className="flex flex-col gap-4">
      {!state.unlocked ? (
        <>
          <Field
            label={state.exists ? t('vault.passphrase') : t('vault.passphraseNew')}
            hint={state.exists ? t('vault.passphraseHint') : t('vault.passphraseNewHint')}>
            <Input
              aria-label={state.exists ? t('vault.passphrase') : t('vault.passphraseNew')}
              type="password"
              autoComplete={state.exists ? 'current-password' : 'new-password'}
              value={passphrase}
              onChange={e => setPassphrase(e.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={busy || passphrase.length < 1} onClick={() => void unlockOrCreate()}>
              {state.exists ? t('vault.unlock') : t('vault.create')}
            </Button>
            {state.exists ? (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm(t('vault.deleteConfirm'))) return;
                  void run(async () => {
                    await deleteVault();
                    setPassphrase('');
                  });
                }}>
                {t('vault.deleteVault')}
              </Button>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-nb-muted">{t('vault.unlocked', { count: String(entries.length) })}</span>
            <span className="flex-1" />
            <Button variant="ghost" disabled={busy} onClick={() => void run(lockVault)}>
              {t('vault.lock')}
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                if (!window.confirm(t('vault.deleteConfirm'))) return;
                void run(async () => {
                  await deleteVault();
                });
              }}>
              {t('vault.deleteVault')}
            </Button>
          </div>
          {entries.length ? (
            <ul className="divide-y divide-nb-border border-y border-nb-border">
              {entries.map(entry => (
                <li key={entry.id} className="flex items-center gap-3 py-2.5 text-[15px]">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{entry.name}</p>
                    <p className="truncate text-xs text-nb-muted">
                      {vaultHost(entry.url) ?? entry.url} · {entry.username}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`${t('vault.entryDelete')}: ${entry.name}`}
                    title={t('vault.entryDelete')}
                    className="rounded-md p-1.5 text-nb-muted hover:bg-nb-surface hover:text-nb-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent"
                    onClick={() => void run(() => deleteVaultEntry(entry.id))}>
                    <TrashIcon size={16} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-nb-muted">{t('vault.empty')}</p>
          )}
          <div className="flex flex-col gap-3 border-t border-nb-border pt-4">
            <p className="text-sm font-medium">{t('vault.addTitle')}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('vault.site')}>
                <Input
                  aria-label={t('vault.site')}
                  value={draft.name}
                  maxLength={80}
                  placeholder="Example"
                  onChange={e => setDraft({ ...draft, name: e.target.value })}
                />
              </Field>
              <Field label={t('vault.address')}>
                <Input
                  aria-label={t('vault.address')}
                  value={draft.url}
                  maxLength={500}
                  placeholder="example.com"
                  onChange={e => setDraft({ ...draft, url: e.target.value })}
                />
              </Field>
              <Field label={t('vault.username')}>
                <Input
                  aria-label={t('vault.username')}
                  value={draft.username}
                  maxLength={300}
                  autoComplete="off"
                  onChange={e => setDraft({ ...draft, username: e.target.value })}
                />
              </Field>
              <Field label={t('vault.password')}>
                <Input
                  aria-label={t('vault.password')}
                  type="password"
                  value={draft.password}
                  maxLength={1000}
                  autoComplete="off"
                  onChange={e => setDraft({ ...draft, password: e.target.value })}
                />
              </Field>
            </div>
            <div>
              <Button variant="primary" disabled={busy} onClick={() => void add()}>
                {t('vault.addButton')}
              </Button>
            </div>
          </div>
          <div className="flex flex-col gap-3 border-t border-nb-border pt-4">
            <Field label={t('vault.importTitle')} hint={t('vault.importHint')}>
              <textarea
                aria-label={t('vault.importTitle')}
                value={csv}
                rows={3}
                className="rounded-lg border border-nb-border bg-nb-bg px-3 py-2 font-mono text-xs focus:border-nb-accent focus:outline-none focus:ring-2 focus:ring-nb-accent/25"
                placeholder="url,username,password,name"
                onChange={e => setCsv(e.target.value)}
              />
            </Field>
            <div>
              <Button variant="ghost" disabled={busy || !csv.trim()} onClick={() => void importCsv()}>
                {t('vault.importButton')}
              </Button>
            </div>
          </div>
        </>
      )}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}
    </SettingsCard>
  );
}

export function VaultSection() {
  return (
    <div className="flex flex-col gap-6">
      <h2 className="sr-only">{t('settings.nav.passwords')}</h2>
      <AccessCard />
      <VaultCard />
    </div>
  );
}
