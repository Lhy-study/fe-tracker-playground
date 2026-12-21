import { useState } from 'react';
import { submitCheckout } from '../api';
import { useCart } from '../store';
import './CartPage.scss';

export function CartPage() {
  const { items, clearCart: resetCart } = useCart();
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [failNext, setFailNext] = useState(false);

  const total = items.reduce((sum, item) => sum + item.goods.price * item.quantity, 0);

  async function handleCheckout() {
    if (items.length === 0) return;
    setSubmitting(true);
    setResult(null);
    const first = items[0];
    try {
      // 勾选「模拟结算失败」时会携带 fail=true，worker 返回 500，
      // 该 http 错误会被 SDK 自动采集上报
      const resp = await submitCheckout({
        skuId: first.goods.id,
        quantity: first.quantity,
        fail: failNext,
      });
      if (resp.ok && resp.orderId) {
        setResult(`下单成功，订单号 ${resp.orderId}`);
        resetCart();
      } else {
        setResult("下单失败，请稍后重试");
      }
    } catch (err) {
      setResult(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="cart">
      <h1 className="cart__title">购物车</h1>

      {items.length === 0 ? (
        <p className="cart__empty">购物车还是空的。</p>
      ) : (
        <>
          <ul className="cart__list">
            {items.map((item) => (
              <li key={item.goods.id} className="cart__item">
                <span className="cart__item-name">{item.goods.name}</span>
                <span className="cart__item-qty">×{item.quantity}</span>
                <span className="cart__item-price">
                  ¥{(item.goods.price * item.quantity).toLocaleString("zh-CN")}
                </span>
              </li>
            ))}
          </ul>
          <div className="cart__summary">
            <span className="cart__total-label">合计</span>
            <span className="cart__total">¥{total.toLocaleString("zh-CN")}</span>
          </div>
          <label className="cart__fail">
            <input
              type="checkbox"
              checked={failNext}
              onChange={(e) => setFailNext(e.target.checked)}
            />
            模拟结算服务故障（触发 http 500 错误上报）
          </label>
          <button
            className="cart__submit"
            disabled={submitting}
            onClick={handleCheckout}
          >
            {submitting ? "提交中…" : "去结算"}
          </button>
          {result ? <p className="cart__result">{result}</p> : null}
        </>
      )}
    </section>
  );
}
