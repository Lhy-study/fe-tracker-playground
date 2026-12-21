import { UrlRule } from "./helpers/assist";

export interface BreadcrumbControllerClass {
  addBreadcrumb: (breadcrumb: Breadcrumb) => void;
  snapshot: Breadcrumb[];
}

export type ReportType = "error" | "performance";
export type ReportLevel = "error" | "warning" | "info" | "debug";

export interface ReportInfo {
  type: "error";
  level: ReportLevel;
  message: string;
  payload?: unknown;
}

export interface MonitorContext {
  /** 应用标识 */
  appId: string;
  /** 用户标识 */
  userId: string;
  /** 版本标识 */
  release: string;
}

export type ErrorSource = "js" | "resource" | "promise" | "http";

export interface ReportBase {
  type: "error";
  level: "error" | "warning" | "info" | "debug";
  /** 实践发生时间 （ms），非上报时间 */
  timeStamp: number;
  /** 应用 id */
  appId: string;
  /** 用户 id */
  userId: string;
  /** 上报发生的页面 url */
  pageUrl: string;
  /**
   * 构建版本标识（构建期注入）。
   * 与 sourcemap 归档目录同名，是「压缩堆栈 → 源码位置」还原的唯一钥匙：
   * 少了它就只能猜版本，多了它对不齐也照样全部还原失败。
   */
  release: string;
}

export interface Breadcrumb {
  type: "click" | "route" | "request";
  timeStamp: number;
  message: string;
  data?: Record<string, unknown>;
}

/**
 * 面包屑前的钩子
 * - 返回 null：丢弃该面包屑
 * - 返回新对象：替换面包屑内容（脱敏 / 改写）
 * - 返回 undefined：原样透传
 */
export type BeforeBreadcrumbHook = (
  breadcrumb: Breadcrumb,
) => Breadcrumb | null | void;

/**
 * 重复合并信息（由去重层写入，业务侧不需要关心）。
 * 同一个 fingerprint 的多条报文在服务端属于同一个 issue，计数按 increment 累加。
 */
export interface RepeatInfo {
  /** lead = 桶内首次出现时的即时上报；summary = 桶过期时补报的增量 */
  kind: "lead" | "summary";
  /**
   * 本条覆盖的重复次数增量（不含此前已上报的）。
   * 服务端一律 `issue.count += increment` 即可，不会把首报那次算两遍。
   */
  increment: number;
  /** 该桶内累计总次数（含首报那次），用于服务端校验 / 幂等 */
  count: number;
  /** 该桶内首次发生时间 */
  firstSeen: number;
  /** 该桶内最后一次发生时间 */
  lastSeen: number;
}

export interface ReportErrorInfo extends ReportBase {
  type: "error";
  level: "error";
  errorType: ErrorSource;
  payload: JsExceptionError | ResourceError | MonitorHttp;
  /** 行为面包屑 */
  breadcrumbs: Breadcrumb[];
  /** 去重指纹：同一个指纹代表「同一个错误」，服务端据此做 issue 分组 */
  fingerprint?: string;
  /** 重复合并信息 */
  repeat?: RepeatInfo;
}

/**
 * 上报前钩子
 * - 返回 null：丢弃该事件
 * - 返回新对象：替换事件内容（注入 / 改写）
 * - 返回 undefined：原样透传
 */
export type BeforeSendHook = (data: ReportData) => ReportData | null | void;

export type ReportData = ReportErrorInfo;

export interface PipelineOptions {
  /** 按顺序执行的遗传钩子，可改写 / 丢弃 */
  beforeSend?: BeforeSendHook | BeforeSendHook[];
  /**
   * 声明式黑名单：请求 / 资源 url 命中任一规则则丢弃该事件。
   * 字符串按「包含」匹配，正则按 test 匹配。
   * 典型用途：把 SDK 自己的上报地址排除，避免上报请求失败后再次上报形成死循环。
   */
  ignoreUrls?: UrlRule[];
}

export type Transporter = (data: ReportData[], opts: { sync: boolean }) => void;

/** 错误去重配置：同一个错误在一个时间桶内最多上报两条（一条带现场 + 一条带次数） */
export interface DedupeOptions {
  /** 总开关，默认 true。关掉时退化为透明转发 */
  enabled?: boolean;
  /**
   * 时间桶宽度（ms），默认 60000。
   * 时间被切成连续等宽的桶，桶号 = floor(发生时间 / bucketWidth)。
   * 同一个错误在每个桶里：第一条立即上报，其余只累加计数，桶过期时把次数补报出去。
   * 调小 → 计数更及时、请求更多；调大 → 更省请求、计数更迟。
   */
  bucketWidth?: number;
  /** 过期桶的扫描周期（ms），默认 1000。纯实现细节，只影响补报的及时性 */
  sweepInterval?: number;
  /** 桶表上限，默认 200。超出后淘汰桶号最老的条目（淘汰前会先补报它欠的次数） */
  maxEntries?: number;
  /** 跳过去重的判定，默认对跨域匿名脚本错误（Script error.）放行 */
  shouldSkip?: (data: ReportData) => boolean;
  /** 页面维度归一化（如 /user/123 → /user/:id），默认只取 pathname。折叠越狠越可能误合并 */
  normalizePageUrl?: (pageUrl: string) => string;
}

export interface MonitorConfig extends PipelineOptions {
  appId: string;
  /** 只负责「怎么发」，结构由 SDK 决定 */
  report: Transporter;
  /**
   * 面包屑钩子：按条决定丢弃 / 改写（可传单个或多个，按顺序执行）。
   * 与 beforeSend 同层，负责隐私脱敏 / 噪音过滤；使用者的钩子不可信，异常由 SDK 吞掉。
   */
  beforeBreadcrumb?: BeforeBreadcrumbHook | BeforeBreadcrumbHook[];
  /** 错误去重：同一错误在一个时间桶内最多上报两条。不传则用默认策略 */
  dedupe?: DedupeOptions;
  /** 上报版本号 */
  version: string;
}

// 收集器相关的注销函数
export type Disposer = () => void;

export interface CollectorContext {
  /** 面包屑存储：click / route / request 写入 */
  breadcrumb: BreadcrumbControllerClass;
  /** 原始事实出口：交给 Monitor 归一化 + 管道 */
  capture: (raw: CaptureRaw) => void;
  config: MonitorConfig;
}

/** 上报时原始的信息格式，针对上报错误类型信息 */
export interface CaptureRaw {
  /** 上报的错误信息 */
  type: ReportType;
  level: "error" | "warning" | "info" | "debug";
  /** 实践发生时间 （ms），非上报时间 */
  timeStamp: number;
  /** 上报发生的页面 url */
  pageUrl: string;
  /** 每个类型的信息对应的独有字段 */
  payload: JsExceptionError | ResourceError | MonitorHttp;
}

/** js 执行错误（同步） */
export type JsExceptionError = {
  /** 错误信息 */
  errorType: "js" | "promise";
  /** 调用栈 */
  stack?: string;
  /** 发生错误文件名 */
  filename?: string;
  /** 发生错误行号 */
  line?: number | string;
  /** 发生错误列号 */
  column?: number | string;
};

/** 资源错误 */
export type ResourceError = {
  /** 错误类型 */
  errorType: "resource";
  /** 错误信息 */
  tagName?: string;
  resourceType?: string;
  resourceUrl?: string;
};

export type MonitorHttp = {
  /** 错误类型 */
  errorType: "http";
  /** 请求方法 */
  method: string;
  /** 请求 url */
  url: string | URL;
  /** 发送时间（ms） */
  sTime: number;
  /** 请求数据 */
  reqData?: any;
  /** 响应类型 */
  responseType?: XMLHttpRequestResponseType;
  /** 响应状态码 */
  status?: number;
  /** 响应数据 */
  response?: any;
  /** 响应时间（ms） */
  elapsedTime?: number;
  /** 请求类型 xhr / fetch 等等 */
  reqType?: string;
  /** 错误类型：http(4xx/5xx) / network(断网、跨域被拦等) / timeout(超时), 仅 xhr 请求类型错误时有 */
  httpErrorType?: string;
};

export interface MonitorXMLHttpRequest extends XMLHttpRequest {
  monitor_xhr: MonitorHttp;
}
