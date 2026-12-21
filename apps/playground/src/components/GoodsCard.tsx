import { Link } from 'react-router-dom';
import type { Goods } from '../types';
import './GoodsCard.scss';

export function GoodsCard({ goods }: { goods: Goods }) {
  const soldOut = goods.inventory <= 0;
  return (
    <Link to={`/goods/${goods.id}`} className="goods-card">
      <div className="goods-card__thumb" aria-hidden>
        {soldOut ? <span className="goods-card__soldout">售罄</span> : null}
        <span className="goods-card__no">NO.{goods.id.slice(2)}</span>
      </div>
      <div className="goods-card__meta">
        <h3 className="goods-card__name">{goods.name}</h3>
        <div className="goods-card__tags">
          {goods.tags.map((tag) => (
            <span key={tag} className="goods-card__tag">
              {tag}
            </span>
          ))}
        </div>
        <div className="goods-card__price">
          <span className="goods-card__currency">¥</span>
          {goods.price.toLocaleString("zh-CN")}
        </div>
      </div>
    </Link>
  );
}
