import type { ListResponse, QueryFilter, SourcemapResult } from './types';

/** 组装查询串 */
function buildQuery(filter: QueryFilter): string {
  const params = new URLSearchParams();
  if (filter.userId) params.set("userId", filter.userId);
  if (filter.release) params.set("release", filter.release);
  if (filter.errorType) params.set("errorType", filter.errorType);
  if (filter.from) params.set("from", String(filter.from));
  if (filter.until) params.set("until", String(filter.until));
  params.set("page", String(filter.page));
  params.set("pageSize", String(filter.pageSize));
  return params.toString();
}

export async function fetchList(filter: QueryFilter): Promise<ListResponse> {
  const resp = await fetch(`/api/telemetry?${buildQuery(filter)}`);
  if (!resp.ok) throw new Error(`查询失败: ${resp.status}`);
  return (await resp.json()) as ListResponse;
}

export async function fetchSourcemap(opts: {
  release: string;
  file: string;
  line: number;
  column: number;
}): Promise<SourcemapResult> {
  const params = new URLSearchParams({
    release: opts.release,
    file: opts.file,
    line: String(opts.line),
    column: String(opts.column),
  });
  const resp = await fetch(`/api/telemetry/sourcemap?${params}`);
  return (await resp.json()) as SourcemapResult;
}
