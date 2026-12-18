// Hosted memory: the agent's saved notes can live on a hosted memory platform instead of in the browser. Three
// providers are supported: Mem0 Platform, Zep Cloud and Supermemory. Each is scoped to the user id set in
// Settings → Memory; the key is the one stored for that provider.
const TIMEOUT_MS = 15_000;

export type HostedMemoryProviderId = 'mem0' | 'zep' | 'supermemory';

/** One hosted note, as the agent and Settings see it. `id` is the platform's id for it. */
export interface HostedMemory {
  id: string;
  text: string;
  createdAt: string;
}

/** A failure the user can act on, without the key and without a stack. */
export class HostedMemoryError extends Error {}

export const HOSTED_MEMORY_PROVIDERS: ReadonlyArray<{ id: HostedMemoryProviderId; name: string }> = [
  { id: 'mem0', name: 'Mem0 Platform' },
  { id: 'zep', name: 'Zep Cloud' },
  { id: 'supermemory', name: 'Supermemory' },
];

export function isHostedMemoryProvider(value: unknown): value is HostedMemoryProviderId {
  return value === 'mem0' || value === 'zep' || value === 'supermemory';
}

/** Zep's API can delete a whole session but not one note, so its notes cannot be removed from here. */
export function hostedMemoryCanDelete(provider: HostedMemoryProviderId): boolean {
  return provider !== 'zep';
}

function messageOf(body: unknown, status: number): string {
  if (body && typeof body === 'object') {
    const b = body as { error?: unknown; message?: unknown; details?: unknown; detail?: unknown };
    for (const v of [b.details, b.detail, b.message, b.error]) {
      if (typeof v === 'string' && v.trim()) return `${status}: ${v.trim().slice(0, 200)}`;
    }
  }
  return `${status}${status === 401 ? ' (check the API key)' : ''}`;
}

interface CallOptions {
  method: 'GET' | 'POST' | 'DELETE';
  headers: Record<string, string>;
  body?: unknown;
  /** Treat these statuses as "no result" instead of an error. */
  allow?: number[];
  signal?: AbortSignal;
}

async function callJson<T>(url: string, options: CallOptions): Promise<T | null> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const res = await fetch(url, {
    method: options.method,
    headers: {
      Accept: 'application/json',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
  }).catch(error => {
    throw new HostedMemoryError(
      `The memory platform could not be reached: ${error instanceof Error ? error.message : String(error)}`.slice(
        0,
        200,
      ),
    );
  });
  const text = await res.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  if (options.allow?.includes(res.status)) return null;
  if (!res.ok) throw new HostedMemoryError(`The memory platform refused the request (${messageOf(json, res.status)}).`);
  return json as T;
}

// ---------- Mem0 Platform ----------

const MEM0_BASE = 'https://api.mem0.ai';

interface Mem0Results {
  results?: Array<{ id?: unknown; memory?: unknown; created_at?: unknown }>;
}

async function mem0List(apiKey: string, userId: string, signal?: AbortSignal): Promise<HostedMemory[]> {
  const json = await callJson<Mem0Results>(`${MEM0_BASE}/v3/memories/?page=1&page_size=100`, {
    method: 'POST',
    headers: { Authorization: `Token ${apiKey}` },
    body: { filters: { user_id: userId } },
    signal,
  });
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

async function mem0Add(apiKey: string, userId: string, text: string, signal?: AbortSignal): Promise<{ id: string }> {
  const json = await callJson<{ results?: Array<{ id?: unknown }> }>(`${MEM0_BASE}/v3/memories/add/`, {
    method: 'POST',
    headers: { Authorization: `Token ${apiKey}` },
    body: { messages: [{ role: 'user', content: text }], user_id: userId, infer: false },
    signal,
  });
  const id = json?.results?.find(r => typeof r?.id === 'string')?.id;
  return { id: typeof id === 'string' ? id : '' };
}

async function mem0Delete(apiKey: string, _userId: string, id: string, signal?: AbortSignal): Promise<void> {
  await callJson(`${MEM0_BASE}/v1/memories/${encodeURIComponent(id)}/`, {
    method: 'DELETE',
    headers: { Authorization: `Token ${apiKey}` },
    signal,
  });
}

// ---------- Zep Cloud ----------

const ZEP_BASE = 'https://api.getzep.com/api/v2';

/** The Zep session that holds the user's Nanobrowser notes; a user id maps to exactly one session. */
export function zepSessionId(userId: string): string {
  const clean = userId.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'user';
  return `nanobrowser-${clean}`.slice(0, 100);
}

async function zepEnsure(apiKey: string, userId: string, sessionId: string, signal?: AbortSignal): Promise<void> {
  const headers = { Authorization: `Api-Key ${apiKey}` };
  const user = await callJson(`${ZEP_BASE}/users/${encodeURIComponent(userId)}`, {
    method: 'GET',
    headers,
    allow: [404],
    signal,
  });
  if (user === null) {
    await callJson(`${ZEP_BASE}/users`, {
      method: 'POST',
      headers,
      body: { user_id: userId },
      allow: [400, 409],
      signal,
    });
  }
  const session = await callJson(`${ZEP_BASE}/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'GET',
    headers,
    allow: [404],
    signal,
  });
  if (session === null) {
    await callJson(`${ZEP_BASE}/sessions`, {
      method: 'POST',
      headers,
      body: { session_id: sessionId, user_id: userId },
      allow: [400, 409],
      signal,
    });
  }
}

interface ZepMemory {
  messages?: Array<{ uuid?: unknown; content?: unknown; role_type?: unknown; created_at?: unknown }>;
  facts?: unknown;
  relevant_facts?: unknown;
}

async function zepList(apiKey: string, userId: string, signal?: AbortSignal): Promise<HostedMemory[]> {
  const sessionId = zepSessionId(userId);
  const json = await callJson<ZepMemory>(`${ZEP_BASE}/sessions/${encodeURIComponent(sessionId)}/memory?lastn=100`, {
    method: 'GET',
    headers: { Authorization: `Api-Key ${apiKey}` },
    allow: [404],
    signal,
  });
  const out: HostedMemory[] = [];
  for (const m of json?.messages ?? []) {
    if (m?.role_type !== 'user' || typeof m.uuid !== 'string' || typeof m.content !== 'string') continue;
    out.push({
      id: m.uuid,
      text: m.content,
      createdAt: typeof m.created_at === 'string' ? m.created_at : new Date(0).toISOString(),
    });
  }
  return out;
}

async function zepAdd(apiKey: string, userId: string, text: string, signal?: AbortSignal): Promise<{ id: string }> {
  const sessionId = zepSessionId(userId);
  const headers = { Authorization: `Api-Key ${apiKey}` };
  await zepEnsure(apiKey, userId, sessionId, signal);
  await callJson(`${ZEP_BASE}/sessions/${encodeURIComponent(sessionId)}/memory`, {
    method: 'POST',
    headers,
    body: { messages: [{ role: 'user', role_type: 'user', content: text }] },
    signal,
  });
  return { id: '' };
}

// ---------- Supermemory ----------

const SUPERMEMORY_BASE = 'https://api.supermemory.ai';

function supermemoryNamespace(userId: string): string {
  return encodeURIComponent(userId.replace(/[^A-Za-z0-9_-]+/g, '-') || 'nanobrowser');
}

async function supermemoryList(apiKey: string, userId: string, signal?: AbortSignal): Promise<HostedMemory[]> {
  const ns = supermemoryNamespace(userId);
  const json = await callJson<{
    memories?: Array<{ id?: unknown; memory?: unknown; isForgotten?: unknown; system?: { createdAt?: unknown } }>;
  }>(`${SUPERMEMORY_BASE}/ns/${ns}/list/memories?page=1&limit=100&sort=createdAt&order=desc`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: {},
    signal,
  });
  const out: HostedMemory[] = [];
  for (const m of json?.memories ?? []) {
    if (m?.isForgotten === true || typeof m?.id !== 'string' || typeof m?.memory !== 'string') continue;
    out.push({
      id: m.id,
      text: m.memory,
      createdAt: typeof m.system?.createdAt === 'string' ? m.system.createdAt : new Date(0).toISOString(),
    });
  }
  return out;
}

async function supermemoryAdd(
  apiKey: string,
  userId: string,
  text: string,
  signal?: AbortSignal,
): Promise<{ id: string }> {
  const ns = supermemoryNamespace(userId);
  const json = await callJson<{ id?: unknown }>(`${SUPERMEMORY_BASE}/ns/${ns}/document`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: { content: text, metadata: { source: 'nanobrowser' }, dreaming: 'instant' },
    signal,
  });
  return { id: typeof json?.id === 'string' ? json.id : '' };
}

async function supermemoryDelete(apiKey: string, userId: string, id: string, signal?: AbortSignal): Promise<void> {
  const ns = supermemoryNamespace(userId);
  const json = await callJson<{ errors?: Array<{ id?: unknown; error?: unknown }> }>(
    `${SUPERMEMORY_BASE}/ns/${ns}/memories`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: { ids: [id] },
      signal,
    },
  );
  const failed = json?.errors?.find(e => e?.id === id);
  if (failed) throw new HostedMemoryError(`Supermemory did not forget the note: ${String(failed.error ?? 'error')}`);
}

// ---------- The provider-neutral surface ----------

/** All notes for the user id. */
export async function listHostedMemories(
  provider: HostedMemoryProviderId,
  apiKey: string,
  userId: string,
  signal?: AbortSignal,
): Promise<HostedMemory[]> {
  if (provider === 'mem0') return mem0List(apiKey, userId, signal);
  if (provider === 'zep') return zepList(apiKey, userId, signal);
  return supermemoryList(apiKey, userId, signal);
}

/** Stores one note. Returns the platform's id for it when the response names one. */
export async function addHostedMemory(
  provider: HostedMemoryProviderId,
  apiKey: string,
  userId: string,
  text: string,
  signal?: AbortSignal,
): Promise<{ id: string }> {
  if (provider === 'mem0') return mem0Add(apiKey, userId, text, signal);
  if (provider === 'zep') return zepAdd(apiKey, userId, text, signal);
  return supermemoryAdd(apiKey, userId, text, signal);
}

/** Deletes one note by its id. */
export async function deleteHostedMemory(
  provider: HostedMemoryProviderId,
  apiKey: string,
  userId: string,
  id: string,
  signal?: AbortSignal,
): Promise<void> {
  if (provider === 'mem0') return mem0Delete(apiKey, userId, id, signal);
  if (provider === 'zep') {
    throw new HostedMemoryError('Zep Cloud cannot delete one note through its API. Remove it in the Zep dashboard.');
  }
  return supermemoryDelete(apiKey, userId, id, signal);
}
