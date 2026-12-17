// Settings → History: snapshots the worker took after settings, personas, saved notes, routines or shortcuts changed.
// A scrollable table keeps the list manageable; restoring a snapshot writes it back and keeps the current state first.
import { useState } from 'react';
import { Button } from '@src/ui/components';
import { useStorage } from '@src/ui/hooks';
import { t } from '@src/ui/i18n';
import { historyStorage, restoreSnapshot } from '@src/store/history';
import type { HistoryEntry } from '@src/store/history';
import { SettingsCard } from './SettingsCard';

const NO_HISTORY: HistoryEntry[] = [];

/** What one snapshot holds, named for the user. */
function includes(entry: HistoryEntry): string {
  const keys = [
    ['nb.settings', 'history.settings'],
    ['nb.personas', 'history.personas'],
    ['nb.memory', 'history.memory'],
    ['nb.routines', 'history.routines'],
    ['shortcuts', 'history.shortcuts'],
  ] as const;
  const parts = keys.filter(([key]) => key in entry.values).map(([, label]) => t(label));
  return parts.length ? parts.join(', ') : '—';
}

export function HistorySection() {
  const entries = useStorage(historyStorage, NO_HISTORY);
  const [restored, setRestored] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-6">
      <h2 className="sr-only">{t('settings.nav.history')}</h2>
      <SettingsCard title={t('data.history')} description={t('data.historyHint')} className="flex flex-col gap-3">
        {entries.length ? (
          <div className="max-h-[28rem] overflow-y-auto rounded-lg border border-nb-border">
            <table className="w-full text-left text-sm" aria-label={t('data.history')}>
              <thead className="sticky top-0 bg-nb-bg text-xs text-nb-muted">
                <tr className="border-b border-nb-border">
                  <th className="px-3 py-2 font-normal">{t('history.date')}</th>
                  <th className="px-3 py-2 font-normal">{t('history.includes')}</th>
                  <th className="px-3 py-2 text-right font-normal">{t('history.action')}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map(entry => (
                  <tr key={entry.id} className="border-t border-nb-border first:border-t-0">
                    <td className="whitespace-nowrap px-3 py-2 text-nb-muted">{new Date(entry.at).toLocaleString()}</td>
                    <td className="px-3 py-2">{includes(entry)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">
                      <Button
                        variant="ghost"
                        onClick={() => void restoreSnapshot(entry).then(() => setRestored(entry.id))}>
                        {restored === entry.id ? t('data.historyRestored') : t('data.historyRestore')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-nb-muted">{t('data.historyEmpty')}</p>
        )}
      </SettingsCard>
    </div>
  );
}
