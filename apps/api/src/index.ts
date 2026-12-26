import { getAgentByName, routeAgentRequest } from 'agents';
import { BatchAgent } from './agent/batch-agent';
import { app } from './app';
import { userForToken } from './auth';
import type { Env } from './env';
import { setBatchStarter } from './routes/batches';
import { ReconcileWorkflow } from './workflow/reconcile-workflow';

export { BatchAgent, ReconcileWorkflow };

// A batch is started through its BatchAgent, which owns the Workflow and the live state.
setBatchStarter(async (env, batchId) => {
  const agent = await getAgentByName<typeof env, BatchAgent>(env.BATCH_AGENT, batchId);
  await agent.start(batchId);
});

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    // `/agents/batch-agent/:batchId` is the WebSocket for live state; everything else is the REST
    // API. A browser WebSocket cannot set headers, so the demo token may travel as `?token=`
    // (decision 0029); a header works too. Without a valid token the upgrade gets 401.
    const routed = await routeAgentRequest(request, env as never, {
      onBeforeConnect: async (req) => {
        const url = new URL(req.url);
        const header = req.headers.get('authorization') ?? '';
        const token = header.startsWith('Bearer ')
          ? header.slice(7).trim()
          : (url.searchParams.get('token') ?? '');
        if (!(await userForToken(env, token))) return new Response('Unauthorized', { status: 401 });
      },
      onBeforeRequest: async (req) => {
        const header = req.headers.get('authorization') ?? '';
        const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
        if (!(await userForToken(env, token))) return new Response('Unauthorized', { status: 401 });
      },
    });
    return routed ?? app.fetch(request, env, ctx);
  },
};
