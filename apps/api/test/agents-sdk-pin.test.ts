import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentCallbackParams } from '../src/agent/workflow-params';

// BatchAgent launches Workflows with `env.RECONCILE.create` and adds the callback params itself
// (decision 0047), which relies on `agents` internals. If this file fails after an upgrade, read the
// SDK's `workflowCreateOptions` and `AgentWorkflow` again before touching the pin.
const api = join(import.meta.dirname, '..');
const sdk = join(api, 'node_modules', 'agents');
const pkg = JSON.parse(readFileSync(join(api, 'package.json'), 'utf8')) as {
  dependencies: Record<string, string>;
};
const installed = JSON.parse(readFileSync(join(sdk, 'package.json'), 'utf8')) as {
  version: string;
};
const dist = join(sdk, 'dist');
const source = (name: RegExp) =>
  readdirSync(dist)
    .filter((f) => name.test(f))
    .map((f) => readFileSync(join(dist, f), 'utf8'))
    .join('\n');

describe('agents SDK pin (untracked Workflow launch uses SDK internals)', () => {
  it('is an exact version and the installed copy is that version', () => {
    expect(pkg.dependencies.agents).toMatch(/^\d+\.\d+\.\d+$/);
    expect(installed.version).toBe(pkg.dependencies.agents);
  });

  it('AgentWorkflow still reads the four callback params from the payload', () => {
    const wf = readFileSync(join(dist, 'workflows.js'), 'utf8');
    expect(wf).toMatch(
      /\{\s*__agentName,\s*__agentBinding,\s*__workflowName,\s*__agentOrigin,\s*\.\.\.userParams\s*\}\s*=\s*event\.payload/,
    );
  });

  it('runWorkflow still builds params the same way (names, origin kind and version)', () => {
    const src = source(/^src-.*\.js$/);
    expect(src).toMatch(/__agentName:\s*args\.agentName/);
    expect(src).toMatch(/__workflowName:\s*args\.workflowName/);
    expect(src).toMatch(/__agentOrigin:\s*origin/);
    expect(src).toMatch(/kind:\s*"agent",\s*version:\s*1/);
  });

  it('our params have exactly the shape the SDK expects', () => {
    expect(agentCallbackParams('batch-1')).toEqual({
      __agentName: 'batch-1',
      __agentBinding: 'BATCH_AGENT',
      __workflowName: 'RECONCILE',
      __agentOrigin: { kind: 'agent', version: 1, binding: 'BATCH_AGENT', name: 'batch-1' },
    });
  });
});
