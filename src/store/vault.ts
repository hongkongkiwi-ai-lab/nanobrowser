// The password vault: logins the agent may fill only when the user turns on password manager access in
// Settings → Passwords. The vault is encrypted with a passphrase (PBKDF2 + AES-GCM) and kept in
// chrome.storage.local; the unlocked key lives in chrome.storage.session, which Chrome clears on restart.
export interface VaultEntry {
  id: string;
  name: string;
  url: string;
  username: string;
  password: string;
}

interface VaultFile {
  version: 1;
  salt: string;
  iv: string;
  data: string;
}

export interface VaultState {
  exists: boolean;
  unlocked: boolean;
  count: number;
}

const STORAGE_KEY = 'nb.vault';
const SESSION_KEY = 'nb.vaultKey';
const ITERATIONS = 210_000;
const MAX_ENTRIES = 500;
const MIN_PASSPHRASE = 8;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function deriveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
}

async function rawKey(key: CryptoKey): Promise<string> {
  return toBase64(new Uint8Array(await crypto.subtle.exportKey('raw', key)));
}

async function keyFromRaw(raw: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', fromBase64(raw) as BufferSource, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

async function readFile(): Promise<VaultFile | null> {
  const got = await chrome.storage.local.get(STORAGE_KEY);
  const value = got[STORAGE_KEY] as VaultFile | undefined;
  return value && value.version === 1 ? value : null;
}

async function sessionKey(): Promise<CryptoKey | null> {
  const got = await chrome.storage.session.get(SESSION_KEY);
  const raw = got[SESSION_KEY];
  return typeof raw === 'string' && raw ? keyFromRaw(raw) : null;
}

async function seal(entries: VaultEntry[], key: CryptoKey, salt: Uint8Array): Promise<VaultFile> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    encoder.encode(JSON.stringify(entries)),
  );
  return { version: 1, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(new Uint8Array(cipher)) };
}

async function open(file: VaultFile, key: CryptoKey): Promise<VaultEntry[]> {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(file.iv) as BufferSource },
    key,
    fromBase64(file.data) as BufferSource,
  );
  const parsed = JSON.parse(decoder.decode(plain)) as unknown;
  if (!Array.isArray(parsed)) throw new Error('The vault is damaged.');
  return parsed
    .filter(
      (item): item is VaultEntry =>
        !!item &&
        typeof item === 'object' &&
        typeof (item as VaultEntry).id === 'string' &&
        typeof (item as VaultEntry).url === 'string' &&
        typeof (item as VaultEntry).username === 'string' &&
        typeof (item as VaultEntry).password === 'string',
    )
    .map(item => ({ ...item, name: typeof item.name === 'string' ? item.name : '' }));
}

/** Whether a vault exists and whether its key is in this browser session. */
export async function vaultState(): Promise<VaultState> {
  const file = await readFile();
  if (!file) return { exists: false, unlocked: false, count: 0 };
  const key = await sessionKey();
  if (!key) return { exists: true, unlocked: false, count: 0 };
  try {
    return { exists: true, unlocked: true, count: (await open(file, key)).length };
  } catch {
    return { exists: true, unlocked: false, count: 0 };
  }
}

export async function createVault(passphrase: string): Promise<void> {
  if (passphrase.trim().length < MIN_PASSPHRASE) {
    throw new Error(`Use a passphrase of at least ${MIN_PASSPHRASE} characters.`);
  }
  if (await readFile()) throw new Error('A vault already exists. Unlock it instead.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(passphrase, salt);
  await chrome.storage.local.set({ [STORAGE_KEY]: await seal([], key, salt) });
  await chrome.storage.session.set({ [SESSION_KEY]: await rawKey(key) });
}

export async function unlockVault(passphrase: string): Promise<void> {
  const file = await readFile();
  if (!file) throw new Error('There is no vault yet.');
  const key = await deriveKey(passphrase, fromBase64(file.salt));
  try {
    await open(file, key);
  } catch {
    throw new Error('Wrong passphrase.');
  }
  await chrome.storage.session.set({ [SESSION_KEY]: await rawKey(key) });
}

export async function lockVault(): Promise<void> {
  await chrome.storage.session.remove(SESSION_KEY);
}

export async function deleteVault(): Promise<void> {
  await chrome.storage.local.remove(STORAGE_KEY);
  await chrome.storage.session.remove(SESSION_KEY);
}

/** The decrypted entries; throws when the vault is locked or missing. */
export async function readVault(): Promise<VaultEntry[]> {
  const file = await readFile();
  if (!file) throw new Error('There is no vault yet. Create one in Settings → Passwords.');
  const key = await sessionKey();
  if (!key) throw new Error('The vault is locked. Unlock it in Settings → Passwords.');
  return open(file, key);
}

async function writeVault(entries: VaultEntry[]): Promise<void> {
  const file = await readFile();
  if (!file) throw new Error('There is no vault yet.');
  const key = await sessionKey();
  if (!key) throw new Error('The vault is locked.');
  await chrome.storage.local.set({ [STORAGE_KEY]: await seal(entries, key, fromBase64(file.salt)) });
}

/** The hostname of a saved address, made from a URL or a bare host. Null when it has none. */
export function vaultHost(value: string): string | null {
  const text = value.trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    return host.includes('.') || host === 'localhost' ? host : null;
  } catch {
    return null;
  }
}

export async function addVaultEntry(input: {
  name?: string;
  url: string;
  username: string;
  password: string;
}): Promise<VaultEntry> {
  const url = input.url.trim();
  if (!vaultHost(url)) throw new Error('Enter the site address, such as example.com.');
  const username = input.username.trim();
  if (!username) throw new Error('Enter a username.');
  if (!input.password) throw new Error('Enter a password.');
  const entries = await readVault();
  const host = vaultHost(url);
  if (entries.some(e => vaultHost(e.url) === host && e.username === username)) {
    throw new Error('This login is already in the vault.');
  }
  if (entries.length >= MAX_ENTRIES) throw new Error(`The vault holds at most ${MAX_ENTRIES} logins.`);
  const entry: VaultEntry = {
    id: `v${crypto.randomUUID()}`,
    name: input.name?.trim().slice(0, 80) || host || url,
    url,
    username,
    password: input.password,
  };
  await writeVault([...entries, entry]);
  return entry;
}

export async function deleteVaultEntry(id: string): Promise<void> {
  const entries = await readVault();
  await writeVault(entries.filter(e => e.id !== id));
}

/** The saved login for a page: the exact host first, then the longest saved parent domain. */
export function loginFor(entries: readonly VaultEntry[], pageUrl: string): VaultEntry | null {
  const host = vaultHost(pageUrl);
  if (!host) return null;
  const hosts = entries.map(entry => ({ entry, host: vaultHost(entry.url) })).filter(x => x.host !== null);
  const exact = hosts.find(x => x.host === host);
  if (exact) return exact.entry;
  const parent = hosts
    .filter(x => host.endsWith(`.${x.host}`))
    .sort((a, b) => (b.host?.length ?? 0) - (a.host?.length ?? 0))[0];
  return parent?.entry ?? null;
}

/** One CSV row per record; quoted fields may hold commas and doubled quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else if (ch !== '\r') field += ch;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter(r => r.some(cell => cell.trim() !== ''));
}

const CSV_COLUMNS: Record<string, 'url' | 'username' | 'password' | 'name'> = {
  url: 'url',
  website: 'url',
  origin: 'url',
  login_uri: 'url',
  'login uri': 'url',
  username: 'username',
  login: 'username',
  login_username: 'username',
  email: 'username',
  password: 'password',
  login_password: 'password',
  name: 'name',
  title: 'name',
  'item name': 'name',
};

/**
 * Adds logins from an exported CSV: 1Password, Bitwarden, LastPass and Chrome all export these columns. Rows
 * without a web address, username or password are skipped. Returns how many were added and skipped.
 */
export async function importVaultCsv(text: string): Promise<{ added: number; skipped: number }> {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('The CSV has no data rows.');
  const header = rows[0].map(cell => cell.trim().toLowerCase());
  const column: Partial<Record<'url' | 'username' | 'password' | 'name', number>> = {};
  header.forEach((label, index) => {
    const kind = CSV_COLUMNS[label];
    if (kind && column[kind] === undefined) column[kind] = index;
  });
  if (column.url === undefined || column.username === undefined || column.password === undefined) {
    throw new Error('The CSV needs URL, username and password columns.');
  }
  const entries = await readVault();
  const seen = new Set(entries.map(e => `${vaultHost(e.url) ?? ''}\u0000${e.username}`));
  let added = 0;
  let skipped = 0;
  for (const row of rows.slice(1)) {
    const url = (row[column.url] ?? '').trim();
    const username = (row[column.username] ?? '').trim();
    const password = row[column.password] ?? '';
    const host = vaultHost(url);
    const key = `${host ?? ''}\u0000${username}`;
    if (!host || !username || !password || seen.has(key) || entries.length >= MAX_ENTRIES) {
      skipped++;
      continue;
    }
    seen.add(key);
    entries.push({
      id: `v${crypto.randomUUID()}`,
      name: (column.name !== undefined ? row[column.name] : '').trim().slice(0, 80) || host,
      url,
      username,
      password,
    });
    added++;
  }
  if (added) await writeVault(entries);
  return { added, skipped };
}
