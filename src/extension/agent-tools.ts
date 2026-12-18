// Extra tools the agent can call, registered by feature modules instead of hard-wired in the run manager. A
// provider says which tools it offers for a run; a call to one of those tools still goes through the run manager's
// dispatcher by name. This keeps the core loop small and lets a feature add its tools in one place.
import type { AgentTool } from '@src/agent/tools';
import type { Settings } from '@src/store/settings';

export interface AgentToolRun {
  conversationId: string;
  settings: Settings;
  /** The keys the run already loaded (provider keys, per-server MCP tokens); a provider reads only what it needs. */
  keys: Record<string, string>;
}

export interface AgentToolProvider {
  /** A stable name, so the same provider is never registered twice. */
  name: string;
  /** The tools this provider adds to the run. */
  list(run: AgentToolRun): Promise<AgentTool[]> | AgentTool[];
}

const providers: AgentToolProvider[] = [];

export function registerAgentToolProvider(provider: AgentToolProvider): void {
  if (providers.some(p => p.name === provider.name)) return;
  providers.push(provider);
}

/** Every registered provider's tools for this run; a provider that throws adds no tools and does not fail the run. */
export async function registeredAgentTools(run: AgentToolRun): Promise<AgentTool[]> {
  const lists = await Promise.all(
    providers.map(provider =>
      Promise.resolve()
        .then(() => provider.list(run))
        .catch(() => [] as AgentTool[]),
    ),
  );
  return lists.flat();
}
