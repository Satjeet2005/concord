import { index, layout, type RouteConfig, route } from '@react-router/dev/routes';

// The gallery is for development and tests; production builds do not ship it.
const dev =
  process.env.NODE_ENV === 'production'
    ? []
    : [route('dev/components', 'routes/dev.components.tsx')];

export default [
  index('routes/landing.tsx'),
  layout('routes/shell.tsx', [
    route('drop', 'routes/drop.tsx'),
    route('live', 'routes/live.tsx'),
    route('queue', 'routes/queue.tsx'),
    route('queue/:invoiceId', 'routes/review.tsx'),
    route('issues', 'routes/issues.tsx'),
    route('impact', 'routes/impact.tsx'),
    route('evals', 'routes/evals.tsx'),
  ]),
  ...dev,
] satisfies RouteConfig;
