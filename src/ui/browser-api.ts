// One extension API namespace for every browser. Chrome and Edge expose `chrome.*` with promises. Firefox and Safari
// expose the promise-based `browser` namespace (and a callback-based `chrome` namespace). Point `chrome` at `browser`
// once, before any other module runs, so the same `chrome.*` calls work everywhere.
const g = globalThis as typeof globalThis & { browser?: unknown; chrome?: unknown };
if (g.browser && typeof g.browser === 'object') {
  try {
    Object.defineProperty(g, 'chrome', { value: g.browser, configurable: true, writable: true });
  } catch {
    try {
      g.chrome = g.browser;
    } catch {
      // A frozen global leaves the callback-based namespace; the build only ships where this runs.
    }
  }
}

export {};
