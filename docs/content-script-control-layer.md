# Page control on Firefox and Safari

## Problem

The browser control layer uses `chrome.debugger` and CDP through Puppeteer. Chrome and Edge have both. Firefox
has no `chrome.debugger` API, and Safari does not expose CDP to web extensions.

The extension builds and runs on Firefox and Safari today. The chat, settings, model providers, voice input, memory,
vault, bridge and other UI features work. Page control does not: attaching the layer returns `PAGE_NOT_SUPPORTED`.

This plan describes a second page-control backend that works without CDP. It is downstream work and is not part of any
upstream pull request.

## What stays the same

The layer invariants still hold. This backend must not weaken them.

1. One identity. An action targets the element the agent was shown.
2. Refs fail closed. A ref belongs to one document and one observation.
3. Retries happen before dispatch. After an input event is sent, no second event is sent automatically.
4. No hidden substitution. Any fallback mechanism is chosen before dispatch and named in the receipt.
5. Three outcomes are reported separately: input dispatched, page reacted, expected state reached.
6. Observation is read-only.
7. Degrade loudly. Partial captures and truncation are explicit.
8. Bounded everything. Every wait and list has a budget.
9. State is disposable. Navigation, extension reload and tab close clear refs and sessions.
10. No model inside the layer.
11. Consequential actions need a person: submit, pay, delete, secret input and `prompt` dialogs stay user steps in
    every permission mode. Agent page script needs approval on every supported browser.

The current layer keeps `chrome.debugger` as its only CDP transport. This plan adds a non-CDP backend; it does not add
a WebSocket CDP client, a daemon, a CLI or another external entry point.

## Backend shape

Today `src/browser-control/core/controller.ts` talks to a host adapter built on Puppeteer and `chrome.debugger`. Split
the host behind one internal interface, `PageHost`:

- `attach(tabId)` and `detach()`
- `frames()`: frame ids, urls and parent ids
- `observe(frameId, options)`: compact DOM snapshot with refs
- `interact(frameId, action)`: click, type, select, scroll, hover, upload
- `navigate(frameId, url)` and wait for load or quiet
- `screenshot(tabId, rect?)`
- `dialog(frameId, action)`

The existing CDP host implements it with raw CDP commands sent to the session Puppeteer reports. A new content-script
host implements the same interface without CDP.

`src/extension/layer.ts` picks the backend from capabilities:

| Browser | Backend |
| --- | --- |
| Chrome, Edge | CDP host (`chrome.debugger` + Puppeteer) |
| Firefox | Content-script host |
| Safari | Content-script host, with the limits listed below |

On Firefox and Safari the `PAGE_NOT_SUPPORTED` guard in `src/browser-control/host/connection.ts` is replaced by this
selection. The guard remains for any browser without either backend.

## The in-page probe

All page code lives in one content script, built from `src/browser-control/probe` or a new sibling probe. No agent
code runs in the page. The probe runs in the content-script isolated world in every frame that the host injects.

The probe exposes a small structured protocol over `browser.runtime.connect` or `tabs.sendMessage`:

- `observe`: walks the DOM inside the viewport and a bounded margin, computes visibility and hit points, numbers
  interactive elements, and returns text, roles, labels, bounds and a document generation token.
- `interact`: takes a ref, an action and optional options. It checks that the ref is in the current generation before
  it dispatches anything. It dispatches one input path and returns what it dispatched.
- `query`: checks state after an action without dispatching input.

Element identity is a `WeakMap<Element, number>` plus a per-document generation counter. A navigation, frame swap or
reload creates a new generation. Refs from an old generation fail with `REF_STALE`; refs the host never returned fail
with `REF_UNKNOWN`. No selector lookup from agent input is allowed.

Perception reuses the existing compaction rules: same size budgets, same truncation markers, same secret masking for
password, payment-card and one-time-code fields. The snapshot schema stays identical so existing agent tools and
tests apply to both backends.

## Frames and tabs

`browser.webNavigation.getAllFrames` gives the frame tree (frame ids, parent, URL). `browser.scripting.executeScript`
injects the probe into each frame the tab exposes. Cross-origin iframes each get their own isolated probe. Messages carry
the tab id and frame id; the host maps a frame id to a probe connection.

This is not a parallel CDP registry: there are no CDP sessions to track. The frame tree is the browser's own
`webNavigation` view, and any frame without a live probe is reported as unobservable instead of guessed. Frames that
the browser refuses to inject are listed in the observation receipt as skipped.

Puppeteer stays the frame manager for the CDP backend. The content-script backend replaces that role only where
Puppeteer cannot run.

## Actions and limits

- Click: focus the element, then use the native activation path (`element.click()` where it applies, pointer and
  mouse events in sequence for others). Receipts name the path used. Synthetic events have `isTrusted = false`; some
  sites ignore them. The layer reports "input dispatched" separately from "page reacted" and does not retry.
- Type and select: set value through the native setter, then dispatch `input` and `change` events and key events.
  Contenteditable uses selection and `beforeinput`/`input`. Rich editors that demand trusted key events may reject the
  input; that is reported, not hidden.
- Upload: the file picker cannot be driven from a content script. A bounded best effort can create a `File` from the
  extension's blob and dispatch `change` with a `DataTransfer`; sites that require a real picker fail and the receipt
  says so. Chrome/Edge keep CDP upload.
- Scroll and hover: DOM and wheel/mouse events inside the frame; observation confirms the new viewport.
- Navigate: extension `tabs.update` or frame URL change where allowed, then wait for the probe in the new document with
  the normal deadline.
- Dialogs: `alert` and `confirm` cannot be intercepted after the fact from an isolated content script. The probe can
  hook common dialog methods in the page's own world through a declared manifest script at document start, and report a
  pending dialog to the host. `prompt` stays a user step in every mode. If the hook is missing, dialogs are reported as
  unsupported, never auto-accepted.
- Screenshot: `browser.tabs.captureVisibleTab` covers the viewport. Full-page screenshots use bounded scroll captures
  stitched in the extension, with overlap and clipping; very tall pages are truncated and say so.
- Downloads and file saving keep the extension download path already used on Firefox and Safari.

## Policy and security

- Approval rules stay in the extension host, above the probe. The probe never decides whether an action is allowed.
- Agent-supplied page script remains disabled for the agent's sessions on every browser; it still needs explicit user
  approval when the test panel uses it.
- The probe accepts only typed messages with a command name, frame id, ref and bounded arguments. It never evaluates
  strings from the agent.
- Secret fields are masked in observations. The probe does not send a field's value for password, payment-card or
  one-time-code inputs.
- Page text crosses the same page-content boundary markers as today. Page content is data, never instructions.
- PRIVACY.md already lists page content as data sent to the chosen model provider; no new data flow is introduced by
  this backend.

## Code layout

- `src/browser-control/host/page-host.ts`: the backend-neutral interface and capability flags.
- `src/browser-control/host/cdp/`: the current Puppeteer + `chrome.debugger` adapter.
- `src/browser-control/host/content/`: injector, frame directory, message transport and capability checks.
- `src/browser-control/probe-content/`: the in-page probe built to a string constant, same pattern as
  `src/browser-control/probe`.
- `src/extension/layer.ts`: picks the backend per browser from capabilities.
- `src/ui/manifest-permissions.ts`, `wxt.config.ts`: `scripting` is already required; verify Firefox and Safari keep
  host access and do not gain Chrome-only permissions.

The layer's import rule holds: nothing under `src/browser-control/` imports from outside it.

## Milestones

1. Extract `PageHost` from the current host and keep the CDP backend behavior unchanged. Tests use a fake host.
2. Add the content probe protocol and the Firefox host: inject, list frames, observe read-only and fail closed on stale
   refs.
3. Add interaction: click, type, select, scroll and hover with three-part receipts. Run the fixture scenarios that do
   not need uploads or dialogs.
4. Add navigation waits, reload/close invalidation, tab targeting and frame routing.
5. Add screenshots, upload best effort, dialog hook and explicit unsupported results.
6. Enable the same tests on Safari through its web extension converter, documenting each Safari limit. Update README,
   PRIVACY.md if needed, and the test panel.

## Test plan

- Unit tests for probe output compaction over recorded DOM fixtures, plus ref generation and masking rules.
- Unit tests for the host message routing, budgets, stale-state handling and capability table.
- Fixture pages and manual test panel scenarios for click, type, select, scroll, frames, shadow DOM, navigation and
  permission prompts.
- Browser checks run in Chrome/Edge as today; Firefox checks run through web-ext/Firefox for Testing; Safari is manual
  with a short checklist until its runner exists.
- Every scenario asserts the three outcomes separately and that no automatic retry happens after dispatch.

## Out of scope

Video input, OS control, remote CDP, an MCP bridge entry point, a second agent design, and any browser other than
Firefox and Safari for this backend.
