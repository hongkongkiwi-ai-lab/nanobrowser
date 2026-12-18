#!/usr/bin/env node
// Nanobrowser MCP bridge companion: lets an MCP client (an agent outside the browser) use Nanobrowser's browser
// control tools. It speaks MCP over stdio to the client, and talks to the Nanobrowser extension over a WebSocket on
// localhost. No dependencies. Start it with the token from Settings → MCP in Nanobrowser:
//   node mcp-bridge/index.mjs --port 8790 --token <token>
import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';

const VERSION = '0.1.0';
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 16 * 1024 * 1024;

function arg(name, fallback) {
  const flag = `--${name}`;
  const index = process.argv.indexOf(flag);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value ?? process.env[`NB_BRIDGE_${name.toUpperCase()}`] ?? fallback;
}

const port = Number(arg('port', '8790'));
const token = String(arg('token', ''));
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error('mcp-bridge: --port must be a number from 1024 to 65535.');
  process.exit(1);
}
if (!token) {
  console.error(
    'mcp-bridge: pass --token <token> (the token from Settings → MCP in Nanobrowser) or set NB_BRIDGE_TOKEN.',
  );
  process.exit(1);
}

/** @type {null | { socket: import('node:net').Socket, authed: boolean, buffer: Buffer }} */
let extension = null;
const pending = new Map();
let nextId = 0;

function log(message) {
  console.error(`[nanobrowser-bridge] ${message}`);
}

function sendFrame(socket, opcode, payload) {
  const length = payload.length;
  let header;
  if (length < 126) {
    header = Buffer.from([0x80 | opcode, length]);
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  socket.write(Buffer.concat([header, payload]));
}

function sendText(socket, value) {
  sendFrame(socket, 0x1, Buffer.from(JSON.stringify(value), 'utf8'));
}

function onExtensionText(conn, text) {
  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    return;
  }
  if (msg?.type === 'hello') {
    const given = Buffer.from(String(msg.token ?? ''), 'utf8');
    const wanted = Buffer.from(token, 'utf8');
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
      log('the extension sent a wrong token; connection closed.');
      conn.socket.end();
      return;
    }
    if (extension && extension !== conn) extension.socket.destroy();
    conn.authed = true;
    extension = conn;
    log('extension connected.');
    return;
  }
  if (!conn.authed) return;
  if (msg?.type === 'ping') {
    sendText(conn.socket, { type: 'pong' });
    return;
  }
  if (msg?.type === 'pong') return;
  if (msg?.type === 'response' || msg?.type === 'error') {
    const waiting = pending.get(msg.id);
    if (!waiting) return;
    pending.delete(msg.id);
    if (msg.type === 'error')
      waiting.reject(new Error(typeof msg.message === 'string' ? msg.message : 'The extension refused the request.'));
    else waiting.resolve(msg.result);
  }
}

function drain(conn) {
  for (;;) {
    const buf = conn.buffer;
    if (buf.length < 2) return;
    const first = buf[0];
    const second = buf[1];
    const fin = (first & 0x80) !== 0;
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let length = second & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (buf.length < 4) return;
      length = buf.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (buf.length < 10) return;
      const big = buf.readBigUInt64BE(2);
      if (big > BigInt(MAX_FRAME_BYTES)) {
        conn.socket.destroy();
        return;
      }
      length = Number(big);
      offset = 10;
    }
    const maskLength = masked ? 4 : 0;
    if (buf.length < offset + maskLength + length) return;
    const mask = masked ? buf.subarray(offset, offset + 4) : null;
    const payload = Buffer.from(buf.subarray(offset + maskLength, offset + maskLength + length));
    if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
    conn.buffer = buf.subarray(offset + maskLength + length);
    if (!fin) {
      conn.socket.destroy();
      return;
    }
    if (opcode === 0x1) onExtensionText(conn, payload.toString('utf8'));
    else if (opcode === 0x8) {
      sendFrame(conn.socket, 0x8, Buffer.alloc(0));
      conn.socket.end();
      return;
    } else if (opcode === 0x9) sendFrame(conn.socket, 0xa, payload);
  }
}

const server = createServer((_req, res) => {
  res.writeHead(426, { 'Content-Type': 'text/plain' });
  res.end('This port serves the Nanobrowser MCP bridge (WebSocket only).');
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  const upgrade = String(req.headers.upgrade ?? '').toLowerCase();
  if (upgrade !== 'websocket' || typeof key !== 'string') {
    socket.destroy();
    return;
  }
  const accept = createHash('sha1')
    .update(key + WS_GUID)
    .digest('base64');
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  const conn = { socket, authed: false, buffer: Buffer.alloc(0) };
  socket.on('data', chunk => {
    conn.buffer = Buffer.concat([conn.buffer, chunk]);
    drain(conn);
  });
  socket.on('close', () => {
    if (extension === conn) {
      extension = null;
      log('extension disconnected.');
      // Calls waiting on the extension cannot finish; fail them now instead of waiting for the timeout.
      for (const [id, waiting] of pending) {
        pending.delete(id);
        waiting.reject(new Error('The Nanobrowser extension disconnected.'));
      }
    }
  });
  socket.on('error', () => socket.destroy());
});

server.on('error', error => {
  if (error.code === 'EADDRINUSE')
    console.error(
      `mcp-bridge: port ${port} is already in use. Stop the other bridge, or pass --port with another port and set the same port in Settings → MCP.`,
    );
  else console.error(`mcp-bridge: ${error.message}`);
  process.exit(1);
});

server.listen(port, '127.0.0.1', () => {
  log(
    `listening on ws://127.0.0.1:${port}. Start the MCP client and enable the MCP bridge in Nanobrowser Settings → MCP.`,
  );
});

function callExtension(method, params, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (!extension || !extension.authed) {
      reject(
        new Error(
          'The Nanobrowser extension is not connected. Keep Chrome open, and turn on the MCP bridge in Nanobrowser Settings → MCP with the same token and port.',
        ),
      );
      return;
    }
    const id = ++nextId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('The Nanobrowser extension did not answer in time.'));
    }, timeoutMs);
    pending.set(id, {
      resolve: value => {
        clearTimeout(timer);
        resolve(value);
      },
      reject: error => {
        clearTimeout(timer);
        reject(error);
      },
    });
    sendText(extension.socket, { type: 'request', id, method, params });
  });
}

function sendMcp(message) {
  stdout.write(JSON.stringify(message) + '\n');
}

async function handleMcp(msg) {
  if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') return;
  const isNotification = msg.id === undefined || msg.id === null;
  if (isNotification) return; // notifications/initialized and friends need no reply
  try {
    let result;
    if (msg.method === 'initialize') {
      const asked = msg.params?.protocolVersion;
      const protocolVersion = typeof asked === 'string' && /^20\d\d-\d\d-\d\d$/.test(asked) ? asked : '2025-06-18';
      result = {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'nanobrowser-bridge', version: VERSION },
      };
    } else if (msg.method === 'ping') {
      result = {};
    } else if (msg.method === 'tools/list') {
      const tools = await callExtension('tools/list', undefined, 15_000);
      result = {
        tools: (Array.isArray(tools) ? tools : []).map(tool => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
        })),
      };
    } else if (msg.method === 'tools/call') {
      const name = msg.params?.name;
      const args = msg.params?.arguments && typeof msg.params.arguments === 'object' ? msg.params.arguments : {};
      if (typeof name !== 'string' || !name) throw new Error('tools/call needs a tool name.');
      const res = await callExtension('tools/call', { name, arguments: args }, 240_000);
      const content = [];
      if (res && typeof res.text === 'string' && res.text) content.push({ type: 'text', text: res.text });
      if (res?.ok && res?.data && typeof res.data.base64 === 'string' && typeof res.data.mimeType === 'string') {
        content.push({ type: 'image', data: res.data.base64, mimeType: res.data.mimeType });
      }
      if (!content.length) content.push({ type: 'text', text: res?.ok ? 'Done.' : 'The call failed.' });
      result = { content, ...(res?.ok === false ? { isError: true } : {}) };
    } else {
      const error = new Error(`Method not found: ${msg.method}`);
      error.code = -32601;
      throw error;
    }
    sendMcp({ jsonrpc: '2.0', id: msg.id, result });
  } catch (error) {
    sendMcp({
      jsonrpc: '2.0',
      id: msg.id,
      error: { code: error.code ?? -32000, message: error.message ?? String(error) },
    });
  }
}

const lines = createInterface({ input: stdin });
lines.on('line', line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return;
  }
  void handleMcp(msg);
});
lines.on('close', () => {
  server.close();
  process.exit(0);
});
