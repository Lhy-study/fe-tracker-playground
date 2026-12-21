import { BeforeBreadcrumbHook, Breadcrumb, BreadcrumbControllerClass } from '../types';

export class BreadcrumbController implements BreadcrumbControllerClass {
  private breadcrumbs: Breadcrumb[] = [];
  private maxCount: number = 10;
  private readonly hooks: BeforeBreadcrumbHook[] = [];

  constructor(
    maxCount: number = 10,
    beforeBreadcrumb?: BeforeBreadcrumbHook | BeforeBreadcrumbHook[],
  ) {
    this.maxCount = maxCount;
    this.hooks = !beforeBreadcrumb
      ? []
      : Array.isArray(beforeBreadcrumb)
        ? beforeBreadcrumb
        : [beforeBreadcrumb];
  }

  /**
   * 添加面包屑：先过用户钩子（可丢弃 / 改写），再落盘
   * 使用者的钩子不可信，任何异常都必须吞掉，绝不能阻断采集或拖垮业务
   */
  public addBreadcrumb(breadcrumb: Breadcrumb) {
    let current: Breadcrumb | null = breadcrumb;
    for (const hook of this.hooks) {
      try {
        const next = hook(current);
        if (next === null) return; // 丢弃
        if (next) current = next; // 改写
      } catch (error) {
        console.error('beforeBreadcrumb hook error', error);
      }
    }
    if (!current) return;

    this.breadcrumbs.push(current);
    if (this.breadcrumbs.length > this.maxCount) {
      this.breadcrumbs = this.breadcrumbs.slice(-this.maxCount);
    }
  }
  /** 获取储存的面包屑数据 快照视图 */
  get snapshot() {
    return this.breadcrumbs.slice();
  }
}
