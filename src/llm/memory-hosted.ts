// Hosted memory: Mem0 Platform's REST API, scoped to one user id. Off unless Mem0 is chosen in Settings → Memory.
// Notes are stored verbatim (`infer: false`, so Mem0 keeps the text as it is and answers at once).
const BASE = 'https://api.mem0.ai';
const TIMEOUT_MS = 15_000;

/** One hosted note, as the agent and Settings see it. `id` is Mem0's memory id. */
export interface HostedMemory {
  id: string;
  text: string;
  createdAt: string;
}

/** A failure the user can act on, without the key and without a stack. */
export class HostedMemoryError extends Error {}

function messageOf(body: unknown, status: number): string {
  if (body && typeof body === 'object') {
    const b = body as { error?: unknown; message?: unknown; details?: { message?: unknown } };
    for (const v of [b.details?.message, b.message, b.error]) {
      if (typeof v === 'string' && v.trim()) return `${status}: ${v.trim().slice(0, 200)}`;
    }
  }
  return `${status}${status === 401 ? ' (check the Mem0 API key)' : ''}`;
}

async function request<T>(
  apiKey: string,
  path: string,
  init: { method: 'GET' | 'POST' | 'DELETE'; body?: unknown },
  signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const res = await fetch(`${BASE}${path}`, {
    method: init.method,
    headers: {
      Authorization: `Token ${apiKey}`,
      Accept: 'application/json',
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }).catch(error => {
    throw new HostedMemoryError(
      `Mem0 could not be reached: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200),
    );
  });
  const text = await res.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  if (!res.ok) throw new HostedMemoryError(`Mem0 refused the request (${messageOf(json, res.status)}).`);
  return json as T;
}

/** All notes for the user id, newest first as Mem0 returns them. */
export async function listHostedMemories(
  apiKey: string,
  userId: string,
  signal?: AbortSignal,
): Promise<HostedMemory[]> {
  const json = await request<{ results?: Array<{ id?: unknown; memory?: unknown; created_at?: unknown }> }>(
    apiKey,
    '/v3/memories/?page=1&page_size=100',
    { method: 'POST', body: { filters: { user_id: userId } } },
    signal,
  );
  const out: HostedMemory[] = [];
  for (const r of json?.results ?? []) {
    if (typeof r?.id !== 'string' || typeof r?.memory !== 'string') continue;
    out.push({
      id: r.id,
      text: r.memory,
      createdAt: typeof r.created_at === 'string' ? r.created_at : new Date(0).toISOString(),
    });
  }
  return out;
}

/** Stores one note verbatim. Returns Mem0's id for it when the response names one. */
export async function addHostedMemory(
  apiKey: string,
  userId: string,
  text: string,
  signal?: AbortSignal,
): Promise<{ id: string }> {
  const json = await request<{ results?: Array<{ id?: unknown }> }>(
    apiKey,
    '/v3/memories/add/',
    {
      method: 'POST',
      body: { messages: [{ role: 'user', content: text }], user_id: userId, infer: false },
    },
    signal,
  );
  const id = json?.results?.find(r => typeof r?.id === 'string')?.id;
  return { id: typeof id === 'string' ? id : '' };
}

/** Deletes one note by its Mem0 id. */
export async function deleteHostedMemory(apiKey: string, id: string, signal?: AbortSignal): Promise<void> {
  await request(apiKey, `/v1/memories/${encodeURIComponent(id)}/`, { method: 'DELETE' }, signal);
}
