import React from 'react';
import ReactDOM from 'react-dom/client';
import { App as AntdApp, ConfigProvider, theme } from 'antd';
// 用 antd 的 ESM 入口：Vite 8 预构建 CJS 的 antd/locale/zh_CN 时 default 会被包两层
import zhCN from 'antd/es/locale/zh_CN';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import App from './App';
import './styles/index.scss';

dayjs.locale('zh-cn');

// 黑白高级感主题：白色为主背景，黑色作为主色 / 强调
const lightTokens = {
  colorPrimary: '#0a0a0a',
  colorInfo: '#0a0a0a',
  colorLink: '#0a0a0a',
  colorLinkHover: '#4a4a45',
  // 黑色主色下，antd 从 colorPrimary 派生的「浅色主色底」会变成深灰 #4a4a4a：
  // Select 选中项、DatePicker 范围高亮会出现黑底黑字。
  // 这里把交互激活底色改回浅灰，黑色只留给主按钮 / 边框 / 选中文字和勾选图标。
  colorPrimaryBg: '#f2f2ed',
  colorPrimaryBgHover: '#eaeae4',
  // 焦点光环由 colorPrimaryBg 派生，覆盖后太淡；单独给一个柔和的灰环。
  controlOutline: 'rgba(10, 10, 10, 0.12)',
  colorBgBase: '#ffffff',
  colorBgContainer: '#ffffff',
  colorBgElevated: '#ffffff',
  colorBorder: '#e5e5e0',
  colorBorderSecondary: '#efefea',
  colorText: '#0a0a0a',
  colorTextSecondary: '#5f5f59',
  colorTextTertiary: '#8e8e87',
  borderRadius: 8,
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
};

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ConfigProvider
      locale={zhCN}
      theme={{ algorithm: theme.defaultAlgorithm, token: lightTokens }}
    >
      <AntdApp>
        <App />
      </AntdApp>
    </ConfigProvider>
  </React.StrictMode>,
);
