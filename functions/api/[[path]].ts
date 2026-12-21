// ============================================================
// API Worker 代理 Functions/api/[path].ts
// 用于处理 API 请求，将请求转发到 API Worker 并返回响应。
// ============================================================
export async function onRequest(context: any) {
  const { env, request } = context;
  const url = new URL(request?.url || '');
  const target = new URL(url.pathname + url.search, env?.API_WORKER || '');
  return fetch(new Request(target, request));
}
