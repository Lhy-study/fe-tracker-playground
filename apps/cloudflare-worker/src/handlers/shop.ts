import type { RouteHandler } from '../types';

/**
 * 演练场「模拟业务网站」的后端接口，全部落在 cloudflare-worker 上。
 * 有意混入若干会返回 4xx/5xx 的路径，便于在演练场内触发 http 类型错误上报。
 */

interface Goods {
  id: string;
  name: string;
  price: number;
  inventory: number;
  tags: string[];
}

const GOODS: Goods[] = [
  { id: "g-1001", name: "极简羊毛大衣", price: 1299, inventory: 12, tags: ["冬季", "羊毛"] },
  { id: "g-1002", name: "哑光纯棉衬衫", price: 339, inventory: 0, tags: ["基础款", "透气"] },
  { id: "g-1003", name: "手工小牛皮斜挎包", price: 2699, inventory: 5, tags: ["真皮", "手工"] },
  { id: "g-1004", name: "莫代尔垂感长裤", price: 429, inventory: 23, tags: ["垂感", "通勤"] },
  { id: "g-1005", name: "粗犷帆布托特包", price: 259, inventory: 31, tags: ["帆布", "大容量"] },
];

/** 商品列表 */
export const listGoods: RouteHandler = async () => {
  return Response.json({ ok: true, list: GOODS });
};

/** 商品详情；id 不存在时返回 404（演练场可借此触发 http 错误上报） */
export const getGoods: RouteHandler = async ({ params }) => {
  const goods = GOODS.find((g) => g.id === params.id);
  if (!goods) {
    return Response.json({ ok: false, message: "商品不存在" }, { status: 404 });
  }
  return Response.json({ ok: true, data: goods });
};

interface CheckoutBody {
  fail?: boolean;
  skuId?: string;
  quantity?: number;
}

/** 提交订单；fail=true 时模拟结算服务 500，触发 http 错误上报 */
export const checkout: RouteHandler<CheckoutBody> = async ({ body }) => {
  const { fail = false, skuId = "", quantity = 1 } = body ?? {};

  if (fail) {
    return Response.json(
      { ok: false, message: "库存服务不可用" },
      { status: 500 },
    );
  }

  const orderId = `SO${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
  return Response.json({ ok: true, orderId, skuId, quantity });
};

/** 优惠券查询；偶发 503，用于演示资源类不稳定的后端 */
export const coupons: RouteHandler = async () => {
  if (Math.random() < 0.5) {
    return Response.json({ ok: false, message: "券服务繁忙，请稍后重试" }, { status: 503 });
  }
  return Response.json({ ok: true, list: [{ code: "BLACK50", off: 50 }] });
};
