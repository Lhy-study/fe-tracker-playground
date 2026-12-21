import { Disposer, ReportData, ReportLevel, Transporter } from "../types";

export interface BatchReporterOptions {
  /** 满批阈值，默认 10 条 */
  maxSize?: number;
  /** 硬上限，默认 100 条 */
  maxQueue: number;
  /** 定时兜底， 如 5000 ms */
  flushInterval?: number;
  immediateLevels ?: ReportLevel []; // 默认 ['error']
}

/** 批量上报器 */
export class BatchReporter {
  private queue: ReportData[] = [];
  private timer: number | null = null;
  private isFlushing = false;

  constructor(private options: BatchReporterOptions, private transporter: Transporter) {
    this.options = options;
    this.transporter = transporter;
  }

  public start(): Disposer {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') this.flush(true);
    };

    if (this.options.flushInterval) {
      this.timer = setInterval(() => {
        this.flush();
      }, this.options.flushInterval);
    }

    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onHidden);
    return () => {
      if (this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
      window.removeEventListener('pagehide', onHidden);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }

  public enqueue(data: ReportData) {
    this.queue.push(data);
    if (this.queue.length > (this.options.maxQueue ?? 100)) {
      this.queue.shift();
    }

    const { maxSize = 10, immediateLevels = ['error'] } = this.options;
    if (immediateLevels.includes(data.level)) {
      queueMicrotask(() => {
        this.flush();
      });
      return;
    }

    if (this.queue.length >= maxSize) {
      this.flush();
    }
  }

  private flush(sync = false) {
    if (this.isFlushing || this.queue.length === 0) return;
    const batch = this.queue.splice(0, this.queue.length);
    this.isFlushing = true;

    try {
      this.transporter(batch, { sync });
    } catch (error) {
      console.error('[monitor-sdk] batch reporter error', error);
    } finally {
      this.isFlushing = false;
    }
  }

  /**
   * 立即把队列发出去。
   * 供「过了这村没这店」的场景调用：页面隐藏 / 卸载、SDK 销毁时同步发送，
   * 这些时机下 microtask 不保证还能跑完，必须给 flush 一个同步入口。
   */
  public flushNow(sync = false) {
    this.flush(sync);
  }

  public destroy() {
    this.flush();
  }
}
