import { initMonitor } from 'monitor-sdk';

/** 上报地址：走同源 /api/telemetry，由 vite 代理到 cloudflare-worker */
const REPORT_URL = "/api/telemetry";

/**
 * 演练场接入 monitor-sdk。
 * report 是 SDK 交给我们的「怎么发」回调：SDK 负责采集、去重、打包，
 * 我们只负责把批量报文 POST 到 worker。
 */
export const monitor = initMonitor({
  appId: "mono-mall",
  version: __APP_VERSION__,
  report(data, opts) {
    const payload = JSON.stringify(data);
    const headers = { "Content-Type": "application/json" };

    // 页面卸载等同步场景：优先 sendBeacon，避免请求被浏览器掐断
    if (opts.sync && typeof navigator !== "undefined" && navigator.sendBeacon) {
      const blob = new Blob([payload], { type: "application/json" });
      navigator.sendBeacon(REPORT_URL, blob);
      return;
    }

    fetch(REPORT_URL, {
      method: "POST",
      headers,
      body: payload,
      keepalive: true,
    }).catch(() => {
      // 上报失败静默：不能让「上报」这个动作自身再触发一次错误上报，形成死循环
    });
  },
  // 黑名单：把自己上报地址排除，避免上报请求失败后再次上报
  ignoreUrls: [REPORT_URL],
  // 错误去重：同一个错误 60s 内首报 + 汇总，演练场演示时保留默认即可
  dedupe: { enabled: true },
});

/** 切换用户：模拟登录态，后续上报都带上这个 userId */
export function setCurrentUser(userId: string) {
  monitor.setUser(userId);
}
