// The approval window for an external MCP client: shows what the client asks to do and lets the user approve or
// decline it. The request details live in chrome.storage.session under the id in the page's query string.
import '@src/ui/browser-api';
interface ApprovalDetail {
  heading: string;
  lines: string[];
  approve: string;
  decline: string;
}

const root = document.getElementById('app-container')!;
const id = new URLSearchParams(location.search).get('id') ?? '';
const key = `nb.bridgePrompt.${id}`;
const ANSWER = 'nb-bridge-answer';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, style: Partial<CSSStyleDeclaration>, text?: string) {
  const node = document.createElement(tag);
  Object.assign(node.style, style);
  if (text !== undefined) node.textContent = text;
  return node;
}

function render(detail: ApprovalDetail | undefined): void {
  root.replaceChildren();
  const wrap = el('main', {
    fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
    padding: '20px',
    color: '#1f2328',
    lineHeight: '1.45',
    maxWidth: '480px',
    margin: '0 auto',
  });
  if (!detail) {
    wrap.append(el('p', {}, 'This request has already ended. You can close this window.'));
    root.append(wrap);
    return;
  }
  wrap.append(
    el('h1', { fontSize: '18px', margin: '0 0 12px' }, detail.heading),
    el(
      'p',
      { fontSize: '13px', color: '#57606a', margin: '0 0 12px' },
      'An external MCP client connected to Super Nanobrowser asks for this.',
    ),
  );
  const list = el('div', {
    background: '#f6f8fa',
    border: '1px solid #d0d7de',
    borderRadius: '6px',
    padding: '10px 12px',
    fontSize: '13px',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    margin: '0 0 16px',
  });
  for (const line of detail.lines) list.append(el('div', { margin: '2px 0' }, line));
  wrap.append(list);

  const row = el('div', { display: 'flex', gap: '8px', justifyContent: 'flex-end' });
  const button = (label: string, primary: boolean, answer: boolean) => {
    const b = el(
      'button',
      {
        padding: '7px 14px',
        borderRadius: '6px',
        border: primary ? '1px solid #0969da' : '1px solid #d0d7de',
        background: primary ? '#0969da' : '#ffffff',
        color: primary ? '#ffffff' : '#1f2328',
        fontSize: '13px',
        cursor: 'pointer',
      },
      label,
    );
    b.type = 'button';
    b.addEventListener('click', () => {
      void chrome.runtime.sendMessage({ type: ANSWER, id, answer }).finally(() => window.close());
    });
    return b;
  };
  row.append(button(detail.decline, false, false), button(detail.approve, true, true));
  wrap.append(row);
  root.append(wrap);
}

void chrome.storage.session.get(key).then(stored => {
  render(stored[key] as ApprovalDetail | undefined);
});
