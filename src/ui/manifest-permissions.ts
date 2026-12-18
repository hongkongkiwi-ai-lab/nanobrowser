// The extension's permissions per browser, for the build config, the worker, the pages and the checks.
//
// Four permissions are optional on Chromium: each adds an install warning the old Nanobrowser did not have, and
// Chrome turns an extension off after an update that adds a warning until the user accepts it. Each feature that uses
// one works with less until the user allows it with a click. The autorun build keeps the four required, so the checks
// that save files or group tabs run without a click.
//
// Firefox and Safari do not have chrome.debugger, sidePanel, offscreen or tabGroups. Those browsers get the extension
// UI, providers, chat, memory and settings, but page control and tab grouping stay off there.

export type TargetBrowser = 'chrome' | 'edge' | 'opera' | 'firefox' | 'safari';

/** Chrome, Edge and other Chromium browsers share the chrome.* API set used here. */
export function isChromium(browser: TargetBrowser): boolean {
  return browser === 'chrome' || browser === 'edge' || browser === 'opera';
}

/** Tab group titles and colours, notifications, saving files, and Open on a saved file. */
export const OPTIONAL_PERMISSIONS = [
  'tabGroups',
  'notifications',
  'downloads',
  'downloads.open',
] as const satisfies readonly chrome.runtime.ManifestOptionalPermission[];

export type OptionalPermission = (typeof OPTIONAL_PERMISSIONS)[number];

/** Optional too, but requested from the provider settings, not from the permissions card. */
export const EXTRA_OPTIONAL_PERMISSIONS = ['proxy'] as const;

const CHROMIUM_REQUIRED = [
  'debugger',
  'tabs',
  'sidePanel',
  'storage',
  'webNavigation',
  'unlimitedStorage',
  'alarms',
  'offscreen',
  'contextMenus',
  'scripting',
] as const satisfies readonly chrome.runtime.ManifestPermission[];

/** Firefox and Safari: no debugger (no CDP), no sidePanel (Firefox uses sidebar_action), no offscreen. */
const OTHER_REQUIRED = [
  'tabs',
  'storage',
  'webNavigation',
  'unlimitedStorage',
  'alarms',
  'contextMenus',
  'scripting',
] as const satisfies readonly chrome.runtime.ManifestPermission[];

const OTHER_OPTIONAL = [
  'notifications',
  'downloads',
  'downloads.open',
] as const satisfies readonly chrome.runtime.ManifestOptionalPermission[];

/** Always required. On Chromium none of them adds a warning the old version did not have. */
export const REQUIRED_PERMISSIONS = CHROMIUM_REQUIRED;

export interface PermissionLists {
  permissions: chrome.runtime.ManifestPermission[];
  optional_permissions: chrome.runtime.ManifestOptionalPermission[];
}

/** The manifest's two lists for a build and a browser. */
export function permissionLists(build: 'product' | 'autorun', browser: TargetBrowser = 'chrome'): PermissionLists {
  if (!isChromium(browser)) {
    // Firefox and Safari get the features they support as required permissions; there is no optional card there yet.
    return { permissions: [...OTHER_REQUIRED, ...OTHER_OPTIONAL], optional_permissions: [] };
  }
  return build === 'product'
    ? {
        permissions: [...CHROMIUM_REQUIRED],
        optional_permissions: [
          ...OPTIONAL_PERMISSIONS,
          ...EXTRA_OPTIONAL_PERMISSIONS,
        ] as chrome.runtime.ManifestOptionalPermission[],
      }
    : { permissions: [...CHROMIUM_REQUIRED, ...OPTIONAL_PERMISSIONS], optional_permissions: [] };
}
