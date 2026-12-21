import { BatchReporter } from './batch-reporter';
import { BreadcrumbController } from './breadcrumb';
import { collectors } from './collectors';
import { ErrorDeduper } from './dedupe';
import { errorCollectors } from './handle-error';
import { ReportPipeline } from './pipeline';
import {
  CaptureRaw,
  CollectorContext,
  Disposer,
  MonitorConfig,
  MonitorContext,
  ReportData,
  ReportErrorInfo,
} from '../types';

export default class Monitor {
  private readonly pipeline: ReportPipeline;
  private readonly disposers: Disposer[] = [];
  private readonly breadcrumbController: BreadcrumbController;
  private readonly batchReporter: BatchReporter;
  private readonly deduper: ErrorDeduper;
  private reportContext: MonitorContext = {
    userId: '',
    appId: '',
    release: '',
  };

  constructor(private config: MonitorConfig) {
    this.reportContext = {
      userId: '',
      appId: config.appId,
      release: config.version,
    };
    this.breadcrumbController = new BreadcrumbController(30, config.beforeBreadcrumb);
    this.pipeline = new ReportPipeline(config);
    this.batchReporter = new BatchReporter(
      {
        maxQueue: 100,
        maxSize: 10,
        immediateLevels: ['error'],
      },
      config.report,
    );
    // 去重层只管「这条要不要报、报几条」，怎么发仍然交给 BatchReporter：
    // 首报 / 冷却后重报 / 补报汇总 都走同一个 enqueueAll，自动继承批量与即时发送能力
    this.deduper = new ErrorDeduper(config.dedupe);
  }

  public start() {
    const ctx: CollectorContext = {
      breadcrumb: this.breadcrumbController,
      config: this.config,
      capture: (raw) => this.capture(raw),
    };

    // 注册行为收集器
    for (const collect of collectors) {
      try {
        this.disposers.push(collect(ctx));
      } catch (error) {
        console.error('[monitor-sdk] collect error error:', error);
      }
    }

    // 注册错误收集器
    for (const collect of errorCollectors) {
      try {
        this.disposers.push(collect(ctx));
      } catch (error) {
        console.error('[monitor-sdk] collect error error:', error);
      }
    }

    // 清除相关的副作用
    const batchReporterDisposer = this.batchReporter.start();
    this.disposers.push(batchReporterDisposer);

    // 去重层的过期桶扫描：周期为 0 表示当前配置不需要定时器（关掉去重时）
    const sweepInterval = this.deduper.sweepInterval;
    if (sweepInterval > 0) {
      const timer = setInterval(() => {
        this.enqueueAll(this.deduper.collectExpired());
      }, sweepInterval);
      this.disposers.push(() => clearInterval(timer));
    }

    // 排水必须放在 BatchReporter.start() 之后注册：
    // 事件按注册顺序触发，这样它先 flush 掉老队列，再轮到我们把去重表里的计数补进队列。
    // 只靠 BatchReporter 自己的 onHidden 是不够的——那只清空队列，不含去重表里攒着的计数。
    const onHidden = () => {
      if (document.visibilityState === 'hidden') this.flushDedupe();
    };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', this.flushDedupe);
    this.disposers.push(() => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', this.flushDedupe);
    });
  }

  /** 去重层产出的报文统一从这里进队列；length 为 0 时什么都不做 */
  private enqueueAll(items: ReportData[]) {
    for (const item of items) {
      this.batchReporter.enqueue(item);
    }
  }

  /**
   * 把去重表里未结算的增量补报出去，并同步发送。
   * 同步是必须的：页面正在卸载时只有微任务排队（enqueue 的即时 flush）不保证还能跑完。
   */
  private readonly flushDedupe = () => {
    this.enqueueAll(this.deduper.drain());
    this.batchReporter.flushNow(true);
  };

  /** 原始事实 -> 归一化 -> 管道 -> 去重 -> 上报 */
  public capture(raw: CaptureRaw) {
    const normalized = this.normalize(raw);
    const processed = this.pipeline.process(normalized);
    if (!processed) return;

    // 去重放在管道之后，两个理由：
    // 1. ignoreUrls 丢掉的事件不该占用指纹槽、抬高计数，否则会把真实错误连带合并掉；
    // 2. beforeSend 可能改写 message，指纹必须锚定「最终要发出去的那条报文」，
    //    否则用户钩子注入 traceId 之类字段就能让指纹每次都不同，去重直接失效。
    this.enqueueAll(this.deduper.accept(processed));
  }

  private normalize(raw: CaptureRaw): ReportData {
    const { type } = raw;
    const newRaw = {
      type,
      timeStamp: raw.timeStamp,
      pageUrl: raw.pageUrl,
      level: raw.level,
      // 构建期注入：线上堆栈还原要靠它定位到对应版本的 sourcemap 归档
      release: this.reportContext.release,
      userId: this.reportContext.userId,
      appId: this.reportContext.appId,
    } as ReportErrorInfo;
    // 错误类型，需要携带面包屑信息
    if (type === 'error') {
      newRaw.breadcrumbs = this.breadcrumbController.snapshot;
      newRaw.payload = raw.payload;
      newRaw.errorType = raw.payload?.errorType;
    }
    return newRaw;
  }

  /** 销毁监控器 */
  public destroy() {
    // 先排水再撤销：丢掉的计数不可逆，而 transporter 内部已经吞异常，销毁路径上补报是安全的。
    // 此时 disposers 还没开始逆序撤销，BatchReporter 仍然可用（它的 disposer 排在去重层之后）
    this.flushDedupe();

    // 逆序撤销，与注册顺序相反
    while (this.disposers.length) {
      try {
        this.disposers.pop()!();
      } catch (error) {
        console.error('[monitor] collector teardown failed:', error);
      }
    }
  }
  /** 设置 userID */
  public setUser(userId: string) {
    this.reportContext.userId = userId;
  }
}
