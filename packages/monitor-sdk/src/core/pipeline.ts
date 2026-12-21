import { BeforeSendHook, PipelineOptions, ReportData } from "../types";
import { isUrlIgnored, toAbsoluteUrl, UrlRule } from "../helpers/assist";

/**
 * 从上报载荷里取出用于黑名单匹配的 url（统一转绝对地址），取不到返回 null。
 * - http 错误：请求地址 payload.url（可能是 string | URL）
 * - 资源错误：资源地址 payload.resourceUrl
 * js / promise 错误没有 url，无法按地址过滤
 */
function getPayloadUrl(data: ReportData): string | null {
  const payload = data.payload;
  if (payload.errorType === "http") {
    return payload.url ? toAbsoluteUrl(payload.url) : null;
  }
  if (payload.errorType === "resource") {
    return payload.resourceUrl ? toAbsoluteUrl(payload.resourceUrl) : null;
  }
  return null;
}

/**
 * 上报处理管道，声明式过滤 -> beforeSend 钩子
 * 使用者的钩子不可信，任何异常都必须吞掉，绝不能阻断管道或拖垮业务
 */
export class ReportPipeline {
  private readonly hooks: BeforeSendHook[] = [];
  private readonly ignoreUrls: UrlRule[] = [];
  constructor(options: PipelineOptions) {
    const { beforeSend, ignoreUrls } = options;
    this.hooks = !beforeSend
      ? []
      : Array.isArray(beforeSend)
        ? beforeSend
        : [beforeSend];
    this.ignoreUrls = ignoreUrls ?? [];
  }

  /** 返回处理后的数据；null 表示该事件应被丢弃 */
  public process(data: ReportData): ReportData | null {
    // 1. 声明式黑名单：最便宜，先短路，省掉后续
    if (this.isIgnore(data)) return null;

    // 2. 命令式钩子，可注入上下文、可改写、可丢弃
    let current: ReportData | null = data;
    for (const hook of this.hooks) {
      try {
        const next = hook(current);
        if (next === null) return null; // 丢弃
        if (next) current = next; // 改写
      } catch (error) {
        console.error("beforeSend hook error", error);
      }
    }
    return current;
  }

  private isIgnore(data: ReportData): boolean {
    if (this.ignoreUrls.length === 0) return false;

    const url = getPayloadUrl(data);
    if (!url) return false;

    return isUrlIgnored(url, this.ignoreUrls);
  }
}
