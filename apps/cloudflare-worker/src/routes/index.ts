import { mockHandler } from '../handlers/mock';
import type { RouteRef } from '../types';
import { METHOD } from '../types';
import { shopRoutes } from './shop';
import { telemetryRoutes } from './telemetry';

export const routes: RouteRef[] = [
  ...telemetryRoutes,
  ...shopRoutes,
  { method: METHOD.POST, path: "/api/mock", handler: mockHandler },
];
