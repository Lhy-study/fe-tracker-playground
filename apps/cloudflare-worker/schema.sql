-- ============================================================================
-- monitor-sdk 遥测库表结构  ·  SQLite / Cloudflare D1
--
-- 依据：packages/monitor-sdk/src/types.ts 的 ReportData = ReportErrorInfo
--
-- 原则：
--   * 要筛选 / 排序 / 分组的字段 → 独立列 + 索引
--   * 异构的 payload、breadcrumbs、repeat → 原样 JSON 文本，一格存完
--   * JSON 里要查的字段用 json_extract(payload, '$.status')，真慢了再加索引
--
-- 用法（在 apps/cloudflare-worker 目录）：
--   wrangler d1 execute telemetry --local  --file=./schema.sql
--   wrangler d1 execute telemetry --remote --file=./schema.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS telemetry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,

  -- 顶层字段：会被 WHERE / ORDER BY 用到的，各占一列
  app_id TEXT NOT NULL,
  user_id TEXT, -- SDK 登录前上报的是空字符串 ''
  release TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('error', 'warning', 'info', 'debug')),
  occurred_at INTEGER NOT NULL, -- SDK 的 timeStamp：发生时间，Unix 毫秒
  page_url TEXT NOT NULL,
  error_type TEXT NOT NULL CHECK (error_type IN ('js', 'promise', 'resource', 'http')),

  -- 原样 JSON：payload 是 JsExceptionError | ResourceError | MonitorHttp 之一
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  breadcrumbs TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(breadcrumbs)),

  -- RepeatInfo：{ kind, increment, count, firstSeen, lastSeen }，没去重时为 NULL
  -- 聚合计数时累加 json_extract(repeat, '$.increment')，不是 count
  fingerprint TEXT,
  repeat TEXT CHECK (repeat IS NULL OR json_valid(repeat)),

  -- 服务端收到的时间，不是 SDK 的 timeStamp；默认 now(ms)
  received_at INTEGER NOT NULL
    DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER))
);

-- 高频查询的支撑索引；按实际 SQL 的 WHERE / ORDER BY 来，别一次建太多
CREATE INDEX IF NOT EXISTS idx_telemetry_app_time
  ON telemetry (app_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_telemetry_error_type
  ON telemetry (app_id, error_type, occurred_at);
CREATE INDEX IF NOT EXISTS idx_telemetry_release
  ON telemetry (app_id, release, occurred_at);
CREATE INDEX IF NOT EXISTS idx_telemetry_fingerprint
  ON telemetry (app_id, fingerprint, occurred_at);
