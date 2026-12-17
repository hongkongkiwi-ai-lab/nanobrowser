import { describe, expect, it } from 'vitest';
import { loginFor, parseCsv, vaultHost } from '../vault';
import type { VaultEntry } from '../vault';

const entry = (over: Partial<VaultEntry>): VaultEntry => ({
  id: 'v1',
  name: 'Example',
  url: 'https://example.com/login',
  username: 'me',
  password: 'secret',
  ...over,
});

describe('vaultHost', () => {
  it('reads a host from a URL or a bare host, without www', () => {
    expect(vaultHost('https://www.Example.com/login')).toBe('example.com');
    expect(vaultHost('example.com')).toBe('example.com');
    expect(vaultHost('http://localhost:3000/')).toBe('localhost');
    expect(vaultHost('not a host')).toBeNull();
    expect(vaultHost('')).toBeNull();
  });
});

describe('loginFor', () => {
  it('prefers the exact host, then the longest parent domain', () => {
    const entries = [
      entry({ id: 'parent', url: 'https://example.com' }),
      entry({ id: 'login', url: 'https://login.example.com' }),
      entry({ id: 'other', url: 'https://other.com' }),
    ];
    expect(loginFor(entries, 'https://login.example.com/sign-in')?.id).toBe('login');
    expect(loginFor(entries, 'https://www.example.com/')?.id).toBe('parent');
    expect(loginFor(entries, 'https://shop.login.example.com/')?.id).toBe('login');
    expect(loginFor(entries, 'https://nothing.org/')).toBeNull();
    expect(loginFor(entries, '')).toBeNull();
  });
});

describe('parseCsv', () => {
  it('handles quoted fields, doubled quotes and CRLF', () => {
    const rows = parseCsv('a,b,c\r\n"x, y","he said ""hi""","line\nbreak"\n\n');
    expect(rows).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'he said "hi"', 'line\nbreak'],
    ]);
  });
});
