import { Breadcrumb, CollectorContext, Disposer } from '../types';
import { getTimestamp, isUrlIgnored, toAbsoluteUrl } from '../helpers/assist';
import { replaceHandler } from '../helpers/replace-handler';

/** 收集点击事件屑 */
export function collectClickBreadcrumb(ctx: CollectorContext) {
  const handler = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    if (!target) {
      return;
    }

    // 过滤掉系统元素
    if (target.tagName === 'HTML' || target.tagName === 'BODY') {
      return;
    }

    const className = target?.className || '';
    const content = target?.textContent?.slice(0, 100) || '';
    const tagName = target?.tagName || '';

    const clickBreadcrumb: Breadcrumb = {
      type: 'click',
      timeStamp: getTimestamp(),
      message: `点击元素 | ${target?.tagName || ''} | ${className} | ${content}`,
      data: {
        className,
        content,
        tagName,
      },
    };

    ctx.breadcrumb.addBreadcrumb(clickBreadcrumb);
  };
  window.addEventListener('click', handler, true);

  return () => {
    window.removeEventListener('click', handler, true);
  };
}

/**
 * 开启请求行为收集
 * 覆盖 xhr / fetch 两种请求
 * @returns 取消收集的方法
 */
export function collectReqBreadcrumb(ctx: CollectorContext): Disposer {
  // 黑名单：上报自身的请求不进面包屑，避免噪音
  const ignoreUrls = ctx.config.ignoreUrls ?? [];

  // 请求发出的瞬间落一条面包屑，body / response 交给错误上报通道，这里不采
  const record = (method: string, url: string | URL, reqType: 'xhr' | 'fetch') => {
    // 相对路径统一转绝对地址，方便与错误上报按 url / 时间戳对齐，
    // 也让黑名单匹配与错误上报管道口径一致
    const absUrl = toAbsoluteUrl(url);
    if (isUrlIgnored(absUrl, ignoreUrls)) return;

    const upperMethod = method.toUpperCase();

    ctx.breadcrumb.addBreadcrumb({
      type: 'request',
      timeStamp: getTimestamp(),
      message: `${upperMethod} ${absUrl}`,
      data: {
        method: upperMethod,
        url: absUrl,
        reqType,
      },
    });
  };

  // 重写 xhr：open 调用时请求尚未发出，等价于「发起即记录」
  const unXHR = replaceHandler(XMLHttpRequest.prototype, 'open', (method, url) => {
    record(method, url, 'xhr');
  });

  // 收集 fetch 请求
  const unFetch = replaceHandler(window, 'fetch', (input, init) => {
    // input 可能是 string | URL | Request，需要归一化，且不能把对象直接塞进 data
    let url: string;
    let method: string;

    if (input instanceof Request) {
      // 只读 url / method，不要碰 input.body（一次性流，读了业务侧会报错）
      url = input.url;
      method = init?.method ?? input.method;
    } else {
      url = input.toString();
      method = init?.method ?? 'GET';
    }

    record(method, url, 'fetch');
  });

  return () => {
    unXHR();
    unFetch();
  };
}

/**
 * 开启路由导航行为收集
 * 覆盖 pushState / replaceState / popstate / hashchange 四类导航
 * @returns 取消收集的方法
 */
export function collectRouteBreadcrumb(ctx: CollectorContext): Disposer {
  let lastUrl = window.location.href;
  const record = (to: string, method: string) => {
    if (to === lastUrl) return;

    const from = lastUrl;
    const message = `from: ${from} | to: ${to} | method: ${method}`;
    lastUrl = to;
    ctx.breadcrumb.addBreadcrumb({
      type: 'route',
      timeStamp: getTimestamp(),
      message,
      data: { from, to, method },
    });
  };

  const unPush = replaceHandler(history, 'pushState', (_d, _u, url) =>
    record(String(url ?? lastUrl), 'pushState'),
  );
  const unReplace = replaceHandler(history, 'replaceState', (_d, _u, url) =>
    record(String(url ?? lastUrl), 'replaceState'),
  );

  const onPop = () => record(window.location.href, 'popstate');
  const onHash = () => record(window.location.href, 'hashchange');
  window.addEventListener('popstate', onPop, true);
  window.addEventListener('hashchange', onHash, true);

  // 撤销：patch 的 UnPatch + 事件的 removeEventListener，收敛进一个 Disposer
  return () => {
    unPush();
    unReplace();
    window.removeEventListener('popstate', onPop, true);
    window.removeEventListener('hashchange', onHash, true);
  };
}

export const collectors = [collectReqBreadcrumb, collectRouteBreadcrumb, collectClickBreadcrumb];
