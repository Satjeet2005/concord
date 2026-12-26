import { index, type RouteConfig, route } from '@react-router/dev/routes';

// The gallery is for development and tests; production builds do not ship it.
const dev =
  process.env.NODE_ENV === 'production'
    ? []
    : [route('dev/components', 'routes/dev.components.tsx')];

export default [index('routes/home.tsx'), ...dev] satisfies RouteConfig;
