import { createFingerprint, isAnonymousScriptError } from "./fingerprint";
import { DedupeOptions, ReportData, RepeatInfo } from "../types";
import { getTimestamp } from "../helpers/assist";

/**
 * 错误去重：同一个错误在「一个时间桶」里最多上报两条 —— 一条带现场，一条带次数。
 *
 * ── 时间桶是什么 ──────────────────────────────────────────────────
 * 把时间按固定宽度切成连续的块，块号 = floor(发生时间 / bucketWidth)：
 *
 *   [0s, 60s) → 0 号桶     [60s, 120s) → 1 号桶     [120s, 180s) → 2 号桶
 *
 * 桶的边界只由墙上时钟决定，跟「错误什么时候停」无关 —— 这就是这套策略
 * 最简单的地方：不需要盯着「多久没有新错误了」，也就不需要额外的窗口参数。
 *
 * ── 每个桶里发生的三件事 ──────────────────────────────────────────
 *   第 1 条   → 立即上报（带现场），桶里记下「还欠 0 次」
 *   第 2 条起 → 不发请求，只把「还欠的次数」加一
 *   桶过期了  → 把「还欠的次数」作为增量补报一条（collectExpired 定时扫描）
 *              页面要关了就直接交出去（drain）
 *
 * ── 为什么第一条不攒着等 ──────────────────────────────────────────
 * 错误现场（堆栈、面包屑）的时间价值高于计数完整性：页面可能立刻崩掉或被
 * 关掉，而崩溃现场恰恰最需要看到。所以第一次出现就发，次数靠后面的汇总补。
 *
 * ── 为什么所有产出都是返回值 ──────────────────────────────────────
 * 这个类不持有定时器，也不持有上报函数，唯一的对外状态就是返回值。
 * 于是「什么时候产出什么」在调用方（monitor.ts）一眼可见，也方便单测。
 */

/** 一个时间桶里，某个错误的全部状态 */
interface Bucket {
  /** 错误指纹，写进报文，服务端据此把同一种错误归成一个 issue */
  fingerprint: string;
  /** 桶号；小于「当前桶号」就说明这个桶已经过期、该结账了 */
  index: number;
  /** 桶内第一条发生的时刻 */
  firstAt: number;
  /** 桶内最近一条发生的时刻 */
  lastAt: number;
  /** 桶内一共发生几次（含首报那次） */
  total: number;
  /** 其中还有几次没报出去 —— 结账时就把这个数当作增量发出去 */
  pending: number;
  /** 首报那条报文，补报时拿它当底稿 */
  sample: ReportData;
  /** 最近一次重复事件的面包屑：比首报那一刻的更能说明「为什么反复发生」 */
  lastBreadcrumbs: ReportData["breadcrumbs"];
}

/** 补齐默认值后的配置。默认值集中在这里，读代码时不用满文件找 `??` */
interface ResolvedOptions {
  enabled: boolean;
  bucketWidth: number;
  sweepInterval: number;
  maxEntries: number;
  shouldSkip: (data: ReportData) => boolean;
  normalizePageUrl?: (pageUrl: string) => string;
}

const DEFAULTS = {
  bucketWidth: 60_000,
  sweepInterval: 1_000,
  maxEntries: 200,
};

function resolveOptions(options: DedupeOptions): ResolvedOptions {
  return {
    enabled: options.enabled ?? true,
    // 至少 1ms，否则桶号会算成 Infinity，所有错误都挤进同一个永不过期的桶
    bucketWidth: Math.max(1, options.bucketWidth ?? DEFAULTS.bucketWidth),
    sweepInterval: options.sweepInterval ?? DEFAULTS.sweepInterval,
    maxEntries: options.maxEntries ?? DEFAULTS.maxEntries,
    shouldSkip: options.shouldSkip ?? isAnonymousScriptError,
    normalizePageUrl: options.normalizePageUrl,
  };
}

export class ErrorDeduper {
  private readonly cfg: ResolvedOptions;
  /** key = `指纹|桶号`，value = 这个错误在这个桶里的状态 */
  private readonly buckets = new Map<string, Bucket>();

  constructor(options: DedupeOptions = {}) {
    this.cfg = resolveOptions(options);
  }

  /** 过期桶的扫描周期；返回 0 表示当前配置不需要定时器（关掉去重时） */
  public get sweepInterval(): number {
    if (!this.cfg.enabled) return 0;
    return this.cfg.sweepInterval > 0 ? this.cfg.sweepInterval : 0;
  }

  /**
   * 收下一条错误，返回「这次要上报的报文」。
   * 返回值通常只有 0 条（被合并了）或 1 条（首次出现）；只有桶表刚淘汰过
   * 旧条目时才会是 2 条（一条补报 + 一条首报）。
   */
  public accept(data: ReportData): ReportData[] {
    // 两种放行：关掉去重，以及指纹不可信的匿名脚本错误（它们会共用一个指纹）
    if (!this.cfg.enabled || this.cfg.shouldSkip(data)) return [data];

    const fingerprint = createFingerprint(data, this.cfg.normalizePageUrl);
    const now = data.timeStamp;
    const index = Math.floor(now / this.cfg.bucketWidth);
    const key = `${fingerprint}|${index}`;
    const bucket = this.buckets.get(key);

    // 这个桶里第一次见到它 → 立即首报，不攒计数也不延迟
    if (!bucket) {
      const evicted = this.insertBucket(key, {
        fingerprint,
        index,
        firstAt: now,
        lastAt: now,
        total: 1,
        pending: 0,
        sample: data,
        lastBreadcrumbs: data.breadcrumbs,
      });
      const lead = asFirstReport(data, fingerprint, now);
      return evicted ? [evicted, lead] : [lead];
    }

    // 桶里已经出现过 → 只把「还欠的次数」加一，一个请求都不发
    bucket.total += 1;
    bucket.pending += 1;
    bucket.lastAt = now;
    bucket.lastBreadcrumbs = data.breadcrumbs;
    return [];
  }

  /**
   * 定时调用：把已经过期的桶结账，返回要补报的汇总条。
   * 结完账就把桶删掉 —— 桶号只会往前滚，旧桶不可能再用上。
   */
  public collectExpired(now: number = getTimestamp()): ReportData[] {
    const current = Math.floor(now / this.cfg.bucketWidth);
    const expired: ReportData[] = [];

    for (const [key, bucket] of this.buckets) {
      if (bucket.index >= current) continue; // 还在当前桶里，继续攒

      const summary = takePending(bucket);
      if (summary) expired.push(summary);
      this.buckets.delete(key);
    }

    return expired;
  }

  /** 页面隐藏 / SDK 销毁前调用：把所有还欠的次数交出去，否则这部分计数永久丢失 */
  public drain(): ReportData[] {
    const drained: ReportData[] = [];
    for (const bucket of this.buckets.values()) {
      const summary = takePending(bucket);
      if (summary) drained.push(summary);
    }
    return drained;
  }

  // ───────────────────────── 下面都是内部簿记 ─────────────────────────

  /**
   * 放入一个新桶；如果超出上限，淘汰桶号最老的那个。
   * 返回被淘汰者「还欠的次数」（没有就返回 null）。
   */
  private insertBucket(key: string, bucket: Bucket): ReportData | null {
    this.buckets.set(key, bucket);
    if (this.buckets.size <= this.cfg.maxEntries) return null;

    let oldestKey: string | null = null;
    let oldest: Bucket | null = null;
    for (const [k, b] of this.buckets) {
      // 跳过刚插进来的这个桶，否则上限设得很小时去重会直接失效
      if (b === bucket) continue;
      if (!oldest || b.index < oldest.index) {
        oldest = b;
        oldestKey = k;
      }
    }
    if (!oldest || oldestKey === null) return null;

    this.buckets.delete(oldestKey);
    // 淘汰不等于丢弃：它还欠的次数照样要报出去
    return takePending(oldest);
  }
}

/** 首报报文：带上指纹与 repeat 元信息，服务端据此分 issue、累加计数 */
function asFirstReport(
  data: ReportData,
  fingerprint: string,
  now: number,
): ReportData {
  const repeat: RepeatInfo = {
    kind: "lead",
    increment: 1,
    count: 1,
    firstSeen: now,
    lastSeen: now,
  };
  // 浅拷贝而不是原地改写：sample 还要留着当补报底稿
  return { ...data, fingerprint, repeat };
}

/**
 * 把「这个桶里还欠的次数」打包成一条汇总报文，并把这些次数标记成已报。
 *
 * ⚠️ 它有副作用：会把 bucket.pending 清零，所以同一个桶不会被重复补报。
 * 没有欠账时返回 null —— 桶里只发生过一次时就是这种情况。
 */
function takePending(bucket: Bucket): ReportData | null {
  if (bucket.pending <= 0) return null;

  const repeat: RepeatInfo = {
    kind: "summary",
    increment: bucket.pending,
    count: bucket.total,
    firstSeen: bucket.firstAt,
    lastSeen: bucket.lastAt,
  };
  bucket.pending = 0;

  return {
    ...bucket.sample,
    // 用最后一次的面包屑：它更能说明「为什么反复发生」
    breadcrumbs: bucket.lastBreadcrumbs,
    fingerprint: bucket.fingerprint,
    repeat,
  };
}
