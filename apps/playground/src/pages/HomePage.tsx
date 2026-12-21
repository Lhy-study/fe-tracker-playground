import { useEffect, useState } from 'react';
import { fetchGoods } from '../api';
import { GoodsCard } from '../components/GoodsCard';
import type { Goods } from '../types';
import './HomePage.scss';

export function HomePage() {
  const [goods, setGoods] = useState<Goods[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchGoods()
      .then((list) => {
        if (!cancelled) setGoods(list);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="home">
      <header className="home__hero">
        <p className="home__eyebrow">MONO SELECTION</p>
        <h1 className="home__title">黑白之间，见物之本。</h1>
        <p className="home__sub">
          这是一个模拟真实业务网站的演练场，已接入 monitor-sdk，页面发生的各类错误会被自动采集并上报。
        </p>
      </header>

      {loading ? (
        <p className="home__state">加载中…</p>
      ) : error ? (
        <p className="home__state home__state--error">加载失败：{error}</p>
      ) : (
        <div className="home__grid">
          {goods.map((item) => (
            <GoodsCard key={item.id} goods={item} />
          ))}
        </div>
      )}
    </section>
  );
}
