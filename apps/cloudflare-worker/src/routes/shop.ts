import type { RouteRef } from '../types';
import { METHOD } from '../types';
import { checkout, coupons, getGoods, listGoods } from '../handlers/shop';

export const shopRoutes: RouteRef[] = [
  { method: METHOD.GET, path: "/api/shop/goods", handler: listGoods },
  { method: METHOD.GET, path: "/api/shop/goods/:id", handler: getGoods },
  { method: METHOD.POST, path: "/api/shop/checkout", handler: checkout },
  { method: METHOD.GET, path: "/api/shop/coupons", handler: coupons },
];
