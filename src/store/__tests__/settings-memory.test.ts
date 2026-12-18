import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, mergeSettings } from '../settings';

describe('hosted memory settings', () => {
  it('defaults to local memory with the nanobrowser user id', () => {
    expect(mergeSettings({}).memoryProvider).toBe('local');
    expect(mergeSettings({}).memoryHostedUserId).toBe('nanobrowser');
  });

  it('accepts each supported hosted platform and rejects unknown ones', () => {
    expect(mergeSettings({ memoryProvider: 'mem0' }).memoryProvider).toBe('mem0');
    expect(mergeSettings({ memoryProvider: 'zep' }).memoryProvider).toBe('zep');
    expect(mergeSettings({ memoryProvider: 'supermemory' }).memoryProvider).toBe('supermemory');
    expect(mergeSettings({ memoryProvider: 'bogus' }).memoryProvider).toBe('local');
  });

  it('keeps the user id stored by the first hosted-memory build', () => {
    expect(mergeSettings({ memoryMem0UserId: '  alice  ' }).memoryHostedUserId).toBe('alice');
    expect(mergeSettings({ memoryHostedUserId: 'bob', memoryMem0UserId: 'alice' }).memoryHostedUserId).toBe('bob');
  });

  it('falls back to the default user id when the stored value is empty or wrongly typed', () => {
    expect(mergeSettings({ memoryHostedUserId: '   ' }).memoryHostedUserId).toBe(DEFAULT_SETTINGS.memoryHostedUserId);
    expect(mergeSettings({ memoryHostedUserId: 42 }).memoryHostedUserId).toBe(DEFAULT_SETTINGS.memoryHostedUserId);
  });
});
