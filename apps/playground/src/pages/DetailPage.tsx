import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { fetchGoodsDetail } from '../api';
import { addToCart } from '../store';
import type { Goods } from '../types';
import './DetailPage.scss';

export function DetailPage() {
  const { id = "" } = useParams();
  const [goods, setGoods] = useState<Goods | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [qty, setQty] = useState(1);

  useEffect(() => {
    let cancelled = false;
    fetchGoodsDetail(id)
      .then((data) => {
        if (!cancelled) setGoods(data);
      })
      .catch((err: unknown) => {
        // 商品不存在（404）会走到这里；该 http 错误已被 SDK 自动采集
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading) return <p className="detail__state">加载中…</p>;
  if (error || !goods) {
    return (
      <section className="detail__state detail__state--error">
        <h2>商品不存在或加载失败</h2>
        <p>{error}</p>
        <Link to="/" className="detail__back">返回首页</Link>
      </section>
    );
  }

  const soldOut = goods.inventory <= 0;

  return (
    <section className="detail">
      <div className="detail__thumb" aria-hidden>
        <span className="detail__no">NO.{goods.id.slice(2)}</span>
      </div>
      <div className="detail__info">
        <h1 className="detail__name">{goods.name}</h1>
        <div className="detail__tags">
          {goods.tags.map((tag) => (
            <span key={tag} className="detail__tag">
              {tag}
            </span>
          ))}
        </div>
        <div className="detail__price">
          <span className="detail__currency">¥</span>
          {goods.price.toLocaleString("zh-CN")}
        </div>
        <p className="detail__stock">
          {soldOut ? "已售罄" : `库存 ${goods.inventory} 件`}
        </p>
        <div className="detail__actions">
          <div className="detail__qty">
            <button
              onClick={() => setQty((n) => Math.max(1, n - 1))}
              className="detail__qty-btn"
              aria-label="减少数量"
            >
              −
            </button>
            <span className="detail__qty-num">{qty}</span>
            <button
              onClick={() => setQty((n) => n + 1)}
              className="detail__qty-btn"
              aria-label="增加数量"
            >
              +
            </button>
          </div>
          <button
            className="detail__add"
            disabled={soldOut}
            onClick={() => {
              addToCart(goods, qty);
              window.alert("已加入购物车");
            }}
          >
            {soldOut ? "已售罄" : "加入购物车"}
          </button>
        </div>
      </div>
    </section>
  );
}
