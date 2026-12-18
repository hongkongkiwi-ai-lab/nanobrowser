// The extension's chat surface differs by browser. Chrome and Edge have a side panel per tab (chrome.sidePanel).
// Firefox has one sidebar per window (sidebarAction). Safari has neither, so the chat opens in its own window.
// The chat document is the same in each.
export const PANEL_PATH = 'sidepanel.html';

type SidebarAction = { open?: () => Promise<void> | void; close?: () => Promise<void> | void };
type Ext = typeof chrome & { sidebarAction?: SidebarAction };

function ext(): Ext | undefined {
  return (globalThis as unknown as { chrome?: Ext }).chrome;
}

export function hasSidePanel(): boolean {
  return typeof ext()?.sidePanel?.open === 'function';
}

function sidebarAction(): SidebarAction | undefined {
  const g = globalThis as unknown as { browser?: Ext; chrome?: Ext };
  return g.browser?.sidebarAction ?? g.chrome?.sidebarAction;
}

/** Enables the tab's panel with a path (Chrome and Edge only). */
export function enablePanel(tabId: number, path: string = PANEL_PATH): void {
  const sidePanel = ext()?.sidePanel;
  if (typeof sidePanel?.setOptions === 'function') {
    void sidePanel.setOptions({ tabId, path, enabled: true }).catch(() => undefined);
  }
}

/** Disables the tab's panel (Chrome and Edge only). */
export function disablePanel(tabId: number): void {
  const sidePanel = ext()?.sidePanel;
  if (typeof sidePanel?.setOptions === 'function') {
    void sidePanel.setOptions({ tabId, enabled: false }).catch(() => undefined);
  }
}

/**
 * Opens the chat on a tab. Must be called synchronously inside a user gesture: both sidePanel.open and
 * sidebarAction.open accept only that.
 */
export function openPanel(tabId: number, path: string = PANEL_PATH): void {
  const e = ext();
  if (!e) return;
  enablePanel(tabId, path);
  if (hasSidePanel()) {
    e.sidePanel.open({ tabId }).catch(error => console.warn('[panel] open failed', error));
    return;
  }
  // Firefox's sidebar always shows sidepanel.html; the test panel has no sidebar and opens in a window.
  const sidebar = sidebarAction();
  if (path === PANEL_PATH && typeof sidebar?.open === 'function') {
    try {
      void Promise.resolve(sidebar.open()).catch(error => console.warn('[panel] sidebar open failed', error));
    } catch (error) {
      console.warn('[panel] sidebar open failed', error);
    }
    return;
  }
  // Safari and any browser with no docked panel: the chat opens in its own window.
  try {
    void e.windows
      .create({ url: e.runtime.getURL(`/${path}`), type: 'popup', width: 420, height: 760 })
      .catch(error => console.warn('[panel] window open failed', error));
  } catch (error) {
    console.warn('[panel] window open failed', error);
  }
}

/** Whether a docked side panel API exists to close (Chrome 141+). */
export function canClosePanel(): boolean {
  const sidePanel = ext()?.sidePanel as typeof chrome.sidePanel | undefined;
  return typeof sidePanel?.close === 'function' && !!sidePanel.onOpened && !!sidePanel.onClosed;
}

export function closePanel(options: { tabId?: number; windowId?: number }): void {
  const sidePanel = ext()?.sidePanel as typeof chrome.sidePanel | undefined;
  if (typeof sidePanel?.close !== 'function') return;
  const close = sidePanel.close as (opts: unknown) => Promise<void>;
  void close.call(sidePanel, options).catch(() => undefined);
}
