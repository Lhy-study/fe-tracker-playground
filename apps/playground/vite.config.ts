import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const rootDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(rootDir, '../..');

/**
 * release 的内容寻址输入：**只有会影响 playground 构建产物的 application 侧文件**。
 *
 * 刻意不包含 git commit / 全仓内容 / 无关包（dashboard、worker、README…）：
 *   - 改 README、改 worker、改 dashboard、提交多少次 → 这里不变 → release 不变；
 *   - 改 playground 业务代码 / 引入的 monitor-sdk 源码 / 依赖解析 → release 变。
 *
 * 为什么 SDK 源码和 lockfile 也算：它们会被打进 playground 的 bundle 并出现在
 * sourcemap 里，一旦变化而 release 不变，就会拿旧归档还原新产物，堆栈必然对不上。
 */
const HASH_INPUTS = [
  'apps/playground/src',
  'apps/playground/index.html',
  'apps/playground/package.json',
  'apps/playground/vite.config.ts',
  'packages/monitor-sdk/src',
  'packages/monitor-sdk/package.json',
  'pnpm-lock.yaml',
];

function listFiles(relPath: string): string[] {
  const abs = resolve(repoRoot, relPath);
  if (!existsSync(abs)) return [];
  if (statSync(abs).isFile()) return [relPath];

  const out: string[] = [];
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    const child = `${relPath}/${entry.name}`;
    if (entry.isDirectory()) out.push(...listFiles(child));
    else if (entry.isFile()) out.push(child);
  }
  return out;
}

/** 对「application 构建输入」做内容哈希（路径 + 字节，排序后 sha256 取前 8 位） */
function computeAppHash(): string {
  const files = HASH_INPUTS.flatMap(listFiles).sort();
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(file);
    hash.update('\0');
    hash.update(readFileSync(resolve(repoRoot, file)));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 8);
}

/**
 * 构建版本标识（注入为 __APP_VERSION__，最终写入 SDK 上报的 release 字段）。
 *
 * ⚠️ 它必须与 GitHub Release 的 tag 名「完全一致」：worker 还原 sourcemap 时，
 *    就是拿 release 去调 GET /repos/{owner}/{repo}/releases/tags/{release} 定位归档。
 *
 * 格式：{语义版本}-{application 内容哈希}，如 v1.0.0-3f9a2c1d
 *   - 语义版本：package.json 的 version（可用 APP_VERSION 环境变量覆盖，用于发版时定 base）
 *   - 内容哈希：由 HASH_INPUTS 的字节内容算出，代码不变则稳定不变
 *
 * 结果：同一份 application 代码，无论提交/构建多少次，release 都相同；
 * 只有 application 构建输入真的变了，release 才会变（也才需要新的 sourcemap 归档）。
 */
function resolveAppRelease(): string {
  const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8')) as {
    version: string;
  };
  const base = process.env.APP_VERSION?.trim() || `v${pkg.version}`;
  return `${base}-${computeAppHash()}`;
}

const appVersion = resolveAppRelease();
// 构建 / dev 启动时打印，发版时直接拿这个值作为 GitHub Release tag
console.log(`[app-release] ${appVersion}`);

// 演练场本地端口 5173；/api 代理到 cloudflare-worker 本地 dev（8787）
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8787',
    },
  },
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  build: {
    // 生成 .map 供归档到 GitHub Release（hidden：不写 sourceMappingURL，避免线上直接暴露）
    sourcemap: 'hidden',
  },
});
