/**
 * The params an `AgentWorkflow` reads to call its Agent back. `BatchAgent` launches instances with
 * `env.RECONCILE.create` (untracked: no row set in the Agent's own tables, decision 0047), so it must
 * add what `agent.runWorkflow()` would have added. These names and the origin shape come from the
 * `agents` package internals, which is why the dependency is pinned to an exact version and
 * `test/agents-sdk-pin.test.ts` fails when they change.
 */
export const AGENT_BINDING = 'BATCH_AGENT';
export const WORKFLOW_NAME = 'RECONCILE';

export function agentCallbackParams(agentName: string) {
  return {
    __agentName: agentName,
    __agentBinding: AGENT_BINDING,
    __workflowName: WORKFLOW_NAME,
    __agentOrigin: { kind: 'agent', version: 1, binding: AGENT_BINDING, name: agentName },
  } as const;
}
