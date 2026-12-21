import type { RouteHandler, Env } from '../../types';

/** SDK 批量上报的报文（ReportErrorInfo）与 telemetry 表列名的映射。 */
interface IncomingReport {
  type?: string;
  level?: string;
  timeStamp?: number;
  appId?: string;
  userId?: string;
  pageUrl?: string;
  release?: string;
  errorType?: string;
  payload?: unknown;
  breadcrumbs?: unknown;
  fingerprint?: string | null;
  repeat?: unknown;
}

export interface TelemetryRow {
  app_id: string;
  user_id: string;
  release: string;
  level: string;
  occurred_at: number;
  page_url: string;
  error_type: string;
  payload: string;
  breadcrumbs: string;
  fingerprint: string | null;
  repeat: string | null;
}

const LEVELS = new Set(["error", "warning", "info", "debug"]);
const ERROR_TYPES = new Set(["js", "promise", "resource", "http"]);

export function toRows(items: IncomingReport[]): TelemetryRow[] {
  const rows: TelemetryRow[] = [];
  for (const it of items) {
    if (!it || it.type !== "error") continue;

    const level = LEVELS.has(it.level ?? "") ? it.level : "error";
    const errorType = ERROR_TYPES.has(it.errorType ?? "") ? it.errorType : "js";
    const occurredAt = Number.isFinite(it.timeStamp) ? it.timeStamp : Date.now();

    rows.push({
      app_id: it.appId ?? "",
      user_id: it.userId ?? "",
      release: it.release ?? "",
      level: level ?? "error",
      occurred_at: occurredAt ?? 0,
      page_url: it.pageUrl ?? "",
      error_type: errorType ?? "js",
      payload: JSON.stringify(it.payload ?? null),
      breadcrumbs: JSON.stringify(it.breadcrumbs ?? []),
      fingerprint: it.fingerprint ?? null,
      repeat: it.repeat ? JSON.stringify(it.repeat) : null,
    });
  }
  return rows;
}

/** 上报入口：接收 SDK 批量报文，写入 D1。body 可为数组或单条。 */
export const reportTelemetry: RouteHandler = async ({ env, body }) => {
  const list = Array.isArray(body) ? (body as IncomingReport[]) : [body as IncomingReport];
  const rows = toRows(list);

  if (rows.length === 0) {
    return Response.json({ ok: true, inserted: 0, message: "no valid report" });
  }

  await insertRows(env, rows);

  return Response.json({ ok: true, inserted: rows.length });
};

export async function insertRows(env: Env, rows: TelemetryRow[]) {
  const stmt = env.DB.prepare(
    `INSERT INTO telemetry (app_id, user_id, release, level, occurred_at, page_url, error_type, payload, breadcrumbs, fingerprint, repeat)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`
  );
  const batch = rows.map((r) =>
    stmt.bind(
      r.app_id, r.user_id, r.release, r.level, r.occurred_at, r.page_url,
      r.error_type, r.payload, r.breadcrumbs, r.fingerprint, r.repeat,
    ),
  );
  await env.DB.batch(batch);
}
