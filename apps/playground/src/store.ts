import { useCallback, useMemo, useState } from 'react';
import type { CartItem, Goods } from './types';

/** 轻量购物车：模块级状态 + hook 封装，避免引入额外状态库 */
let cartItems: CartItem[] = [];
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((fn) => fn());
}

export function addToCart(goods: Goods, quantity = 1) {
  const existing = cartItems.find((item) => item.goods.id === goods.id);
  if (existing) {
    existing.quantity += quantity;
  } else {
    cartItems = [...cartItems, { goods, quantity }];
  }
  emit();
}

export function clearCart() {
  cartItems = [];
  emit();
}

export function useCart() {
  const [version, setVersion] = useState(0);

  const subscribe = useCallback(() => {
    setVersion((v) => v + 1);
  }, []);

  useMemo(() => {
    listeners.add(subscribe);
    return () => {
      listeners.delete(subscribe);
    };
  }, [subscribe]);

  // version 用于触发重渲染；cartItems 为模块级可变引用
  void version;
  return { items: cartItems, addToCart, clearCart };
}
