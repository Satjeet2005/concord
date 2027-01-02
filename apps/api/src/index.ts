import { getAgentByName, routeAgentRequest } from 'agents';
import { BatchAgent } from './agent/batch-agent';
import { app } from './app';
import { userForToken, visitorMaySocket } from './auth';
import { cleanupSamples } from './cleanup';
import type { Env } from './env';
import { setBatchStarter, setSampleStarter } from './routes/batches';
import { setEventPublisher, setReprocessStarter } from './routes/invoices';
import { serveWeb } from './web';
import { ReconcileWorkflow } from './workflow/reconcile-workflow';

export { BatchAgent, ReconcileWorkflow };

// A batch is started through its BatchAgent, which owns the Workflow and the live state.
setBatchStarter(async (env, batchId) => {
  const at = Date.now();
  const agent = await getAgentByName<typeof env, BatchAgent>(env.BATCH_AGENT, batchId);
  const stub = Date.now() - at;
  const { timings } = await agent.start(batchId);
  return { stub, ...timings, rpc_total: Date.now() - at - stub };
});

// A sample batch answers first; its documents and Workflows are started by the BatchAgent in the
// background (decision 0050).
setSampleStarter(async (env, batchId) => {
  const agent = await getAgentByName<typeof env, BatchAgent>(env.BATCH_AGENT, batchId);
  await agent.startSample(batchId);
});

// A reprocess runs as an instance of its batch's BatchAgent, so progress reaches that batch's clients.
setReprocessStarter(async (env, params) => {
  const agent = await getAgentByName<typeof env, BatchAgent>(env.BATCH_AGENT, params.batchId);
  return agent.reprocess(params);
});

// Decisions and corrections reach the batch's open screens as the same invoice.status event.
setEventPublisher(async (env, batchId, e) => {
  const agent = await getAgentByName<typeof env, BatchAgent>(env.BATCH_AGENT, batchId);
  await agent.publish(e);
});

const WS_PROTOCOL = 'concord.v1';
const wsProtocolToken = (req: Request): string => {
  const offered = (req.headers.get('sec-websocket-protocol') ?? '').split(',').map((p) => p.trim());
  return offered.find((p) => p.startsWith('bearer.'))?.slice(7) ?? '';
};

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    // `/agents/batch-agent/:batchId` is the WebSocket for live state; everything else is the REST
    // API. A browser WebSocket cannot set headers, so the client offers two subprotocols,
    // `new WebSocket(url, ['concord.v1', 'bearer.<token>'])`, and the token travels in
    // Sec-WebSocket-Protocol (decision 0031). It never goes in the URL, so no log records it.
    // The server echoes `concord.v1` only. A header works for non-browser clients.
    const routed = await routeAgentRequest(request, env as never, {
      onBeforeConnect: async (req) => {
        const header = req.headers.get('authorization') ?? '';
        const token = header.startsWith('Bearer ') ? header.slice(7).trim() : wsProtocolToken(req);
        const user = await userForToken(env, token);
        if (!user) return new Response('Unauthorized', { status: 401 });
        // A visitor token opens the socket of its own sample batch and no other (decision 0048).
        if (user.batchId && !(await visitorMaySocket(env, user, new URL(req.url).pathname))) {
          return new Response('Unauthorized', { status: 401 });
        }
      },
      onBeforeRequest: async (req) => {
        const header = req.headers.get('authorization') ?? '';
        const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
        const user = await userForToken(env, token);
        if (!user || user.batchId) return new Response('Unauthorized', { status: 401 });
      },
    });
    if (routed?.status === 101 && routed.webSocket) {
      const headers = new Headers(routed.headers);
      if (request.headers.get('sec-websocket-protocol')) {
        headers.set('Sec-WebSocket-Protocol', WS_PROTOCOL);
      }
      return new Response(null, { status: 101, webSocket: routed.webSocket, headers });
    }
    if (routed) return routed;
    // Everything outside /v1 is the web app.
    if (!new URL(request.url).pathname.startsWith('/v1/')) return serveWeb(request, env.ASSETS);
    return app.fetch(request, env, ctx);
  },
  // The daily cron (wrangler `triggers.crons`): sample batches older than 24 h are deleted.
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      cleanupSamples(env).then((r) => console.log(JSON.stringify({ ev: 'cleanup_samples', ...r }))),
    );
  },
};
