import type { Env, RouteRef } from './types';

interface CompiledRoute extends RouteRef {
  regex: RegExp;
  paramNames: string[];
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function compile(route: RouteRef): CompiledRoute {
  const paramNames: string[] = [];
  const pattern = route.path
    .split('/')
    .map((segment) => {
      if (!segment.startsWith(':')) return escapeRegex(segment);
      paramNames.push(segment.slice(1));
      return '([^/]+)';
    })
    .join('/');

  return { ...route, regex: new RegExp(`^${pattern}$`), paramNames };
}

/**
 * 统一 CORS：演练场 / 仪表盘经 vite dev 跨域访问 worker，必须放行。
 * 上报（POST JSON）会触发预检 OPTIONS，这里一并短路处理。
 */
const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS)) headers.set(key, value);
  return new Response(response.body, { status: response.status, headers });
}

export function createRouter(definitions: RouteRef[]) {
  const routes = definitions.map(compile);
  const byMethod = new Map<string, CompiledRoute[]>();

  for (const route of routes) {
    const candidates = byMethod.get(route.method) ?? [];
    candidates.push(route);
    byMethod.set(route.method, candidates);
  }

  return async function handle(
    request: Request,
    env: Env,
    executionCtx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();

    // CORS 预检：直接放行，不再走业务路由
    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }

    const candidates = byMethod.get(method) ?? [];

    for (const route of candidates) {
      const match = route.regex.exec(url.pathname);
      if (!match) continue;

      const params: Record<string, string> = {};
      try {
        route.paramNames.forEach((name, index) => {
          params[name] = decodeURIComponent(match[index + 1]!);
        });
      } catch {
        return withCors(new Response('Bad Request', { status: 400 }));
      }

      // 路由命中后只自动解析 JSON；其他 Content-Type 的 body 留给 handler 自己读取。
      let body: unknown;
      const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
      if (contentType.includes('application/json')) {
        try {
          const parsed = await request.json();
          body = parsed;
        } catch {
          return withCors(new Response('Invalid JSON', { status: 400 }));
        }
      }

      const response = await route.handler({ request, env, executionCtx, url, params, body });
      return withCors(response);
    }

    // 当前 method 没有匹配，仅为了区分 405 和 404 再检查其他 method。
    const allowedMethods = new Set<string>();
    for (const route of routes) {
      if (route.regex.test(url.pathname)) allowedMethods.add(route.method);
    }

    if (allowedMethods.size > 0) {
      return withCors(
        new Response(null, {
          status: 405,
          headers: { Allow: [...allowedMethods].join(", ") },
        }),
      );
    }

    return withCors(new Response('Not Found', { status: 404 }));
  };
}
