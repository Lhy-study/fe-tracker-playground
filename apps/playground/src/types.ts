/** 演练场业务类型（与 worker /api/shop/* 返回结构对齐） */
export interface Goods {
  id: string;
  name: string;
  price: number;
  inventory: number;
  tags: string[];
}

export interface Coupon {
  code: string;
  off: number;
}

export interface CartItem {
  goods: Goods;
  quantity: number;
}
