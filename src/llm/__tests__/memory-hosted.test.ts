import { afterEach, describe, expect, it, vi } from 'vitest';
import { addHostedMemory, deleteHostedMemory, HostedMemoryError, listHostedMemories } from '../memory-hosted';

afterEach(() => {
  vi.unstubAllGlobals();
});

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('Mem0 hosted memory', () => {
  it('lists notes scoped to the user id with the token header', async () => {
    const fetchMock = vi.fn(async () =>
      reply(200, { results: [{ id: 'm1', memory: 'Prefers dark mode', created_at: '2026-01-01T00:00:00Z' }] }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const notes = await listHostedMemories('secret-key', 'user-1');
    expect(notes).toEqual([{ id: 'm1', text: 'Prefers dark mode', createdAt: '2026-01-01T00:00:00Z' }]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.mem0.ai/v3/memories/?page=1&page_size=100');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Token secret-key');
    expect(JSON.parse(String(init.body))).toEqual({ filters: { user_id: 'user-1' } });
  });

  it('adds a note verbatim and returns its id', async () => {
    const fetchMock = vi.fn(async () => reply(200, { results: [{ id: 'new-1' }] }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await addHostedMemory('k', 'user-1', 'Likes tea');
    expect(result).toEqual({ id: 'new-1' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.mem0.ai/v3/memories/add/');
    expect(JSON.parse(String(init.body))).toEqual({
      messages: [{ role: 'user', content: 'Likes tea' }],
      user_id: 'user-1',
      infer: false,
    });
  });

  it('deletes a note by its id', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    await deleteHostedMemory('k', 'id/with space');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.mem0.ai/v1/memories/id%2Fwith%20space/');
    expect(init.method).toBe('DELETE');
  });

  it('reports a refused request without the key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply(401, { detail: 'Invalid API key' })),
    );
    const error = await listHostedMemories('super-secret-key', 'u').catch(e => e);
    expect(error).toBeInstanceOf(HostedMemoryError);
    expect(String(error)).toContain('401');
    expect(String(error)).not.toContain('super-secret-key');
  });
});
