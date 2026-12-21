import { useState } from 'react';
import { setCurrentUser } from '../monitor';
import './LabPage.scss';

/** 触发 JS 同步异常：访问 undefined 的属性（用断言骗过编译期，运行期真实抛错） */
function triggerJsError() {
  const obj = undefined as unknown as { price: number };
  void obj.price;
}

/** 触发 Promise 未处理异常 */
function triggerPromiseError() {
  void Promise.reject(new Error("库存扣减失败：SKU 已锁定"));
}

/** 触发资源加载错误：加载不存在的图片 */
function triggerResourceError() {
  const img = new Image();
  img.src = "/assets/not-exist-goods.png";
  document.body.appendChild(img);
}

/** 触发 http 错误：请求一个 404 接口 */
async function triggerHttpError() {
  try {
    await fetch("/api/shop/goods/g-9999");
  } catch {
    // 404 会被 SDK 的 fetch 采集器捕获，这里不需要处理
  }
}

export function LabPage() {
  const [userId, setUserId] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  function flash(text: string) {
    setNotice(text);
    window.setTimeout(() => setNotice(null), 2000);
  }

  return (
    <section className="lab">
      <h1 className="lab__title">错误演练场</h1>
      <p className="lab__sub">
        手动触发不同类型错误，SDK 会自动采集、去重并上报到 cloudflare-worker，
        随后可在仪表盘按用户 / 时间 / 版本检索。
      </p>

      <div className="lab__block">
        <h2 className="lab__heading">用户态</h2>
        <div className="lab__row">
          <input
            className="lab__input"
            placeholder="输入 userId（如 u_10086）"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
          />
          <button
            className="lab__btn"
            onClick={() => {
              setCurrentUser(userId.trim());
              flash(`已切换用户：${userId.trim() || "（空，游客）"}`);
            }}
          >
            切换用户
          </button>
        </div>
      </div>

      <div className="lab__block">
        <h2 className="lab__heading">错误触发</h2>
        <div className="lab__grid">
          <button className="lab__btn" onClick={() => { triggerJsError(); flash("已触发 JS 异常"); }}>
            JS 同步异常
          </button>
          <button className="lab__btn" onClick={() => { triggerPromiseError(); flash("已触发 Promise 异常"); }}>
            Promise 未处理异常
          </button>
          <button className="lab__btn" onClick={() => { triggerResourceError(); flash("已触发资源加载错误"); }}>
            资源加载错误
          </button>
          <button className="lab__btn" onClick={() => { void triggerHttpError(); flash("已触发 http 404 错误"); }}>
            HTTP 404 错误
          </button>
        </div>
        <p className="lab__hint">
          注意：JS 异常与 Promise 异常会打断当前渲染树，但 SDK 在捕获阶段采集，不影响上报。
        </p>
      </div>

      {notice ? <p className="lab__notice">{notice}</p> : null}
    </section>
  );
}
