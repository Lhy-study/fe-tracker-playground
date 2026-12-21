import type { RouteHandler } from '../../types';

/**
 * 查询上报明细。
 * 过滤参数：userId、release、errorType、appId、from/until（发生时间范围，Unix 毫秒）、
 * page / pageSize 分页。
 */
export const listTelemetry: RouteHandler = async ({ env, url }) => {
  const q = url.searchParams;

  const userId = q.get("userId")?.trim();
  const release = q.get("release")?.trim();
  const errorType = q.get("errorType")?.trim();
  const appId = q.get("appId")?.trim();
  const from = q.get("from");
  const until = q.get("until");

  const page = Math.max(1, Number(q.get("page")) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(q.get("pageSize")) || 20));

  const where: string[] = [];
  const params: unknown[] = [];

  if (userId) {
    // 按用户检索：支持精确值；SDK 未登录上报空串，这里用 = 语义即可
    where.push("user_id = ?");
    params.push(userId);
  }
  if (release) {
    where.push("release = ?");
    params.push(release);
  }
  if (errorType) {
    where.push("error_type = ?");
    params.push(errorType);
  }
  if (appId) {
    where.push("app_id = ?");
    params.push(appId);
  }
  if (from && Number.isFinite(Number(from))) {
    where.push("occurred_at >= ?");
    params.push(Number(from));
  }
  if (until && Number.isFinite(Number(until))) {
    where.push("occurred_at <= ?");
    params.push(Number(until));
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

  // 同时取总数与当前页，两条语句批量执行保证口径一致
  const countStmt = env.DB.prepare(`SELECT COUNT(*) AS total FROM telemetry ${whereSql}`).bind(...params);
  const listStmt = env.DB.prepare(
    `SELECT * FROM telemetry ${whereSql} ORDER BY occurred_at DESC LIMIT ? OFFSET ?`
  ).bind(...params, pageSize, (page - 1) * pageSize);

  const [countRes, listRes] = await env.DB.batch([countStmt, listStmt]);

  const total = Number((countRes.results[0] as { total: number } | undefined)?.total ?? 0);
  const list = listRes.results as Record<string, unknown>[];

  // payload / breadcrumbs / repeat 存的是 JSON 文本，这里解析成对象方便前端直接消费
  const normalize = list.map((row) => ({
    ...row,
    payload: safeParse(row.payload),
    breadcrumbs: safeParse(row.breadcrumbs),
    repeat: safeParse(row.repeat),
  }));

  return Response.json({
    total,
    page,
    pageSize,
    list: normalize,
  });
};

function safeParse(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
