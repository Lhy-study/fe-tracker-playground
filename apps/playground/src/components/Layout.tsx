import { NavLink, Outlet } from 'react-router-dom';
import './Layout.scss';

const NAV = [
  { to: "/", label: "首页" },
  { to: "/cart", label: "购物车" },
  { to: "/lab", label: "错误演练场" },
];

export function Layout() {
  return (
    <div className="layout">
      <header className="layout__bar">
        <NavLink to="/" className="layout__brand">
          MONO<span className="layout__brand-dot">.</span>
        </NavLink>
        <nav className="layout__nav">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) =>
                `layout__nav-item${isActive ? " is-active" : ""}`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <span className="layout__version">{__APP_VERSION__}</span>
      </header>
      <main className="layout__main">
        <Outlet />
      </main>
      <footer className="layout__foot">
        MONO · 极简电商演练场 · 接入 monitor-sdk 上报
      </footer>
    </div>
  );
}
