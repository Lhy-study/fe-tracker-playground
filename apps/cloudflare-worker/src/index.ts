/**
 * Cloudflare Worker 入口
 *
 * 只负责把 fetch 交给路由器；端点声明在 routes/ 中，处理函数在 handlers/ 中。
 */
import { createRouter } from './router';
import { routes } from './routes';
import type { Env } from './types';

const router = createRouter(routes);

export default {
  fetch: router,
} satisfies ExportedHandler<Env>;
