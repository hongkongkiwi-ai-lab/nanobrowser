// The manifest's permission lists. The product must not require a permission that adds an install warning the old
// Nanobrowser did not have, or Chrome turns it off on update until the user accepts; the autorun build requires them,
// so its checks run without a click.
import { describe, expect, it } from 'vitest';
import { EXTRA_OPTIONAL_PERMISSIONS, OPTIONAL_PERMISSIONS, isChromium, permissionLists } from '../manifest-permissions';

const FOUR = ['tabGroups', 'notifications', 'downloads', 'downloads.open'];

describe('manifest permission lists', () => {
  it('the product makes the four optional and requires none of them', () => {
    const product = permissionLists('product');
    expect([...OPTIONAL_PERMISSIONS].sort()).toEqual([...FOUR].sort());
    for (const p of FOUR) expect(product.permissions).not.toContain(p);
    expect([...product.optional_permissions].sort()).toEqual([...FOUR, ...EXTRA_OPTIONAL_PERMISSIONS].sort());
  });

  it('the product requires scripting, for the page border, and does not ask for activeTab', () => {
    const product = permissionLists('product');
    expect(product.permissions).toContain('scripting');
    expect(product.permissions).not.toContain('activeTab');
    expect(product.optional_permissions).not.toContain('activeTab');
  });

  it('the autorun build requires the four and has nothing optional', () => {
    const autorun = permissionLists('autorun');
    for (const p of FOUR) expect(autorun.permissions).toContain(p);
    expect(autorun.optional_permissions).toEqual([]);
  });

  it('both builds require the same other permissions', () => {
    const others = (list: string[]) => list.filter(p => !FOUR.includes(p)).sort();
    expect(others(permissionLists('product').permissions)).toEqual(others(permissionLists('autorun').permissions));
  });

  it('Firefox and Safari get no Chrome-only permissions', () => {
    for (const browser of ['firefox', 'safari'] as const) {
      const lists = permissionLists('product', browser);
      for (const p of ['debugger', 'sidePanel', 'offscreen', 'tabGroups', 'proxy']) {
        expect(lists.permissions).not.toContain(p);
        expect(lists.optional_permissions).not.toContain(p);
      }
      expect(lists.permissions).toContain('tabs');
      expect(lists.permissions).toContain('storage');
      expect(lists.permissions).toContain('scripting');
    }
  });

  it('Edge uses the Chromium lists', () => {
    expect(isChromium('chrome')).toBe(true);
    expect(isChromium('edge')).toBe(true);
    expect(isChromium('firefox')).toBe(false);
    expect(isChromium('safari')).toBe(false);
    expect(permissionLists('product', 'edge')).toEqual(permissionLists('product', 'chrome'));
  });
});
