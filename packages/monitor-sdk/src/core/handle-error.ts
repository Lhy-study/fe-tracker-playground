import { replaceHandler } from "../helpers/replace-handler";
import {
  CaptureRaw,
  CollectorContext,
  Disposer,
  JsExceptionError,
  MonitorHttp,
  MonitorXMLHttpRequest,
  ResourceError,
} from "../types";
import { getTimestamp } from "../helpers/assist";

/** 资源标签名 -> 资源类型，用于归类是哪类资源加载失败 */
const RESOURCE_TYPE: Record<string, string> = {
  SCRIPT: "script",
  LINK: "css",
  IMG: "img",
  VIDEO: "video",
  AUDIO: "audio",
  SOURCE: "media",
  TRACK: "media",
  IFRAME: "iframe",
  OBJECT: "object",
};

function generateCaptureRaw(payload: any): CaptureRaw {
  return {
    type: "error",
    level: "error",
    payload,
    timeStamp: getTimestamp(),
    pageUrl: window.location.href,
  }
}

export function handleJSException(ctx: CollectorContext): Disposer {
  const errHandle = (event: ErrorEvent) => {
    if (event.target === window && event instanceof ErrorEvent) {
      // js 执行错误
      const errorInfo: JsExceptionError = {
        errorType: "js",
        filename: event.filename,
        line: event.lineno,
        column: event.colno,
        stack: event.error?.stack ?? event.message,
      };

      ctx.capture({
        type: "error",
        level: "error",
        payload: errorInfo,
        timeStamp: getTimestamp(),
        pageUrl: window.location.href,
      });

      return;
    }

    // 资源错误：target 是具体元素（script / link / img…），且不是 ErrorEvent
    if (event.target && event.target !== window) {
      const target = event.target as HTMLElement & {
        src?: string;
        href?: string;
      };

      const errorInfo: ResourceError = {
        errorType: "resource",
        tagName: target.tagName,
        resourceType: RESOURCE_TYPE[target.tagName] ?? "other",
        // script / img / video 是 src，link 是 href
        resourceUrl: target.src || target.href || "",
      };

      ctx.capture({
        type: "error",
        level: "error",
        payload: errorInfo,
        timeStamp: getTimestamp(),
        pageUrl: window.location.href,
      });
    }
  };

  const rejectionHandle = (event: PromiseRejectionEvent) => {
    if (event.reason instanceof Error) {
      ctx.capture({
        type: "error",
        level: "error",
        payload: {
          errorType: "promise",
          filename:
            event.reason?.stack?.split("\n")[1]?.match(/at\s+(.*)/)?.[1] || "",
          line:
            event.reason?.stack
              ?.split("\n")[1]
              ?.match(/at\s+(.*)/)?.[2]
              ?.match(/\d+/)?.[0] || 0,
          column:
            event.reason?.stack
              ?.split("\n")[1]
              ?.match(/at\s+(.*)/)?.[3]
              ?.match(/\d+/)?.[0] || 0,
          stack: event.reason?.stack || "",
        },
        timeStamp: getTimestamp(),
        pageUrl: window.location.href,
      });
    }
  };

  window.addEventListener("error", errHandle, true);

  window.addEventListener("unhandledrejection", rejectionHandle);

  return () => {
    window.removeEventListener("error", errHandle, true);
    window.removeEventListener("unhandledrejection", rejectionHandle);
  };
}

/**
 * 需要挂元素级监听的属性。
 *
 * 与 window 捕获阶段的 error 监听是分工关系：元素已插入文档时，window 的捕获监听就能兜住，
 * 所以这里只补 window 收不到的两类场景：
 *   1. 脱离文档的 img / audio / video —— 抓取由属性赋值直接触发，元素不在文档里也会发请求，
 *      但事件的传播路径不经过 window，只有元素自身的监听能收到；
 *   2. Shadow DOM 内部 —— 资源 error 事件 composed = false，不跨 shadow 边界，window 同样收不到。
 *
 * 据此：
 *   - img / media 补齐上面两类；media 已覆盖 audio / video，单列子类原型取不到访问器，是空转；
 *   - script / link 只需补齐 Shadow DOM（它们必须插入文档才会抓取）；
 *   - iframe 走的是导航而非资源抓取，浏览器不保证派发 error 事件，挂监听也没有意义，故不列。
 */
const targets = [
  [HTMLImageElement, "src"],
  [HTMLMediaElement, "src"],
  [HTMLScriptElement, "src"],
  [HTMLLinkElement, "href"],
] as const;

export function handleResourceError(ctx: CollectorContext): Disposer {
  // 惰性加载，不通过 createElement 创建元素 后进行监听

  if (typeof HTMLElement.prototype.addEventListener !== "function") {
    return () => {};
  }

  function ensureHook(
    el: HTMLElement & { src?: string; href?: string; currentSrc?: string },
  ) {
    if (hooked.has(el)) return;
    hooked.add(el);
    el.addEventListener(
      "error",
      () => {
        if (disposed) return;

        const errorInfo: ResourceError = {
          errorType: "resource",
          tagName: el.tagName,
          resourceType: RESOURCE_TYPE[el.tagName] ?? "other",
          resourceUrl: el.src || el.href || el.currentSrc || "",
        };
        ctx.capture(generateCaptureRaw(errorInfo));
      },
      { capture: true },
    );
  }

  const hooked = new WeakSet();

  /** 已挂上监听的元素无法枚举，注销后靠这个标记拦住迟到的上报 */
  let disposed = false;

  /** 被改写的原型属性，注销时按登记顺序倒着还原 */
  const patches: {
    proto: object;
    prop: PropertyKey;
    desc: PropertyDescriptor;
  }[] = [];

  for (const [Ctor, prop] of targets) {
    const Proto = Ctor?.prototype;
    if (!Proto) continue;

    const desc = Object.getOwnPropertyDescriptor(Proto, prop);
    if (!desc?.set) continue;

    Object.defineProperty(Proto, prop, {
      configurable: true,
      get: desc.get,
      set(value) {
        if (value) ensureHook(this);
        if (desc.set) desc.set.call(this, value);
      },
    });

    // desc 是改写前的那一份，它本身就带着原始的 get/set 与修饰符，还原时整体写回即可
    patches.push({ proto: Proto, prop, desc });
  }

  return () => {
    disposed = true;

    // 倒序还原：若期间被包装了多层，这样能一层层退回最初的描述符
    for (let i = patches.length - 1; i >= 0; i--) {
      Object.defineProperty(patches[i].proto, patches[i].prop, patches[i].desc);
    }
    patches.length = 0;
  };
}

/** 处理 xhr 请求错误 */
export function handleXHRHttpError(ctx: CollectorContext): Disposer {
  if (typeof window?.XMLHttpRequest?.prototype !== "object") {
    return () => {};
  }

  const originXhrProto = window.XMLHttpRequest
    .prototype as MonitorXMLHttpRequest;

  const unPatchXHROpen = replaceHandler(
    originXhrProto,
    "open",
    function (this: MonitorXMLHttpRequest, ...args) {
      // 收集请求的接口信息
      this.monitor_xhr = {
        errorType: "http",
        method: args[0],
        url: args[1],
        sTime: getTimestamp(),
        reqType: "xhr",
      };
    },
  );

  const unPatchXHRSend = replaceHandler(
    originXhrProto,
    "send",
    function (this: MonitorXMLHttpRequest, ...args) {
      const { sTime } = this.monitor_xhr;

      // 共用的上报逻辑：把此刻 xhr 上的信息落到 monitor_xhr 再 capture
      const report = (self: MonitorXMLHttpRequest, httpErrorType: string) => {
        self.monitor_xhr.reqData = args[0];
        self.monitor_xhr.responseType = self.responseType;
        self.monitor_xhr.status = self.status;
        self.monitor_xhr.response = self.response;
        self.monitor_xhr.elapsedTime = getTimestamp() - sTime;
        self.monitor_xhr.errorType = "http";
        self.monitor_xhr.httpErrorType = httpErrorType;

        ctx.capture(generateCaptureRaw(self.monitor_xhr));
      };

      // { once: true } 不能省：同一个 xhr 实例可以被复用（多次 open / send），
      // 不加的话监听器会累积，下一次请求时老监听也会触发，用旧的 sTime 重复上报。
      // 加了之后等价于「每次 send 注册的监听只生效一次」。

      // HTTP 层失败：请求完成了，只是状态码是 4xx / 5xx
      this.addEventListener(
        "load",
        function (this: MonitorXMLHttpRequest) {
          if (this.status >= 200 && this.status < 400) return;
          report(this, "http");
        },
        { once: true },
      );

      // 网络层失败：断网 / DNS 失败 / CORS 被拦截 / 连接重置，status 恒为 0。
      // 浏览器安全模型决定这几种情况在页面侧长得一模一样，区分不了。
      this.addEventListener(
        "error",
        function (this: MonitorXMLHttpRequest) {
          report(this, "network");
        },
        { once: true },
      );

      // 超时：业务侧设置了 xhr.timeout 且真的超时才会触发，status 同样是 0
      this.addEventListener(
        "timeout",
        function (this: MonitorXMLHttpRequest) {
          report(this, "timeout");
        },
        { once: true },
      );

      // 不监听 abort：业务主动取消（切页面 / 组件卸载）属预期行为，上报纯噪音
    },
  );

  return () => {
    unPatchXHROpen();
    unPatchXHRSend();
  };
}

/** 处理 fetch 请求错误 */
export function handleFetchHttpError(ctx: CollectorContext): Disposer {
  if (typeof window?.fetch !== "function") {
    return () => {};
  }

  const unPatchFetch = replaceHandler(
    window,
    "fetch",
    function (...args) {
      const [url, config] = args;
      const sTime = getTimestamp();
      const method = config?.method || "GET";

      const handlerData: MonitorHttp = {
        errorType: "http",
        method,
        url: url.toString(),
        sTime,
        reqData: config?.body || {},
      };

      return handlerData;
    },
    // 后置钩子：入参是 (原函数的返回值, 配对前置钩子的返回值, 原入参...)
    function (response, reqCtx, input) {
      // 前置钩子用 url.toString() 记地址，Request 形态会变成 "[object Request]"，这里纠正
      if (input instanceof Request) {
        reqCtx.url = input.url;
      }
      reqCtx.reqType = "fetch";

      // 统一的上报信封，与上面 XHR 分支保持一致
      const capture = (payload: any) =>
        ctx.capture(generateCaptureRaw(payload));

      // 旁路观察返回的 Promise：只挂 then，绝不把它 return 出去，
      // 否则会顶替掉业务方本该拿到的那个 Promise
      response
        .then(async (res) => {
          const contentType = res.headers.get("content-type") ?? "";

          // clone() 必须在这里同步调用（业务方此刻还没读 body），
          // 之后再 await 读文本，否则会撞上 "body stream already read"
          let text = "";
          try {
            text = await res.clone().text();
          } catch {
            /* 读不出来就放弃 body */
          }

          // fetch 只在网络层失败时 reject，HTTP 4xx / 5xx 是正常 resolve，
          if (res.ok) return;

          reqCtx.status = res.status;
          reqCtx.responseType = contentType.includes("json") ? "json" : "text";
          reqCtx.elapsedTime = getTimestamp() - reqCtx.sTime;
          try {
            reqCtx.response = contentType.includes("json")
              ? JSON.parse(text)
              : text;
          } catch {
            reqCtx.response = text; // 非法 json 就当纯文本
          }
          capture(reqCtx);
        })
        .catch((err: unknown) => {
          // 只有断网 / 跨域 / 超时这类网络层失败才会走到这里
          reqCtx.status = 0; // 0 = 没拿到响应
          reqCtx.responseType = "text";
          reqCtx.elapsedTime = getTimestamp() - reqCtx.sTime;

          capture({
            ...reqCtx,
            error: err instanceof Error ? err.message : String(err),
          });
        });

      // 不 return：返回 undefined 表示不改写返回值，业务方拿到的还是原 Promise
    },
  );

  return () => {
    unPatchFetch();
  };
}

/** 错误收集器 */
export const errorCollectors = [
  handleJSException,
  handleResourceError,
  handleXHRHttpError,
  handleFetchHttpError,
];
