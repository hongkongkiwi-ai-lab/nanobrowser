// External MCP servers the agent may use as tools: a list in chrome.storage.local, configured in Settings → MCP.
// Each server's bearer token, when it needs one, sits in keysStorage under `mcp:<id>` and never in this list.
import { createStorage } from './storage';

/** One MCP server the user added. Streamable HTTP only. */
export interface McpServerConfig {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
}

export const MCP_TOKEN_KEY = (id: string) => `mcp:${id}`;

/** A server needs a name, an http(s) URL and nothing else. Wrongly shaped entries are dropped on load. */
export function mergeMcpServers(stored: unknown): McpServerConfig[] {
  if (!Array.isArray(stored)) return [];
  const out: McpServerConfig[] = [];
  const seen = new Set<string>();
  for (const raw of stored) {
    if (!raw || typeof raw !== 'object') continue;
    const s = raw as Partial<McpServerConfig>;
    if (typeof s.id !== 'string' || !s.id || seen.has(s.id)) continue;
    if (typeof s.name !== 'string' || !s.name.trim()) continue;
    if (typeof s.url !== 'string' || !/^https?:\/\//i.test(s.url.trim())) continue;
    let url: string;
    try {
      url = new URL(s.url.trim()).href;
    } catch {
      continue;
    }
    seen.add(s.id);
    out.push({ id: s.id, name: s.name.trim().slice(0, 60), url, enabled: s.enabled !== false });
  }
  return out;
}

export const mcpServersStorage = createStorage<McpServerConfig[]>('nb.mcpServers', [], {
  liveUpdate: true,
  merge: mergeMcpServers,
});

/** A safe tool-name piece: letters, digits, underscore and hyphen only. */
export function toolNamePart(text: string): string {
  return (
    text
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 24) || 'server'
  );
}

/**
 * The agent's name for one MCP tool: `mcp_<server>_<tool>`, cleaned to the characters providers accept and capped at
 * 64 characters. `taken` keeps two servers' tools from colliding.
 */
export function mcpToolName(server: Pick<McpServerConfig, 'id' | 'name'>, tool: string, taken: Set<string>): string {
  const base = `mcp_${toolNamePart(server.name)}_${toolNamePart(tool)}`.slice(0, 60);
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}_${n}`.slice(0, 64);
  taken.add(name);
  return name;
}
