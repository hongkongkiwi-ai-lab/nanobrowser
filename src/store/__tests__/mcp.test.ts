import { describe, expect, it } from 'vitest';
import { mcpToolName, mergeMcpServers, toolNamePart } from '../mcp';

describe('mergeMcpServers', () => {
  it('keeps valid servers and drops wrongly shaped ones', () => {
    const list = mergeMcpServers([
      { id: 'a', name: ' Linear ', url: 'https://mcp.example.com/mcp', enabled: false },
      { id: 'a', name: 'Duplicate', url: 'https://dup.example.com' },
      { id: 'b', name: 'FTP', url: 'ftp://example.com' },
      { id: 'c', name: '', url: 'https://x.example.com' },
      { id: 'd', name: 'No scheme', url: 'example.com' },
      null,
    ]);
    expect(list).toEqual([{ id: 'a', name: 'Linear', url: 'https://mcp.example.com/mcp', enabled: false }]);
    expect(mergeMcpServers('nope')).toEqual([]);
  });
});

describe('tool names', () => {
  it('cleans a server or tool name to a safe piece', () => {
    expect(toolNamePart('GitHub MCP (v2)!')).toBe('GitHub_MCP_v2');
    expect(toolNamePart('***')).toBe('server');
  });

  it('builds unique names under 64 characters', () => {
    const taken = new Set<string>();
    const first = mcpToolName({ id: 'a', name: 'Linear' }, 'create_issue', taken);
    const second = mcpToolName({ id: 'b', name: 'Linear' }, 'create_issue', taken);
    expect(first).toBe('mcp_Linear_create_issue');
    expect(second).toBe('mcp_Linear_create_issue_2');
    expect(second.length).toBeLessThanOrEqual(64);
    const long = mcpToolName({ id: 'c', name: 'x'.repeat(80) }, 'y'.repeat(80), taken);
    expect(long.length).toBeLessThanOrEqual(64);
  });
});
