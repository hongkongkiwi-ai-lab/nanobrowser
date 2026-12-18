import { execFileSync } from 'node:child_process';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defineConfig } from 'wxt';
import react from '@vitejs/plugin-react-swc';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { isChromium, permissionLists } from './src/ui/manifest-permissions';
import type { TargetBrowser } from './src/ui/manifest-permissions';

// The autorun build (fixtures/autorun.mjs) keeps the optional permissions required, unless it is asked to build with the
// product's lists (WXT_PRODUCT_PERMISSIONS), to check the features without them.
const autorun = !!process.env.WXT_AUTORUN_URL;
const productPermissions = !autorun || !!process.env.WXT_PRODUCT_PERMISSIONS;
// The build script sets this for the other browsers; Chrome (and the autorun builds) use dist/.
const target = (process.env.WXT_TARGET as TargetBrowser | undefined) ?? 'chrome';
const nonDefaultTarget = target !== 'chrome';

/**
 * The GitHub repository this build comes from, when it is a fork of the upstream project. The About page names the
 * fork; upstream builds show nothing extra. GitHub Actions sets GITHUB_REPOSITORY; local builds read origin.
 */
function forkRepo(): string {
  let slug = process.env.GITHUB_REPOSITORY?.trim() ?? '';
  if (!slug) {
    try {
      const url = execFileSync('git', ['config', '--get', 'remote.origin.url'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      const match = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/.exec(url);
      slug = match?.[1] ?? '';
    } catch {
      slug = '';
    }
  }
  return /^[^/]+\/[^/]+$/.test(slug) && slug.toLowerCase() !== 'nanobrowser/nanobrowser' ? slug : '';
}


const INLINE_TAGS = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'button', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'i', 'img', 'input',
  'ins', 'kbd', 'label', 'mark', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'select', 'small', 'span', 'strong', 'sub',
  'sup', 'time', 'u', 'var', 'wbr',
]);
const RAW_TAGS = new Set(['script', 'style', 'pre', 'textarea']);

type HtmlToken =
  | { kind: 'tag'; tag: string; closing: boolean; text: string }
  | { kind: 'raw'; text: string }
  | { kind: 'text'; text: string };

/** Splits HTML into tags and text. Raw elements (script, style, pre, textarea) stay whole. */
function htmlTokens(html: string): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  let i = 0;
  while (i < html.length) {
    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html[i] !== '<') {
      const next = html.indexOf('<', i);
      tokens.push({ kind: 'text', text: html.slice(i, next < 0 ? html.length : next) });
      i = next < 0 ? html.length : next;
      continue;
    }
    let end = i + 1;
    let quote = '';
    while (end < html.length) {
      const ch = html[end];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') break;
      end++;
    }
    const text = html.slice(i, Math.min(end + 1, html.length));
    const tag = /^<\/?\s*([a-zA-Z0-9-]+)/.exec(text)?.[1]?.toLowerCase() ?? '';
    const closing = /^<\s*\//.test(text);
    if (RAW_TAGS.has(tag)) {
      const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
      const rest = html.slice(end + 1);
      if (closing) {
        tokens.push({ kind: 'tag', tag, closing: true, text });
        i = end + 1;
      } else {
        const m = closeRe.exec(rest);
        const until = m ? rest.indexOf(m[0]) + m[0].length : rest.length;
        tokens.push({ kind: 'raw', text: text + rest.slice(0, until) });
        i = end + 1 + until;
      }
      if (end + 1 >= html.length) break;
      continue;
    }
    tokens.push({ kind: 'tag', tag, closing, text });
    i = end + 1;
  }
  return tokens;
}

/** Removes comments and whitespace between tags that does not change how the page reads. */
export function minifyHtml(html: string): string {
  const tokens = htmlTokens(html);
  let out = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind !== 'text') {
      out += t.text;
      continue;
    }
    if (!/^\s+$/.test(t.text)) {
      out += t.text;
      continue;
    }
    const prev = tokens[i - 1];
    const next = tokens[i + 1];
    if (!prev || !next) continue;
    if (prev.kind === 'tag' && next.kind === 'tag' && !INLINE_TAGS.has(prev.tag) && !INLINE_TAGS.has(next.tag)) continue;
    out += ' ';
  }
  return out.trim();
}

/** Minifies the HTML files WXT writes (entrypoint pages). Returns the bytes saved. */
async function minifyHtmlDir(dir: string): Promise<number> {
  let saved = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      saved += await minifyHtmlDir(path);
    } else if (entry.name.endsWith('.html')) {
      const before = await readFile(path, 'utf8');
      const after = minifyHtml(before);
      if (after.length !== before.length) {
        await writeFile(path, after);
        saved += before.length - after.length;
      }
    }
  }
  return saved;
}

export default defineConfig({
  imports: false,
  // Unattended development builds (fixtures/autorun.mjs) go elsewhere, so dist/ stays a normal build.
  outDir: nonDefaultTarget
    ? `.output/${target}`
    : !autorun
      ? 'dist'
      : productPermissions
        ? '.output/autorun-product'
        : '.output/autorun',
  outDirTemplate: '',
  alias: {
    '@src': 'src',
  },
  manifest: ({ browser }) => {
    const targetBrowser = browser as TargetBrowser;
    const chromium = isChromium(targetBrowser);
    return {
      // The name, description and the strings Chrome shows itself follow Chrome's language (public/_locales).
      name: '__MSG_extName__',
      description: '__MSG_extDescription__',
      default_locale: 'en',
      ...(chromium ? { minimum_chrome_version: '125' } : {}),
      host_permissions: ['<all_urls>'],
      ...permissionLists(productPermissions ? 'product' : 'autorun', targetBrowser),
      action: { default_icon: 'icon-32.png', default_title: '__MSG_actionTitle__' },
      icons: { 128: 'icon-128.png' },
      commands: {
        'open-panel': { suggested_key: { default: 'Alt+Shift+N' }, description: '__MSG_commandOpenPanel__' },
        'open-test-panel': { description: 'Open the browser control test panel (developers)' },
      },
      ...(browser === 'firefox'
        ? {
            browser_specific_settings: {
              gecko: {
                id: 'super-nanobrowser@hongkongkiwi.dev',
                strict_min_version: '140.0',
              },
            },
          }
        : {}),
    };
  },
  // `pnpm zip` packs dist/ into dist-zip/, outside the folder Chrome loads.
  zip: {
    artifactTemplate: nonDefaultTarget
      ? `../dist-zip/{{name}}-{{version}}-${target}.zip`
      : '../dist-zip/{{name}}-{{version}}.zip',
    exclude: ['**/*.map'],
  },
  hooks: {
    'zip:extension:start': () => mkdir('dist-zip', { recursive: true }).then(() => {}),
    'config:resolved': wxt => {
      // WXT 0.21.4 still installs Unimport's Vite plugin with imports: false; clear its presets.
      wxt.config.imports.presets = [];
      wxt.config.imports.imports = [];
    },
    'build:done': async wxt => {
      if (wxt.config.mode !== 'production') return;
      const saved = await minifyHtmlDir(wxt.config.outDir);
      if (saved > 0) wxt.logger.info(`Minified HTML (-${saved} bytes)`);
    },
    'build:manifestGenerated': (wxt, manifest) => {
      if (manifest.background) (manifest.background as { type?: string }).type = 'module';
      // No panel by default: the worker enables it per tab with a path. Firefox and Safari have no sidePanel; their
      // docked surface is sidebar_action (Firefox), and Safari opens the same document in a window.
      delete (manifest as { side_panel?: unknown }).side_panel;
      if (isChromium(wxt.config.env.browser as TargetBrowser)) return;
      // Firefox and Safari do not know minimum_chrome_version, and WXT's Safari preset adds sidePanel.
      delete (manifest as { minimum_chrome_version?: unknown }).minimum_chrome_version;
      const unsupported = new Set(['debugger', 'sidePanel', 'offscreen', 'tabGroups', 'proxy']);
      const m = manifest as unknown as Record<string, unknown>;
      if (Array.isArray(m.permissions)) m.permissions = m.permissions.filter(p => !unsupported.has(String(p)));
      if (Array.isArray(m.optional_permissions))
        m.optional_permissions = m.optional_permissions.filter(p => !unsupported.has(String(p)));
      const sidebar = { default_panel: 'sidepanel.html', default_title: '__MSG_extName__' };
      if (wxt.config.env.browser === 'firefox') {
        if (!m.sidebar_action) m.sidebar_action = sidebar;
      }
      if (wxt.config.env.browser === 'safari') {
        // Safari has no sidebar_action or sidePanel API: the chat opens in its own window (src/ui/surface.ts).
        delete m.sidebar_action;
        // Safari runs background scripts as a document when both keys are present; a service worker may never start.
        // Chrome ignores `scripts`; Chrome and Safari each get the form they run best.
        const bg = m.background as { service_worker?: string; scripts?: string[]; type?: string } | undefined;
        if (bg?.service_worker) {
          bg.scripts = [bg.service_worker];
          bg.type = 'module';
        }
      }
    },
  },
  vite: env => ({
    define: {
      'import.meta.env.WXT_FORK_REPO': JSON.stringify(forkRepo()),
    },
    plugins: [react()],
    resolve: {
      alias: {
        // puppeteer-core 25 imports @puppeteer/browsers for the `channel` option, which is never used here.
        '@puppeteer/browsers': resolve(import.meta.dirname, 'src/browser-control/host/puppeteer-browsers-stub.ts'),
      },
      conditions: ['browser', 'module', 'import', 'default'],
      mainFields: ['browser', 'module', 'main'],
    },
    css: {
      postcss: {
        plugins: [tailwindcss({ config: resolve(import.meta.dirname, 'tailwind.config.ts') }), autoprefixer()],
      },
    },
    build: {
      sourcemap: env.mode === 'development',
      minify: env.mode === 'production',
    },
  }),
});
