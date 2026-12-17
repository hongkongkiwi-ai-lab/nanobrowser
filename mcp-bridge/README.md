# Nanobrowser MCP bridge

This companion lets an MCP client outside the browser use Nanobrowser's browser tools. The client talks MCP over
stdio to this script. The script talks to the extension over a WebSocket on `127.0.0.1`. It needs Node 24 and no
dependencies.

## Setup

1. Load the extension. In Chrome, open **Nanobrowser settings → MCP**.
2. Turn on **MCP bridge**. The extension makes a token. Keep the port (default `8790`) or set your own.
3. Start the companion with the same token and port:

   ```sh
   node mcp-bridge/index.mjs --port 8790 --token <token>
   ```

   The token can also come from `NB_BRIDGE_TOKEN` and the port from `NB_BRIDGE_PORT`.
4. Add the companion to your MCP client as a stdio server:

   ```json
   {
     "mcpServers": {
       "nanobrowser": {
         "command": "node",
         "args": ["/absolute/path/to/mcp-bridge/index.mjs", "--token", "<token>"]
       }
     }
   }
   ```

## What the client can do

The bridge exposes the layer's core tools: read pages, find elements, take screenshots, click, type, scroll, wait,
navigate, switch tabs, upload files, handle dialogs and ask you a question. Tools that need a feature the bridge does
not give (page script, downloads) are not listed.

The extension serves only one client at a time. A second connection closes the first.

Sensitive actions (submit, pay, delete, upload, typing into a password field) open a confirmation window in Chrome.
Approve or decline there; the call waits up to two minutes. When the layer asks you to take over (for example a
CAPTCHA), the same window offers **Approve** to continue after you finish.

## Safety notes

- The bridge listens on `127.0.0.1` only, and the extension must send the token before it accepts calls.
- Keep the token secret. Anyone with it and a running bridge can drive the browser through Nanobrowser's tools,
  with the layer's confirmation policy still in force for sensitive actions.
- Turn the bridge off in Settings → MCP when you do not use it.
