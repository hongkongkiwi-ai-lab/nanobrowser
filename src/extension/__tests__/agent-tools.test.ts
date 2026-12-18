import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '@src/store/settings';
import { registerAgentToolProvider, registeredAgentTools } from '../agent-tools';
import { LOGIN_TOOL } from '../tools-login';
import type { AgentTool } from '@src/agent/tools';

const run = (patch: Partial<typeof DEFAULT_SETTINGS> = {}) => ({
  conversationId: 'c1',
  settings: { ...DEFAULT_SETTINGS, ...patch },
  keys: {},
});

const sample: AgentTool = {
  name: 'sample_tool',
  source: 'agent',
  group: 'working',
  description: 'A sample tool.',
  parameters: { type: 'object', properties: {} },
};

describe('agent tool providers', () => {
  it('offers the login tool only when password manager access is on', async () => {
    expect((await registeredAgentTools(run())).map(t => t.name)).not.toContain(LOGIN_TOOL.name);
    expect((await registeredAgentTools(run({ passwordManagerEnabled: true }))).map(t => t.name)).toContain(
      LOGIN_TOOL.name,
    );
  });

  it('registers a provider once and ignores a failing provider', async () => {
    registerAgentToolProvider({ name: 'sample', list: () => [sample] });
    registerAgentToolProvider({ name: 'sample', list: () => [] });
    registerAgentToolProvider({
      name: 'broken',
      list: () => {
        throw new Error('boom');
      },
    });
    const tools = await registeredAgentTools(run());
    expect(tools.filter(t => t.name === 'sample_tool')).toHaveLength(1);
  });
});
