// The fill_login agent tool, registered as a tool provider. It is offered only when the user turned on password
// manager access in Settings → Passwords; the run manager still does the filling through the layer.
import type { AgentTool } from '@src/agent/tools';
import { registerAgentToolProvider } from './agent-tools';

export const LOGIN_TOOL: AgentTool = {
  name: 'fill_login',
  source: 'agent',
  group: 'working',
  description:
    "Fill the saved login that matches the current page from the user's password vault. Call it on a login page; pass passwordRef and usernameRef from the latest snapshot when you know them. It fills the fields and does not submit. The password is never shown.",
  parameters: {
    type: 'object',
    properties: {
      tabId: { type: 'number', description: 'The tab with the login form; defaults to the current tab' },
      usernameRef: { type: 'string', description: 'The username or email field ref from the latest snapshot' },
      passwordRef: { type: 'string', description: 'The password field ref from the latest snapshot' },
    },
    additionalProperties: false,
  },
};

registerAgentToolProvider({
  name: 'login-vault',
  list: run => (run.settings.passwordManagerEnabled ? [LOGIN_TOOL] : []),
});
