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
  // 保留原始 path + query；host 只是占位符，Worker 看到的 request.url 就是这个值
  const target = new URL(url.pathname + url.search, 'https://api.internal');

  const headers = new Headers(request.headers);
  headers.delete('host');

  const init: RequestInit = { method: request.method, headers, redirect: 'manual' };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = request.body;
  }

  try {

    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-expect-error
    return await env.API_WORKER.fetch(target, init);
  } catch (err) {
    console.error('[api proxy] upstream failed', {
      path: url.pathname,
      method: request.method,
      message: (err as Error).message,
    });
    return Response.json({ error: 'upstream unavailable' }, { status: 502 });
  }
};
