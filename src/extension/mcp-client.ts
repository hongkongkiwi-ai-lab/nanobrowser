// A small MCP client for Streamable HTTP servers: JSON-RPC 2.0 over one URL, with a JSON or SSE reply.
// No dependency: initialize, tools/list and tools/call are the only methods the agent needs.
import type { McpServerConfig } from '@src/store/mcp';

const PROTOCOL_VERSION = '2025-06-18';
const LIST_TIMEOUT_MS = 8_000;
const CALL_TIMEOUT_MS = 60_000;
const MAX_TOOLS = 100;

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: { readOnlyHint?: boolean };
}

/** What a tool call returned, as text plus any images MCP sent back. */
export interface McpCallResult {
  text: string;
  images: Array<{ data: string; mediaType: string }>;
  isError: boolean;
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code?: number; message?: string };
}

/** One connection to a server: the session id from initialize, when the server gives one. */
class Session {
  private sessionId: string | null = null;
  #next = 0;

  constructor(
    private readonly url: string,
    private readonly token: string | undefined,
  ) {}

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': PROTOCOL_VERSION,
      ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
    };
  }

  /** Sends one JSON-RPC message; returns its response, or null for a notification. */
  async send(
    message: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<JsonRpcResponse | null> {
    const timeout = AbortSignal.timeout(timeoutMs);
    let res: Response;
    try {
      res = await fetch(this.url, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(message),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (error) {
      throw new Error(
        `The MCP server could not be reached: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200),
      );
    }
    const sid = res.headers.get('mcp-session-id');
    if (sid) this.sessionId = sid;
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 200);
      throw new Error(`The MCP server answered HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    }
    if (message.id === undefined) return null;
    const type = res.headers.get('content-type') ?? '';
    if (type.includes('text/event-stream')) return this.#readEventStream(res, message.id, signal);
    const text = await res.text();
    if (!text.trim()) return null;
    try {
      return JSON.parse(text) as JsonRpcResponse;
    } catch {
      throw new Error('The MCP server sent a reply that is not JSON');
    }
  }

  /** Reads SSE events until the response with `id` arrives, then stops reading. */
  async #readEventStream(res: Response, id: unknown, signal?: AbortSignal): Promise<JsonRpcResponse> {
    if (!res.body) throw new Error('The MCP server sent an empty stream');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        if (signal?.aborted) throw new Error('The call was cancelled');
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let split: number;
        while ((split = buffer.search(/\r?\n\r?\n/)) >= 0) {
          const block = buffer.slice(0, split);
          buffer = buffer.slice(split).replace(/^\r?\n\r?\n/, '');
          const data = block
            .split(/\r?\n/)
            .filter(line => line.startsWith('data:'))
            .map(line => line.slice(5).trimStart())
            .join('\n');
          if (!data) continue;
          let message: JsonRpcResponse;
          try {
            message = JSON.parse(data) as JsonRpcResponse;
          } catch {
            continue;
          }
          if (message.id === id) return message;
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    throw new Error('The MCP server closed the stream before answering');
  }

  async request(method: string, params: unknown, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
    const id = ++this.#next;
    const message = await this.send({ jsonrpc: '2.0', id, method, params }, timeoutMs, signal);
    if (!message) throw new Error(`The MCP server returned no answer to ${method}`);
    if (message.error) {
      const detail = message.error.message ?? 'unknown error';
      throw new Error(`The MCP server refused ${method}: ${detail}`.slice(0, 300));
    }
    return message.result;
  }

  async notify(method: string, params?: unknown): Promise<void> {
    await this.send({ jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) }, LIST_TIMEOUT_MS).catch(
      () => null,
    );
  }

  async handshake(signal?: AbortSignal): Promise<void> {
    await this.request(
      'initialize',
      { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'nanobrowser', version: '0.3.0' } },
      LIST_TIMEOUT_MS,
      signal,
    );
    await this.notify('notifications/initialized');
  }

  /** Ends the session when the server keeps one. Best effort. */
  async close(): Promise<void> {
    if (!this.sessionId) return;
    await fetch(this.url, {
      method: 'DELETE',
      headers: this.headers(),
      signal: AbortSignal.timeout(2_000),
    }).catch(() => undefined);
  }
}

/** Opens a short session, runs `run`, and closes it. */
async function withSession<T>(
  server: McpServerConfig,
  token: string | undefined,
  signal: AbortSignal | undefined,
  run: (session: Session) => Promise<T>,
): Promise<T> {
  const session = new Session(server.url, token || undefined);
  await session.handshake(signal);
  try {
    return await run(session);
  } finally {
    await session.close();
  }
}

/** Lists a server's tools, following pagination cursors. */
export async function listMcpTools(
  server: McpServerConfig,
  token: string | undefined,
  signal?: AbortSignal,
): Promise<McpToolInfo[]> {
  return withSession(server, token, signal, async session => {
    const tools: McpToolInfo[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const result = (await session.request('tools/list', cursor ? { cursor } : {}, LIST_TIMEOUT_MS, signal)) as {
        tools?: unknown;
        nextCursor?: unknown;
      };
      for (const raw of Array.isArray(result?.tools) ? result.tools : []) {
        if (tools.length >= MAX_TOOLS) break;
        const t = raw as Partial<McpToolInfo>;
        if (typeof t?.name !== 'string' || !t.name) continue;
        tools.push({
          name: t.name,
          ...(typeof t.description === 'string' ? { description: t.description } : {}),
          ...(t.inputSchema && typeof t.inputSchema === 'object' ? { inputSchema: t.inputSchema } : {}),
          ...(t.annotations && typeof t.annotations === 'object' ? { annotations: t.annotations } : {}),
        });
      }
      if (tools.length >= MAX_TOOLS) break;
      if (typeof result?.nextCursor !== 'string' || !result.nextCursor) break;
      cursor = result.nextCursor;
    }
    return tools;
  });
}

/** Calls one tool and turns the MCP result into text and images. */
export async function callMcpTool(
  server: McpServerConfig,
  token: string | undefined,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<McpCallResult> {
  return withSession(server, token, signal, async session => {
    const result = (await session.request('tools/call', { name, arguments: args }, CALL_TIMEOUT_MS, signal)) as {
      content?: unknown;
      structuredContent?: unknown;
      isError?: unknown;
    };
    const texts: string[] = [];
    const images: Array<{ data: string; mediaType: string }> = [];
    for (const raw of Array.isArray(result?.content) ? result.content : []) {
      const part = raw as Record<string, unknown>;
      if (part.type === 'text' && typeof part.text === 'string') texts.push(part.text);
      else if (part.type === 'image' && typeof part.data === 'string' && typeof part.mimeType === 'string')
        images.push({ data: part.data, mediaType: part.mimeType });
      else if (part.type === 'resource' && part.resource && typeof part.resource === 'object') {
        const r = part.resource as { text?: unknown; uri?: unknown };
        if (typeof r.text === 'string') texts.push(r.text);
        else if (typeof r.uri === 'string') texts.push(`[resource ${r.uri}]`);
      } else if (part.type === 'resource_link' && typeof part.uri === 'string') texts.push(`[resource ${part.uri}]`);
      else texts.push(JSON.stringify(part).slice(0, 2_000));
    }
    if (result?.structuredContent !== undefined && !texts.length)
      texts.push(JSON.stringify(result.structuredContent).slice(0, 4_000));
    return { text: texts.join('\n').trim(), images, isError: result?.isError === true };
  });
}
