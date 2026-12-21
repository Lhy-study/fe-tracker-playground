import type { Coupon, Goods } from './types';

/** 演练场业务接口，全部经 cloudflare-worker（同源 /api，由 vite 代理） */

async function getJson<T>(url: string): Promise<T> {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`请求失败: ${resp.status} ${url}`);
  }
  return (await resp.json()) as T;
}

export async function fetchGoods(): Promise<Goods[]> {
  const data = await getJson<{ ok: boolean; list: Goods[] }>("/api/shop/goods");
  return data.list;
}

export async function fetchGoodsDetail(id: string): Promise<Goods> {
  const data = await getJson<{ ok: boolean; data: Goods }>(`/api/shop/goods/${id}`);
  return data.data;
}

export interface CheckoutResult {
  ok: boolean;
  orderId?: string;
}

export async function submitCheckout(opts: {
  skuId: string;
  quantity: number;
  fail?: boolean;
}): Promise<CheckoutResult> {
  const resp = await fetch("/api/shop/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opts),
  });
  return (await resp.json()) as CheckoutResult;
}

export async function fetchCoupons(): Promise<Coupon[]> {
  const data = await getJson<{ ok: boolean; list: Coupon[] }>("/api/shop/coupons");
  return data.list;
}
