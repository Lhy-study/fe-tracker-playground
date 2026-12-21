// ============================================================
// API Worker 代理 Functions/api/[path].ts
// 用于处理 API 请求，将请求转发到 API Worker 并返回响应。
// ============================================================

import { Fetcher } from '@cloudflare/workers-types';

interface Env {
  API_WORKER: Fetcher;
}

interface PagesFunctionContext {
  env: Env;
  request: Request;
}

export const onRequest = async ({ env, request }: PagesFunctionContext) => {
  if (!env.API_WORKER) {
    return Response.json({ error: 'API_WORKER binding is not configured' }, { status: 500 });
  }

  const url = new URL(request.url);

  // Service binding 需要一个合法的绝对 URL，host 只是占位，
  // 下游 Worker 看到的 request.url 就是这个值。
  const target = new URL(url.pathname + url.search);

  const headers = new Headers(request.headers);
  headers.delete('host');

  try {
    return await env.API_WORKER.fetch(target);
  } catch (err) {
    console.error('[api proxy] upstream failed', {
      path: url.pathname,
      message: (err as Error).message,
    });
    return Response.json({ error: 'upstream unavailable' }, { status: 502 });
  }
};
