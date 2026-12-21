/** worker /api/telemetry 返回的一行上报（payload/breadcrumbs/repeat 已被 worker 解析为对象） */
export interface TelemetryItem {
  id: number;
  app_id: string;
  user_id: string;
  release: string;
  level: string;
  occurred_at: number;
  page_url: string;
  error_type: "js" | "promise" | "resource" | "http";
  payload: JsPayload | ResourcePayload | HttpPayload;
  breadcrumbs: Breadcrumb[];
  fingerprint: string | null;
  repeat: RepeatInfo | null;
  received_at: number;
}

export interface JsPayload {
  errorType: "js" | "promise";
  stack?: string;
  filename?: string;
  line?: number | string;
  column?: number | string;
}

export interface ResourcePayload {
  errorType: "resource";
  tagName?: string;
  resourceType?: string;
  resourceUrl?: string;
}

export interface HttpPayload {
  errorType: "http";
  method: string;
  url: string;
  status?: number;
  elapsedTime?: number;
  reqType?: string;
  httpErrorType?: string;
}

export interface Breadcrumb {
  type: "click" | "route" | "request";
  timeStamp: number;
  message: string;
  data?: Record<string, unknown>;
}

export interface RepeatInfo {
  kind: "lead" | "summary";
  increment: number;
  count: number;
  firstSeen: number;
  lastSeen: number;
}

export interface ListResponse {
  total: number;
  page: number;
  pageSize: number;
  list: TelemetryItem[];
}

/** worker /api/telemetry/sourcemap 返回 */
export interface SourcemapResult {
  ok: boolean;
  reason?: string;
  message?: string;
  source?: string;
  line?: number;
  column?: number;
  name?: string;
  snippet?: { line: number; text: string; active: boolean }[];
}

/** 查询过滤条件 */
export interface QueryFilter {
  userId?: string;
  release?: string;
  errorType?: string;
  from?: number;
  until?: number;
  page: number;
  pageSize: number;
}
