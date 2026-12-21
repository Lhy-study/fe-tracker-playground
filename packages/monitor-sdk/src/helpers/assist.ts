export function isBrowser() {
  return typeof window !== 'undefined';
}

/** 获取当前时间戳（ms） */
export const getTimestamp = () => Date.now();

/** url 黑名单规则：字符串按「包含」匹配，正则按 test 匹配 */
export type UrlRule = string | RegExp;

/** 判断 url 是否命中任一黑名单规则 */
export function isUrlIgnored(url: string, rules: UrlRule[]): boolean {
  return rules.some((rule) =>
    typeof rule === 'string' ? url.includes(rule) : rule.test(url),
  );
}

/** 相对路径转绝对地址：让错误上报与面包屑两处的黑名单匹配口径保持一致 */
export function toAbsoluteUrl(url: string | URL): string {
  try {
    return new URL(url.toString(), window.location.href).href;
  } catch {
    return url.toString();
  }
}
