// The MCP bridge: exposes the layer's core tools to an outside MCP client through a localhost WebSocket that the
// companion process (mcp-bridge/index.mjs) hosts. Off until the user turns it on in Settings → MCP and sets a token.
// Every call runs through a layer session with the usual policy: actionability, masking, and a confirmation window
// for sensitive actions.
import { argsJsonSchema } from '@src/browser-control';
import type { AskAnswer, ConfirmAnswer, Session, UserPrompt } from '@src/browser-control';
import { keysStorage, settingsStorage } from '@src/store/settings';
import { addPromptRoute, controllerReady } from './layer';

const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 10_000;
const CONNECT_TIMEOUT_MS = 5_000;
const CALL_TIMEOUT_MS = 180_000;
const PROMPT_TIMEOUT_MS = 120_000;
const HEARTBEAT_MS = 20_000;
const ALARM = 'nb-mcp-bridge';
const BRIDGE_ANSWER = 'nb-bridge-answer';
const PROMPT_KEY = (id: string) => `nb.bridgePrompt.${id}`;

interface ApprovalDetail {
  heading: string;
  lines: string[];
  approve: string;
  decline: string;
}

interface RequestMessage {
  type: 'request';
  id: number;
  method: string;
  params?: unknown;
}

let socket: WebSocket | null = null;
let wanted = { enabled: false, port: 8790, token: '' };
let retryMs = RECONNECT_MIN_MS;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
let session: Session | null = null;
let promptSeq = 0;
const pendingApprovals = new Map<string, (approve: boolean) => void>();

async function bridgeSession(): Promise<Session> {
  if (session) return session;
  const controller = await controllerReady;
  session = controller.createSession({
    capabilities: [],
    handover: true,
    confirm: 'sensitive',
    decideWrite: () => ({ decision: 'ask', canRemember: false }),
    boundary: { labels: ['[Nanobrowser note', 'browser-state', 'agent-notes', 'custom-instructions'] },
  });
  return session;
}

/** Asks the user in a small popup window; resolves false on decline, timeout or cancellation. */
function approve(detail: Omit<ApprovalDetail, 'approve' | 'decline'>, signal: AbortSignal): Promise<boolean> {
  return new Promise(resolve => {
    const id = `bp${++promptSeq}`;
    let done = false;
    let windowId: number | undefined;
    let onClosed: ((closedId: number) => void) | undefined;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      pendingApprovals.delete(id);
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (onClosed) chrome.windows.onRemoved.removeListener(onClosed);
      void chrome.storage.session.remove(PROMPT_KEY(id));
      if (windowId !== undefined) void chrome.windows.remove(windowId).catch(() => undefined);
      resolve(ok);
    };
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(false), PROMPT_TIMEOUT_MS);
    pendingApprovals.set(id, finish);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) return finish(false);
    void (async () => {
      await chrome.storage.session.set({
        [PROMPT_KEY(id)]: { ...detail, approve: 'Approve', decline: 'Decline' } satisfies ApprovalDetail,
      });
      try {
        const win = await chrome.windows.create({
          url: chrome.runtime.getURL(`bridge-approve.html?id=${encodeURIComponent(id)}`),
          type: 'popup',
          width: 520,
          height: 400,
        });
        windowId = win?.id;
        // Closing the popup without a choice is a decline; the remove call above then finds no window.
        if (done) {
          if (windowId !== undefined) void chrome.windows.remove(windowId).catch(() => undefined);
          return;
        }
        if (windowId !== undefined) {
          const idToWatch = windowId;
          onClosed = (closedId: number) => {
            if (closedId === idToWatch) {
              windowId = undefined;
              finish(false);
            }
          };
          chrome.windows.onRemoved.addListener(onClosed);
        }
      } catch {
        finish(false);
      }
    })();
  });
}

const bridgePrompt: UserPrompt = {
  confirm: async (request, signal): Promise<ConfirmAnswer> => {
    const ok = await approve(
      {
        heading: 'Approve this browser action?',
        lines: [
          `Action: ${request.category} · ${request.action} ${request.target}`,
          `Site: ${request.site}`,
          `Why: ${request.reason}`,
          ...(request.destinationHost ? [`Sends to: ${request.destinationHost}`] : []),
        ],
      },
      signal,
    );
    return ok ? 'approve' : 'decline';
  },
  ask: async (request, signal): Promise<AskAnswer> => {
    const ok = await approve(
      {
        heading: 'The external MCP client asks you to take over',
        lines: [request.message, `Site: ${request.origin}`],
      },
      signal,
    );
    return ok ? { outcome: 'continue' } : { outcome: 'cancel' };
  },
};

/** Adds the tab a call names (or the active tab at the first call) to the bridge session. */
async function shareTabForCall(s: Session, params: unknown): Promise<void> {
  const args = (params ?? {}) as { arguments?: unknown };
  const raw = args.arguments;
  const given = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const tabId = typeof given.tabId === 'number' ? given.tabId : undefined;
  if (tabId !== undefined) {
    if (!s.hasTab(tabId)) await s.share(tabId).catch(() => undefined);
    return;
  }
  if (s.activeTabId === null) {
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
    if (active?.id !== undefined) await s.share(active.id).catch(() => undefined);
  }
}

async function closeBridgeSession(): Promise<void> {
  const old = session;
  session = null;
  if (!old) return;
  await (await controllerReady).closeSession(old).catch(() => undefined);
}

async function runRequest(method: string, params: unknown): Promise<unknown> {
  if (method === 'ping') return { pong: true };
  const s = await bridgeSession();
  if (method === 'tools/list') {
    return s.listTools().map(spec => {
      const schema = { ...(argsJsonSchema(spec) as Record<string, unknown>) };
      delete schema.$schema;
      return {
        name: spec.name,
        description: spec.description,
        inputSchema: schema,
        readOnly: typeof spec.readOnly === 'boolean' ? spec.readOnly : false,
      };
    });
  }
  if (method === 'tools/call') {
    const p = (params ?? {}) as { name?: unknown; arguments?: unknown };
    const name = typeof p.name === 'string' ? p.name : '';
    if (!s.listTools().some(spec => spec.name === name)) throw new Error(`Unknown tool ${name || '(none)'}`);
    const args =
      p.arguments && typeof p.arguments === 'object' && !Array.isArray(p.arguments)
        ? (p.arguments as Record<string, unknown>)
        : {};
    await shareTabForCall(s, params);
    return await s.call(name, args, { signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
  }
  throw new Error(`Unknown method ${method}`);
}

async function onMessage(ws: WebSocket, raw: string): Promise<void> {
  let msg: RequestMessage;
  try {
    msg = JSON.parse(raw) as RequestMessage;
  } catch {
    return;
  }
  if (msg?.type !== 'request' || typeof msg.id !== 'number' || typeof msg.method !== 'string') return;
  try {
    const result = await runRequest(msg.method, msg.params);
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'response', id: msg.id, result }));
  } catch (error) {
    if (ws.readyState === WebSocket.OPEN)
      ws.send(
        JSON.stringify({
          type: 'error',
          id: msg.id,
          message: error instanceof Error ? error.message : String(error),
        }),
      );
  }
}

function closeSocket(): void {
  clearTimeout(retryTimer);
  retryTimer = undefined;
  clearInterval(heartbeatTimer);
  heartbeatTimer = undefined;
  if (socket) {
    const old = socket;
    socket = null;
    old.onopen = null;
    old.onmessage = null;
    old.onclose = null;
    old.onerror = null;
    try {
      old.close();
    } catch {
      // already closed
    }
  }
}

function scheduleReconnect(): void {
  if (!wanted.enabled || !wanted.token || retryTimer) return;
  const wait = retryMs;
  retryMs = Math.min(RECONNECT_MAX_MS, retryMs * 2);
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    connect();
  }, wait);
}

function connect(): void {
  if (!wanted.enabled || !wanted.token) return;
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  const ws = new WebSocket(`ws://127.0.0.1:${wanted.port}`);
  socket = ws;
  const connectTimer = setTimeout(() => {
    if (ws.readyState === WebSocket.CONNECTING) ws.close();
  }, CONNECT_TIMEOUT_MS);
  ws.onopen = () => {
    clearTimeout(connectTimer);
    retryMs = RECONNECT_MIN_MS;
    ws.send(JSON.stringify({ type: 'hello', token: wanted.token, version: chrome.runtime.getManifest().version }));
    clearInterval(heartbeatTimer);
    // Traffic keeps the worker alive while connected and lets a dropped socket show up.
    heartbeatTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping' }));
    }, HEARTBEAT_MS);
  };
  ws.onmessage = event => {
    void onMessage(ws, typeof event.data === 'string' ? event.data : String(event.data));
  };
  ws.onclose = () => {
    clearTimeout(connectTimer);
    if (socket === ws) {
      socket = null;
      clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
      scheduleReconnect();
    }
  };
  ws.onerror = () => {
    try {
      ws.close();
    } catch {
      // ignored
    }
  };
}

async function reconcile(): Promise<void> {
  const settings = await settingsStorage.get();
  const token = (await keysStorage.get()).mcpBridge ?? '';
  const next = { enabled: !!settings?.mcpBridgeEnabled, port: settings?.mcpBridgePort ?? 8790, token };
  const changed = next.enabled !== wanted.enabled || next.port !== wanted.port || next.token !== wanted.token;
  wanted = next;
  if (!wanted.enabled || !wanted.token) {
    closeSocket();
    await closeBridgeSession();
    await chrome.alarms.clear(ALARM).catch(() => false);
    return;
  }
  await chrome.alarms.create(ALARM, { periodInMinutes: 0.5 }).catch(() => undefined);
  if (changed) {
    retryMs = RECONNECT_MIN_MS;
    closeSocket();
  }
  connect();
}

/** Registers the bridge's listeners and starts watching the settings. Call once at worker start. */
export function startMcpBridge(): void {
  chrome.runtime.onMessage.addListener((message: unknown, sender) => {
    if (sender.id !== chrome.runtime.id) return;
    const m = message as { type?: string; id?: string; answer?: unknown };
    if (m?.type !== BRIDGE_ANSWER || typeof m.id !== 'string') return;
    pendingApprovals.get(m.id)?.(m.answer === true);
  });
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === ALARM) void reconcile();
  });
  addPromptRoute({
    owns: tabId => wanted.enabled && !!wanted.token && !!session && session.hasTab(tabId),
    prompt: bridgePrompt,
  });
  settingsStorage.subscribe(() => void reconcile());
  keysStorage.subscribe(() => void reconcile());
  void reconcile();
}
