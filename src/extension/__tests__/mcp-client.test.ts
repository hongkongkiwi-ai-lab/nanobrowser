import { afterEach, describe, expect, it, vi } from 'vitest';
import { callMcpTool, listMcpTools } from '../mcp-client';
import type { McpServerConfig } from '@src/store/mcp';

const server: McpServerConfig = { id: 's1', name: 'Demo', url: 'https://mcp.example.com/mcp', enabled: true };

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A fetch that answers JSON-RPC by method and keeps the session id. */
function rpcFetch(handlers: Record<string, (params: unknown) => unknown>, { sse = false } = {}) {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method === 'DELETE') return new Response(null, { status: 204 });
    const body = JSON.parse(String(init?.body)) as { id?: number; method: string; params?: unknown };
    const headers = new Headers({ 'Mcp-Session-Id': 'sess-1' });
    if (body.id === undefined) return new Response(null, { status: 202, headers });
    const result = handlers[body.method]?.(body.params);
    const payload = JSON.stringify({ jsonrpc: '2.0', id: body.id, result });
    if (sse) {
      headers.set('Content-Type', 'text/event-stream');
      const text = `event: message\ndata: ${payload}\n\n`;
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(text));
            controller.close();
          },
        }),
        { status: 200, headers },
      );
    }
    headers.set('Content-Type', 'application/json');
    return new Response(payload, { status: 200, headers });
  });
}

describe('MCP client', () => {
  it('handshakes, sends the token and the session id, and lists tools', async () => {
    const fetchMock = rpcFetch({
      initialize: () => ({ protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'demo' } }),
      'tools/list': () => ({
        tools: [
          { name: 'search', description: 'Search things', inputSchema: { type: 'object', properties: {} } },
          { name: '', description: 'ignored' },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const tools = await listMcpTools(server, 'tok');
    expect(tools).toEqual([
      { name: 'search', description: 'Search things', inputSchema: { type: 'object', properties: {} } },
    ]);
    const first = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(first[0]).toBe(server.url);
    expect((first[1].headers as Record<string, string>).Authorization).toBe('Bearer tok');
    const last = fetchMock.mock.calls[2] as unknown as [string, RequestInit];
    expect((last[1].headers as Record<string, string>)['Mcp-Session-Id']).toBe('sess-1');
    // DELETE closes the session.
    expect((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].method).toBe('DELETE');
  });

  it('caps the number of tools taken from a server', async () => {
    let listCalls = 0;
    const fetchMock = rpcFetch({
      initialize: () => ({}),
      'tools/list': () => {
        listCalls++;
        return {
          tools: Array.from({ length: 60 }, (_, i) => ({ name: `tool_${listCalls}_${i}` })),
          nextCursor: 'more',
        };
      },
    });
    vi.stubGlobal('fetch', fetchMock);
    const tools = await listMcpTools(server, undefined);
    expect(tools).toHaveLength(100);
    expect(listCalls).toBe(2);
  });

  it('reads an SSE reply and turns text and images into a result', async () => {
    const fetchMock = rpcFetch(
      {
        initialize: () => ({}),
        'tools/call': () => ({
          content: [
            { type: 'text', text: 'Found 2 items' },
            { type: 'image', data: 'AAAA', mimeType: 'image/png' },
          ],
        }),
      },
      { sse: true },
    );
    vi.stubGlobal('fetch', fetchMock);
    const result = await callMcpTool(server, undefined, 'search', { q: 'x' });
    expect(result).toEqual({
      text: 'Found 2 items',
      images: [{ data: 'AAAA', mediaType: 'image/png' }],
      isError: false,
    });
  });

  it('turns an error reply into a clear error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'DELETE') return new Response(null, { status: 204 });
        const body = JSON.parse(String(init?.body)) as { id?: number; method: string };
        if (body.id === undefined) return new Response(null, { status: 202 });
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'Method not found' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );
    await expect(listMcpTools(server, 't')).rejects.toThrow('refused initialize: Method not found');
  });
});
