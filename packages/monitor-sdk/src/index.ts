import Monitor from './core/monitor';
import { MonitorConfig } from './types';

let monitor: Monitor | null = null;

// 确保是单例模式，重复创建不会重复初始化
export function initMonitor(config: MonitorConfig) {
  // 只在首次创建时启动采集：重复 init 不会把收集器注册两遍
  if (!monitor) {
    monitor = new Monitor(config);
    monitor.start();
  }

  const instance = monitor;

  return {
    destroy() {
      if (monitor === instance) {
        instance.destroy();
        monitor = null;
      }
    },
    setUser(userId: string) {
      instance?.setUser(userId);
    },
  };
}
