// The chat surface, per browser. Chrome and Edge use the tab's side panel; Firefox uses the sidebar; Safari opens
// the same chat document in a window. `chrome.sidePanel.open` and `sidebarAction.open` are accepted only inside the
// user's gesture, so the call is synchronous in the handler, before any await.
import { canClosePanel, closePanel, hasSidePanel, openPanel as openSurface, PANEL_PATH } from '@src/ui/surface';

export { PANEL_PATH };
const TEST_PANEL_PATH = 'testpanel.html';

/** Opens the chat (or the test panel) on a tab. Must be called synchronously in a user gesture. */
export function openPanel(tabId: number, path: string = PANEL_PATH): void {
  openSurface(tabId, path);
}

if (hasSidePanel()) {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => undefined);
}

/**
 * The panel each window shows, and the tab it belongs to: null when it is the window's panel. Chrome 141+ reports opens
 * and closes, and that is what lets the shortcut toggle; on older Chrome the map stays empty and the shortcut only
 * opens, as before.
 */
const shown = new Map<number, number | null>();

function trackPanels(): void {
  if (!canClosePanel()) return;
  chrome.sidePanel.onOpened!.addListener(info => shown.set(info.windowId, info.tabId ?? null));
  chrome.sidePanel.onClosed!.addListener(info => shown.delete(info.windowId));
  // A worker that starts while the panel is open saw no event for it: take what is open now.
  void chrome.runtime
    .getContexts({ contextTypes: ['SIDE_PANEL'] })
    .then(contexts => {
      for (const context of contexts) if (context.windowId >= 0) shown.set(context.windowId, null);
    })
    .catch(() => undefined);
}
trackPanels();

/** The shortcut: opens the panel, or closes the one this tab shows. */
function togglePanel(tab: chrome.tabs.Tab): void {
  if (tab.id === undefined) return;
  const open = shown.get(tab.windowId);
  if (open === undefined) {
    openPanel(tab.id);
    return;
  }
  // Closing needs no gesture. A panel seeded from the contexts before its tab was known is closed as the tab's.
  const options = open === null ? { windowId: tab.windowId } : { tabId: open };
  if (typeof chrome.sidePanel?.close !== 'function') return;
  void chrome.sidePanel.close(options).catch(() => {
    if (options.tabId === undefined) closePanel({ tabId: tab.id! });
  });
}

// Firefox's action click opens the sidebar through sidebarAction.open, which the action's own manifest behaviour
// may also do; guard so a browser with no action (unlikely) does not stop the worker.
chrome.action?.onClicked.addListener(tab => {
  if (tab.id !== undefined) openPanel(tab.id);
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (tab?.id === undefined) return;
  if (command === 'open-panel') togglePanel(tab);
  // The layer's test panel is a developer tool; it has no button.
  if (command === 'open-test-panel') openPanel(tab.id, TEST_PANEL_PATH);
});
