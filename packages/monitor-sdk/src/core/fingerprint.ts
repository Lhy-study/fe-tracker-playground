import { MonitorHttp, ReportData } from "../types";
import { toAbsoluteUrl } from "../helpers/assist";

/**
 * 错误指纹：把「同一个错误」映射成同一个 key，是去重 / 合并计数的唯一依据。
 *
 * 指纹长这样（直接拼可读字符串，不做哈希）：
 *   /order/list|js|cdn.example.com/app.js|120|TypeError: Cannot read properties of undefined
 * 可读的好处是出了误合并，一眼能看出是哪一段撞上了 —— 比看一串 hex 有用得多。
 *
 * 两条铁律：
 * 1. 只从白名单字段构造，不要对 payload 做 JSON.stringify 全量哈希。
 *    sTime / elapsedTime / response / reqData 每条都不同，全量哈希的结果是永远命不中，
 *    表现成「去重没生效」而不是报错，很难查。
 * 2. 宁细勿粗。误合并（把两个不同错误认成一个）比漏合并危险得多：
 *    漏合并只是没省下流量，误合并会直接把一个错误从报表里抹掉。
 */

/** 跨域脚本没开 CORS 时，浏览器只给一句 "Script error."，message / 文件 / 行号全都拿不到 */
const ANONYMOUS_SCRIPT = /^script error\.?$/i;

/** 一个 url 最多参与指纹的前 200 个字符，防止超长地址把 key 撑爆 */
const MAX_MESSAGE_LENGTH = 200;

// ───────────────────────── 第一步：把「每次都变」的部分抹平 ─────────────────────────

/** `/api/list?_t=1712#top` → `api.example.com/api/list`（去 query、去 hash、去末尾斜杠） */
function urlWithoutQuery(raw: string | URL): string {
  const absolute = toAbsoluteUrl(raw);

  try {
    const url = new URL(absolute);
    url.search = "";
    url.hash = "";
    return `${url.host}${url.pathname.replace(/\/+$/, "") || "/"}`;
  } catch {
    // 解析不了（残缺地址）就退回字符串裁剪
    return absolute.split(/[?#]/)[0].replace(/\/+$/, "");
  }
}

/** 页面维度：只取 pathname，同一页面的 utm / _t 参数不该造成指纹分裂 */
function pageOf(pageUrl: string): string {
  try {
    return new URL(pageUrl).pathname.replace(/\/+$/, "") || "/";
  } catch {
    return pageUrl.split(/[?#]/)[0];
  }
}

/**
 * 把一行错误信息模板化：只留错误的「形状」，抹掉变量。
 * 顺序有讲究 —— 必须先把 URL 折叠掉，否则地址里的端口、版本号会被后面的数字规则改坏。
 */
function templateOf(line: string): string {
  let out = line;

  out = out.replace(/https?:\/\/[^\s)'"]+/g, (url) => urlWithoutQuery(url)); // 地址去 query
  out = out.replace(/blob:[^\s)'"]+/g, "blob:"); // 打包器生成的虚拟地址
  out = out.replace(/webpack:\/\/[^\s)'"]*/g, "webpack:");
  out = out.replace(/:\d+:\d+/g, ""); // 行号:列号
  out = out.replace(/\b[0-9a-f]{8,}\b/gi, "0x"); // 哈希 / 随机 id
  out = out.replace(/\d+/g, "0"); // 剩下的数字统一模板化（timeout 3000ms → timeout 0ms）
  out = out.replace(/"[^"]*"/g, '""'); // 引号里通常是变量值
  out = out.replace(/'[^']*'/g, "''");

  return out.replace(/\s+/g, " ").trim();
}

/** 取 stack 首行当 message：Error.stack 的首行就是 `TypeError: xxx` 这种 */
function messageOf(stack?: string): string {
  const firstLine = stack?.split("\n")[0]?.trim() ?? "";
  return templateOf(firstLine).slice(0, MAX_MESSAGE_LENGTH);
}

// ───────────────────────── 第二步：按错误类型取稳定特征 ─────────────────────────

/** http 状态归类：404 和 500 是两类问题，不能因为同 url 就合并 */
function statusGroup(payload: MonitorHttp): string {
  const status = payload.status ?? 0;
  if (status >= 500) return "5xx";
  if (status >= 400) return "4xx";
  // status 为 0 = 没拿到响应（断网 / CORS 被拦 / 超时），只能靠 httpErrorType 区分
  return payload.httpErrorType ?? "network";
}

function detailOf(payload: ReportData["payload"]): string {
  if (payload.errorType === "http") {
    return [
      "http",
      (payload.method ?? "GET").toUpperCase(),
      urlWithoutQuery(payload.url),
      statusGroup(payload),
    ].join("|");
  }

  if (payload.errorType === "resource") {
    return [
      "resource",
      payload.tagName ?? "-",
      payload.resourceType ?? "-",
      payload.resourceUrl ? urlWithoutQuery(payload.resourceUrl) : "-",
    ].join("|");
  }

  // js / promise：文件 + 行号 + 模板化后的 message。
  // 用 errorType 区分，同步异常与未捕获的 promise 异常不互相合并
  return [
    payload.errorType,
    payload.filename ? urlWithoutQuery(payload.filename) : "-",
    payload.line ?? "-",
    messageOf(payload.stack),
  ].join("|");
}

/**
 * 生成指纹。
 *
 * pageUrl 默认进指纹（只取 pathname），否则 SPA 里两个不同页面的同类错误会被并成一条；
 * 需要更强的折叠（如 /user/123 → /user/:id）时用 normalizePageUrl 注入，代价是可能误合并。
 */
export function createFingerprint(
  data: ReportData,
  normalizePageUrl?: (pageUrl: string) => string,
): string {
  const page = normalizePageUrl
    ? normalizePageUrl(data.pageUrl)
    : pageOf(data.pageUrl);
  return `${page}|${detailOf(data.payload)}`;
}

/**
 * 匿名脚本错误：跨域脚本拿不到 filename / 行号 / 真实 message，
 * 这一类错误会共用一个指纹，参与去重就会把互不相关的错误并成一条 —— 只能放行。
 */
export function isAnonymousScriptError(data: ReportData): boolean {
  const payload = data.payload;
  if (payload.errorType !== "js" && payload.errorType !== "promise") return false;
  if (payload.filename) return false;
  return !payload.line || ANONYMOUS_SCRIPT.test(messageOf(payload.stack));
}
