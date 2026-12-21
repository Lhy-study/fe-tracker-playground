/** 任意可被 patch 的宿主对象或普通对象 */
type PatchTarget = object;

/** 被 patch 的目标方法签名 */
type AnyFn = (...args: any[]) => any;

/**
 * 前置钩子的「内部存储类型」。
 *
 * 它只负责在 Entry / PatchPair 里存函数，是一个宽泛化的类型：
 * `this` 取 ThisParameterType<F>，而 lib.dom 里的方法签名（比如 fetch、open）
 * 并没有显式声明 this 参数，所以这里实际会落到 unknown。
 * 真正给调用方用的精确类型写在 replaceHandler 的入参上（`this: T`），
 * 两者通过注册时的 `as Handler` 转换衔接。
 */
type Handler<F extends AnyFn = AnyFn> = (
  this: ThisParameterType<F>,
  ...args: Parameters<F>
) => void;

/**
 * 后置钩子的「内部存储类型」。
 * - result：原函数的返回值
 * - ctx：配对的那个前置钩子的返回值（每次调用一份，见 replaceHandler 注释）
 * 位置必须在 result 之后，其后的 ...args 与前置钩子收到的入参完全一致。
 */
type AfterHandler<F extends AnyFn = AnyFn> = (
  this: ThisParameterType<F>,
  result: ReturnType<F>,
  ctx: unknown,
  ...args: Parameters<F>
) => unknown;

/**
 * 一次 replaceHandler 调用 = 一对钩子。
 *
 * ctx 的归属单位是「对」而不是「方法」：一对里的 before 返回什么，
 * 就只有这一对的 after 能拿到，别的模块注册的其它对看不到。
 * after 是可选的——只做副作用（比如记一条面包屑）时可以只注册 before。
 */
interface PatchPair<F extends AnyFn = AnyFn> {
  before: Handler<F>;
  after?: AfterHandler<F>;
}

/**
 * 一个「对象 + 方法」对应的注册条目，一个方法只有一个 wrapper。
 * - original：被替换掉的原函数，wrapper 里调用它
 * - pairs：注册在这个方法上的所有钩子对
 * - wrapper：真正挂到目标对象上的函数，内部驱动所有 pairs
 */
interface Entry<F extends AnyFn = AnyFn> {
  original: F;
  pairs: PatchPair<F>[];
  wrapper: F;
}

/**
 * 撤销函数。
 * - 不传参：撤销自己注册的那一对（含配对的 after）
 * - 传参：撤销 `before === 该函数` 的那一对
 */
type UnPatch<F extends AnyFn = AnyFn> = (target?: Handler<F>) => void;

/**
 * patch 记录表：WeakMap<目标对象, Map<方法名, Entry>>。
 * 用 WeakMap 是为了避免监控模块长期持有目标对象（window、某个实例等）导致无法回收；
 * 内层再按方法名分一层 Map，是因为同一个对象上可能 patch 多个方法
 * （例如 window 上的 fetch，或 XMLHttpRequest.prototype 上的 open / send）。
 */
const registry = new WeakMap<PatchTarget, Map<PropertyKey, Entry<any>>>();

/** 清空后还原原始函数 */
function cleanup(
  origin: PatchTarget,
  prop: PropertyKey,
  byProp: Map<PropertyKey, Entry<any>>,
  entry: Entry<any>,
): void {
  if (entry.pairs.length === 0) {
    if ((origin as any)[prop] === entry.wrapper) {
      (origin as any)[prop] = entry.original;
    }
    byProp.delete(prop);
  }
}

/**
 * 重写（patch）目标对象上的某个方法，挂上「前置钩子」和可选的「后置钩子」。
 *
 * ── 一次调用 = 一对钩子 ──────────────────────────────────────────────
 * 同一个方法可以被多个模块各自注册一对（例如面包屑采集和错误上报都要 patch
 * window.fetch）。它们共享同一个 wrapper，但各自持有自己的 before / after，
 * 互不干扰，也没有「谁必须先注册」的约束。
 *
 * ── 执行顺序（① ② ③ 都在同一次同步调用内完成，中间不会让出执行权）──
 *   ① 按注册顺序执行所有前置钩子：原函数还没跑，拿不到返回值，
 *      适合采集入参、往 this 上挂状态；
 *   ② 执行原函数，拿到它真正的返回值；
 *   ③ 按注册顺序执行所有后置钩子：第 1 个入参是原函数的返回值，
 *      第 2 个入参是「和它配对的那个前置钩子的返回值」(ctx)。
 *
 * ── ctx 为什么不需要任何外部存储 ─────────────────────────────────────
 * 因为 ① 和 ③ 在同一个同步栈帧里，前置的返回值可以直接放进 wrapper 的
 * 局部数组 ctxs，按 pair 下标喂给对应的 after。于是 ctx 天生就是
 * 「每次调用一份、每对一份」——不存在并发请求互相覆盖的问题，也就不需要
 * 模块级变量 / 栈 / WeakMap 这类外部容器。
 * ⚠️ 所以千万不要把 ctx 写回 pair 对象（例如 pair.ctx = ...）：pairs 数组
 *    长期存在 registry 里，写回等于又造了一份跨调用的共享状态，第二次调用
 *    会覆盖第一次，就又回到那个隐蔽的并发病。
 *
 * ── 返回值如何被接管 ────────────────────────────────────────────────
 * 后置钩子返回 undefined → 原样透传原函数的结果（默认，纯旁路采集）；
 * 后置钩子返回其它值   → 用它替换最终返回给业务方的结果（等于把方法「包装」
 *                        了一层，需要改写返回值时才用）。
 *
 * ── 泛型参数 ───────────────────────────────────────────────────────
 *   T：被 patch 的对象类型。钩子里的 `this` 声明成 T，能精确到具体类型，
 *      例如 patch XMLHttpRequest.prototype.open 时 this 就是 XMLHttpRequest。
 *   K：被 patch 的属性名，取值受 T 约束。
 *   C：前置钩子的返回值类型，会被自动推导、并成为后置钩子 ctx 入参的类型，
 *      不写标注就能一路传下去；只做副作用时 C 推导为 void。
 *
 * @param origin  目标对象，如 window、XMLHttpRequest.prototype
 * @param prop    目标方法名，如 "fetch"、"open"
 * @param handler 前置钩子，其返回值作为 ctx 交给同一对的后置钩子
 * @param after   可选的后置钩子，能拿到返回值与 ctx
 * @returns 撤销函数，语义见 UnPatch
 */
export function replaceHandler<
  T extends PatchTarget,
  K extends keyof T,
  C = void,
>(
  origin: T,
  prop: K,
  handler: T[K] extends AnyFn
    ? (this: T, ...args: Parameters<T[K]>) => C
    : never,
  after?: T[K] extends AnyFn
    ? (
        this: T,
        result: ReturnType<T[K]>,
        ctx: C,
        ...args: Parameters<T[K]>
      ) => unknown
    : never,
): UnPatch {
  // 运行时校验：目标对象或方法不存在时，返回一个什么都不做的撤销函数。
  // 这样调用方不用自己判空，patch 失败也不会让业务代码崩掉。
  if (origin == null) return () => {};
  const type = typeof origin;
  if (type !== "object" && type !== "function") return () => {};

  const raw = (origin as any)[prop];
  if (typeof raw !== "function") return () => {};

  let byProp = registry.get(origin);
  if (!byProp) {
    // 这个对象第一次被 patch，给它建一张「方法名 -> Entry」的表
    byProp = new Map();
    registry.set(origin, byProp);
  }

  let entry = byProp.get(prop);
  if (!entry) {
    // 这个方法还没被 patch 过：记录原函数、造 wrapper、把它挂到目标上。
    // 「一个方法只有一个 wrapper」很关键——若每次都新建 wrapper，就会变成
    // wrapper 套 wrapper：前置钩子被重复触发，unPatch 也还原不干净。
    const original = raw as AnyFn;
    const pairs: PatchPair[] = [];

    // 用普通函数而不是箭头函数：wrapper 必须拿到调用方传进来的 this
    // （patch 原型方法时 this 是实例；patch window.fetch 时 this 是 window），
    // 再原样转交给钩子和原函数，保证业务方的调用行为完全不变。
    const wrapper = function (this: unknown, ...args: any[]) {
      // 本次调用的 ctx 暂存区：只活在这个栈帧里，按 pair 下标对齐。
      // 这就是「ctx 不跨对共享」的落地方式——每对钩子只能读到自己的那格。
      const ctxs: unknown[] = [];

      // ① 前置阶段：原函数尚未执行，此时只能读入参、改状态
      for (const p of pairs) {
        let ctx: unknown;
        try {
          // apply 会把入参原样展开，和调用方传进来的完全一致
          ctx = p.before.apply(this, args);
        } catch {
          /* 监控异常吞掉：采集失败绝不能影响业务 */
        }
        ctxs.push(ctx);
      }

      // ② 执行原函数：这是唯一一次真实调用，它的返回值就是业务方该拿到的东西
      let result: unknown = original.apply(this, args);

      // ③ 后置阶段：拿到返回值之后再让钩子观察 / 改写
      for (let i = 0; i < pairs.length; i++) {
        const p = pairs[i];
        // 只注册了前置钩子（纯副作用）的对，没有 after 可跑
        if (!p.after) continue;
        try {
          // call(this, result, ctx, ...args)：this 与原函数一致，
          // 第 2、3 个参数正是「返回值」和「配对前置钩子的返回值」
          const ret = p.after.call(this, result, ctxs[i], ...args);
          // undefined = 只观察不改写；其它值 = 替换返回值
          if (ret !== undefined) result = ret;
        } catch {
          /* 监控异常吞掉 */
        }
      }

      return result;
    };

    entry = { original, pairs, wrapper: wrapper as AnyFn };
    byProp.set(prop, entry);
    (origin as any)[prop] = wrapper;
  }

  // 新注册的一对追加进同一个数组：wrapper 闭包引用的就是这个 pairs 数组，
  // 所以 push 之后不必重新 patch，后续每次调用都会执行到这一对。
  const pair: PatchPair = { before: handler as Handler };
  if (after) pair.after = after as AfterHandler;
  entry.pairs.push(pair);

  // 撤销以「对」为单位：传 target 时撤销 before === target 的那一对（连带它的
  // after），不传时撤销自己注册的这一对。
  return function unPatch(target?: Handler) {
    const list = entry!.pairs;
    const i = target
      ? list.findIndex((p) => p.before === target)
      : list.indexOf(pair);
    if (i >= 0) list.splice(i, 1);
    // 一对都不剩了就把原函数还原回去（见 cleanup）
    cleanup(origin, prop, byProp!, entry!);
  };
}

/** 从任意位置按 handler 引用移除 */
export function removeHandler<T extends PatchTarget, K extends keyof T>(
  origin: T,
  prop: K,
  handler: T[K] extends AnyFn ? Handler<T[K]> : never,
): boolean {
  const byProp = registry.get(origin);
  const entry = byProp?.get(prop);
  if (!entry) return false;

  const i = entry.pairs.findIndex((p) => p.before === (handler as Handler));
  if (i < 0) return false;

  entry.pairs.splice(i, 1);
  cleanup(origin, prop, byProp!, entry);
  return true;
}

/** 判断 handler 是否已注册 */
export function hasHandler<T extends PatchTarget, K extends keyof T>(
  origin: T,
  prop: K,
  handler: T[K] extends AnyFn ? Handler<T[K]> : never,
): boolean {
  const entry = registry.get(origin)?.get(prop);
  return entry ? entry.pairs.some((p) => p.before === (handler as Handler)) : false;
}
