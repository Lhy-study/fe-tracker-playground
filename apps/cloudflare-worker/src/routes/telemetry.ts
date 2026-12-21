import type { RouteRef } from '../types';
import { METHOD } from '../types';
import { listTelemetry } from '../handlers/telemetry/list';
import { reportTelemetry } from '../handlers/telemetry/report';
import { resolveSourcemap } from '../handlers/telemetry/sourcemap';

export const telemetryRoutes: RouteRef[] = [
  { method: METHOD.POST, path: "/api/telemetry", handler: reportTelemetry },
  { method: METHOD.GET, path: "/api/telemetry", handler: listTelemetry },
  { method: METHOD.GET, path: "/api/telemetry/sourcemap", handler: resolveSourcemap },
];
