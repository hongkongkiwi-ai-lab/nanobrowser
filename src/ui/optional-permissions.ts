// The optional Chrome permissions on the extension's pages: which ones the user has allowed, and one request for all
// four, made only from a user's click.
import { useEffect, useState } from 'react';
import { OPTIONAL_PERMISSIONS } from './manifest-permissions';
import type { OptionalPermission } from './manifest-permissions';

export { OPTIONAL_PERMISSIONS };
export type { OptionalPermission };

export type GrantedPermissions = Record<OptionalPermission, boolean>;

/** The optional permissions this browser can actually grant: no tab groups on Firefox or Safari. */
export function supportedOptionalPermissions(): OptionalPermission[] {
  const api = globalThis.chrome as Partial<typeof chrome> | undefined;
  return OPTIONAL_PERMISSIONS.filter(p => {
    if (p === 'tabGroups') return !!api?.tabGroups;
    if (p === 'notifications') return !!api?.notifications;
    if (p === 'downloads' || p === 'downloads.open') return !!api?.downloads;
    return true;
  });
}

/** Which of the four are allowed now. */
export async function grantedPermissions(): Promise<GrantedPermissions> {
  const entries = await Promise.all(
    OPTIONAL_PERMISSIONS.map(
      async p =>
        [
          p,
          supportedOptionalPermissions().includes(p) &&
            (await chrome.permissions.contains({ permissions: [p] }).catch(() => false)),
        ] as const,
    ),
  );
  return Object.fromEntries(entries) as GrantedPermissions;
}

/**
 * Which of the four are allowed, read when the page opens and again whenever one is allowed or removed. `null` until
 * the first read.
 */
export function useGrantedPermissions(): GrantedPermissions | null {
  const [granted, setGranted] = useState<GrantedPermissions | null>(null);
  useEffect(() => {
    let live = true;
    const read = () => void grantedPermissions().then(g => live && setGranted(g));
    read();
    chrome.permissions.onAdded.addListener(read);
    chrome.permissions.onRemoved.addListener(read);
    return () => {
      live = false;
      chrome.permissions.onAdded.removeListener(read);
      chrome.permissions.onRemoved.removeListener(read);
    };
  }, []);
  return granted;
}

/** True when every permission this browser supports is allowed. */
export function allGranted(granted: GrantedPermissions | null): boolean {
  return !!granted && supportedOptionalPermissions().every(p => granted[p]);
}

/**
 * Asks Chrome for the permissions in one dialog, all four unless told which. Call it first thing in a click handler,
 * with no `await` before it: Chrome accepts the request only while the click lasts. Resolves to whether they were
 * allowed; a refusal by the user or by Chrome resolves to false.
 */
export function requestOptionalPermissions(
  permissions: readonly OptionalPermission[] = OPTIONAL_PERMISSIONS,
): Promise<boolean> {
  const supported = supportedOptionalPermissions();
  const asked = permissions.filter(p => supported.includes(p));
  if (!asked.length) return Promise.resolve(false);
  try {
    return chrome.permissions.request({ permissions: [...asked] }).catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}
