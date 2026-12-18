import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addHostedMemory,
  deleteHostedMemory,
  HostedMemoryError,
  hostedMemoryCanDelete,
  listHostedMemories,
  zepSessionId,
} from '../memory-hosted';

afterEach(() => {
  vi.unstubAllGlobals();
});

function reply(status: number, body: unknown) {
  if (status === 204) return new Response(null, { status });
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function calls(fetchMock: ReturnType<typeof vi.fn>): Array<[string, RequestInit]> {
  return fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
}

describe('Mem0 Platform', () => {
  it('lists notes scoped to the user id with the token header', async () => {
    const fetchMock = vi.fn(async () =>
      reply(200, { results: [{ id: 'm1', memory: 'Prefers dark mode', created_at: '2026-01-01T00:00:00Z' }] }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const notes = await listHostedMemories('mem0', 'secret-key', 'user-1');
    expect(notes).toEqual([{ id: 'm1', text: 'Prefers dark mode', createdAt: '2026-01-01T00:00:00Z' }]);
    const [url, init] = calls(fetchMock)[0];
    expect(url).toBe('https://api.mem0.ai/v3/memories/?page=1&page_size=100');
    expect((init.headers as Record<string, string>).Authorization).toBe('Token secret-key');
    expect(JSON.parse(String(init.body))).toEqual({ filters: { user_id: 'user-1' } });
  });

  it('adds a note verbatim and returns its id', async () => {
    const fetchMock = vi.fn(async () => reply(200, { results: [{ id: 'new-1' }] }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await addHostedMemory('mem0', 'k', 'user-1', 'Likes tea');
    expect(result).toEqual({ id: 'new-1' });
    const [url, init] = calls(fetchMock)[0];
    expect(url).toBe('https://api.mem0.ai/v3/memories/add/');
    expect(JSON.parse(String(init.body))).toEqual({
      messages: [{ role: 'user', content: 'Likes tea' }],
      user_id: 'user-1',
      infer: false,
    });
  });

  it('deletes a note by its id', async () => {
    const fetchMock = vi.fn(async () => reply(204, {}));
    vi.stubGlobal('fetch', fetchMock);
    await deleteHostedMemory('mem0', 'k', 'user-1', 'id/with space');
    const [url, init] = calls(fetchMock)[0];
    expect(url).toBe('https://api.mem0.ai/v1/memories/id%2Fwith%20space/');
    expect(init.method).toBe('DELETE');
  });

  it('reports a refused request without the key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply(401, { detail: 'Invalid API key' })),
    );
    const error = await listHostedMemories('mem0', 'super-secret-key', 'u').catch(e => e);
    expect(error).toBeInstanceOf(HostedMemoryError);
    expect(String(error)).toContain('401');
    expect(String(error)).not.toContain('super-secret-key');
  });
});

describe('Zep Cloud', () => {
  it('sanitizes the session id and creates the user and session before adding', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'GET') return reply(404, { message: 'not found' });
      if (url.endsWith('/memory')) return reply(200, {});
      return reply(201, {});
    });
    vi.stubGlobal('fetch', fetchMock);
    await addHostedMemory('zep', 'zkey', 'me@example.com', 'Likes tea');
    expect(zepSessionId('me@example.com')).toBe('nanobrowser-me-example-com');
    const list = calls(fetchMock);
    expect(list.map(c => `${c[1].method} ${new URL(c[0]).pathname}`)).toEqual([
      'GET /api/v2/users/me%40example.com',
      'POST /api/v2/users',
      'GET /api/v2/sessions/nanobrowser-me-example-com',
      'POST /api/v2/sessions',
      'POST /api/v2/sessions/nanobrowser-me-example-com/memory',
    ]);
    expect((list[0][1].headers as Record<string, string>).Authorization).toBe('Api-Key zkey');
    expect(JSON.parse(String(list[4][1].body))).toEqual({
      messages: [{ role: 'user', role_type: 'user', content: 'Likes tea' }],
    });
  });

  it('lists user messages as notes and does not offer single-note delete', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        reply(200, {
          messages: [
            { uuid: 'u1', content: 'Likes tea', role_type: 'user', created_at: '2026-02-01T00:00:00Z' },
            { uuid: 'a1', content: 'Sure!', role_type: 'assistant', created_at: '2026-02-01T00:00:01Z' },
          ],
        }),
      ),
    );
    const notes = await listHostedMemories('zep', 'zkey', 'user-1');
    expect(notes).toEqual([{ id: 'u1', text: 'Likes tea', createdAt: '2026-02-01T00:00:00Z' }]);
    expect(hostedMemoryCanDelete('zep')).toBe(false);
    expect(hostedMemoryCanDelete('mem0')).toBe(true);
    await expect(deleteHostedMemory('zep', 'zkey', 'user-1', 'u1')).rejects.toThrow('Zep Cloud cannot delete one note');
  });
});

describe('Supermemory', () => {
  it('adds a document to the namespace and lists memories', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && url.endsWith('/document')) return reply(200, { id: 'doc_1', status: 'queued' });
      return reply(200, {
        memories: [
          { id: 'mem_1', memory: 'Likes tea', isForgotten: false, system: { createdAt: '2026-03-01T00:00:00Z' } },
          { id: 'mem_2', memory: 'Old fact', isForgotten: true, system: { createdAt: '2026-01-01T00:00:00Z' } },
        ],
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    expect(await addHostedMemory('supermemory', 'sm_key', 'user 1', 'Likes tea')).toEqual({ id: 'doc_1' });
    const [addUrl, addInit] = calls(fetchMock)[0];
    expect(addUrl).toBe('https://api.supermemory.ai/ns/user-1/document');
    expect((addInit.headers as Record<string, string>).Authorization).toBe('Bearer sm_key');
    expect(JSON.parse(String(addInit.body))).toEqual({
      content: 'Likes tea',
      metadata: { source: 'nanobrowser' },
      dreaming: 'instant',
    });
    const notes = await listHostedMemories('supermemory', 'sm_key', 'user 1');
    expect(notes).toEqual([{ id: 'mem_1', text: 'Likes tea', createdAt: '2026-03-01T00:00:00Z' }]);
    expect(calls(fetchMock)[1][0]).toBe(
      'https://api.supermemory.ai/ns/user-1/list/memories?page=1&limit=100&sort=createdAt&order=desc',
    );
  });

  it('forgets a memory by id and reports per-item errors', async () => {
    const fetchMock = vi.fn(async () => reply(200, { count: 1, errors: [] }));
    vi.stubGlobal('fetch', fetchMock);
    await deleteHostedMemory('supermemory', 'sm_key', 'user_1', 'mem_1');
    const [url, init] = calls(fetchMock)[0];
    expect(url).toBe('https://api.supermemory.ai/ns/user_1/memories');
    expect(init.method).toBe('DELETE');
    expect(JSON.parse(String(init.body))).toEqual({ ids: ['mem_1'] });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply(200, { count: 0, errors: [{ id: 'mem_1', error: 'nope' }] })),
    );
    await expect(deleteHostedMemory('supermemory', 'sm_key', 'user_1', 'mem_1')).rejects.toThrow('nope');
  });
});
