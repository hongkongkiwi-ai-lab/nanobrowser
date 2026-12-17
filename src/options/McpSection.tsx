// Settings → MCP: the bridge that lets an outside MCP client use Nanobrowser's browser tools (off by default), and
// external MCP servers whose tools the agent can call.
import { useState } from 'react';
import { MCP_TOKEN_KEY, mcpServersStorage } from '@src/store/mcp';
import type { McpServerConfig } from '@src/store/mcp';
import { DEFAULT_SETTINGS, keysStorage, settingsStorage } from '@src/store/settings';
import { useStorage } from '@src/ui/hooks';
import { t } from '@src/ui/i18n';
import { TrashIcon } from '@src/ui/icons';
import { Button, Field, Input, Notice, Switch } from '@src/ui/components';
import { SettingsCard, SettingsRow } from './SettingsCard';
import { KeyField } from './ProvidersSection';

const EMPTY_SERVERS: McpServerConfig[] = [];
const EMPTY_KEYS: Record<string, string> = {};

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

/** The bridge: off by default; on with a token, the extension connects to the companion on localhost. */
function BridgeCard() {
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  const keys = useStorage(keysStorage, EMPTY_KEYS);
  const token = keys.mcpBridge ?? '';
  const [portDraft, setPortDraft] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const port = portDraft ?? String(settings.mcpBridgePort);

  const savePort = () => {
    const value = Number(portDraft);
    setPortDraft(null);
    if (Number.isInteger(value) && value >= 1024 && value <= 65535 && value !== settings.mcpBridgePort) {
      void settingsStorage.set(s => ({ ...s, mcpBridgePort: value }));
    }
  };

  return (
    <SettingsCard title={t('mcp.bridgeTitle')} description={t('mcp.bridgeHint')} className="flex flex-col gap-4">
      <SettingsRow label={t('mcp.bridgeEnabled')} description={t('mcp.bridgeEnabledHint')}>
        <Switch
          aria-label={t('mcp.bridgeEnabled')}
          checked={settings.mcpBridgeEnabled}
          onChange={checked => void settingsStorage.set(s => ({ ...s, mcpBridgeEnabled: checked }))}
        />
      </SettingsRow>
      <SettingsRow label={t('mcp.bridgePort')} description={t('mcp.bridgePortHint')}>
        <Input
          aria-label={t('mcp.bridgePort')}
          type="number"
          min={1024}
          max={65535}
          className="sm:max-w-[140px]"
          value={port}
          onChange={e => setPortDraft(e.target.value)}
          onBlur={savePort}
        />
      </SettingsRow>
      <Field label={t('mcp.bridgeToken')} hint={t('mcp.bridgeTokenHint')}>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label={t('mcp.bridgeToken')}
            readOnly
            value={token}
            placeholder={t('mcp.bridgeTokenNone')}
            className="min-w-0 flex-1 font-mono text-xs"
          />
          <Button
            variant="ghost"
            onClick={() => {
              void keysStorage.set(k => ({ ...k, mcpBridge: newToken() }));
              setCopied(false);
            }}>
            {token ? t('mcp.bridgeTokenNew') : t('mcp.bridgeTokenMake')}
          </Button>
          {token ? (
            <Button
              variant="ghost"
              onClick={() => {
                void navigator.clipboard
                  .writeText(token)
                  .then(() => setCopied(true))
                  .catch(() => undefined);
              }}>
              {copied ? t('mcp.bridgeCopied') : t('mcp.bridgeCopy')}
            </Button>
          ) : null}
        </div>
      </Field>
      {settings.mcpBridgeEnabled && !token ? <Notice tone="warn">{t('mcp.bridgeNeedsToken')}</Notice> : null}
      <p className="text-sm text-nb-muted">{t('mcp.bridgeCommand', { port: String(settings.mcpBridgePort) })}</p>
      <p className="text-sm text-nb-muted">{t('mcp.bridgePolicy')}</p>
    </SettingsCard>
  );
}

/** External MCP servers whose tools the agent gets on every run. */
function ServersCard() {
  const servers = useStorage(mcpServersStorage, EMPTY_SERVERS);
  const keys = useStorage(keysStorage, EMPTY_KEYS);
  const [draft, setDraft] = useState({ name: '', url: '', token: '' });
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    const name = draft.name.trim();
    const rawUrl = draft.url.trim();
    let url: string;
    try {
      url = new URL(rawUrl).href;
    } catch {
      return setError(t('mcp.serversUrlError'));
    }
    if (!/^https?:\/\//i.test(url)) return setError(t('mcp.serversUrlError'));
    if (!name) return setError(t('mcp.serversNameError'));
    const id = crypto.randomUUID();
    const server: McpServerConfig = { id, name: name.slice(0, 60), url, enabled: true };
    void mcpServersStorage
      .set(list => [...list, server])
      .then(async () => {
        if (draft.token.trim()) {
          await keysStorage.set(k => ({ ...k, [MCP_TOKEN_KEY(id)]: draft.token.trim() }));
        }
        setDraft({ name: '', url: '', token: '' });
        setError(null);
      });
  };

  const remove = (id: string) => {
    void mcpServersStorage.set(list => list.filter(s => s.id !== id));
    void keysStorage.set(k => {
      const next = { ...k };
      delete next[MCP_TOKEN_KEY(id)];
      return next;
    });
  };

  return (
    <SettingsCard title={t('mcp.serversTitle')} description={t('mcp.serversHint')} className="flex flex-col gap-4">
      {servers.length ? (
        <ul className="divide-y divide-nb-border border-y border-nb-border">
          {servers.map(server => (
            <li key={server.id} className="flex flex-col gap-3 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-medium">{server.name}</span>
                <span className="min-w-0 truncate text-xs text-nb-muted">{server.url}</span>
                <span className="flex-1" />
                <Switch
                  aria-label={`${t('mcp.serverEnabled')}: ${server.name}`}
                  checked={server.enabled}
                  onChange={checked =>
                    void mcpServersStorage.set(list =>
                      list.map(s => (s.id === server.id ? { ...s, enabled: checked } : s)),
                    )
                  }
                />
                <button
                  type="button"
                  aria-label={`${t('mcp.serverDelete')}: ${server.name}`}
                  title={t('mcp.serverDelete')}
                  className="rounded-md p-1.5 text-nb-muted hover:bg-nb-surface hover:text-nb-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-nb-accent"
                  onClick={() => remove(server.id)}>
                  <TrashIcon size={16} />
                </button>
              </div>
              <KeyField
                label={t('mcp.serverToken')}
                saved={keys[MCP_TOKEN_KEY(server.id)] ?? ''}
                onSave={value => void keysStorage.set(k => ({ ...k, [MCP_TOKEN_KEY(server.id)]: value.trim() }))}
                onClear={() =>
                  void keysStorage.set(k => {
                    const next = { ...k };
                    delete next[MCP_TOKEN_KEY(server.id)];
                    return next;
                  })
                }
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-nb-muted">{t('mcp.serversEmpty')}</p>
      )}
      <div className="flex flex-col gap-3 border-t border-nb-border pt-4">
        <p className="text-sm font-medium">{t('mcp.serverAdd')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('mcp.serverName')}>
            <Input
              aria-label={t('mcp.serverName')}
              value={draft.name}
              maxLength={60}
              placeholder="Linear"
              onChange={e => setDraft({ ...draft, name: e.target.value })}
            />
          </Field>
          <Field label={t('mcp.serverUrl')}>
            <Input
              aria-label={t('mcp.serverUrl')}
              value={draft.url}
              maxLength={500}
              placeholder="https://mcp.example.com/mcp"
              onChange={e => setDraft({ ...draft, url: e.target.value })}
            />
          </Field>
        </div>
        <Field label={t('mcp.serverTokenOptional')}>
          <Input
            aria-label={t('mcp.serverTokenOptional')}
            type="password"
            value={draft.token}
            maxLength={500}
            autoComplete="off"
            onChange={e => setDraft({ ...draft, token: e.target.value })}
          />
        </Field>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <div>
          <Button variant="primary" onClick={add}>
            {t('mcp.serverAddButton')}
          </Button>
        </div>
      </div>
    </SettingsCard>
  );
}

export function McpSection() {
  return (
    <div className="flex flex-col gap-6">
      <h2 className="sr-only">{t('settings.nav.mcp')}</h2>
      <BridgeCard />
      <ServersCard />
    </div>
  );
}
