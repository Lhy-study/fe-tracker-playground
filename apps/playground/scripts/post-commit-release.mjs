#!/usr/bin/env node
/**
 * husky post-commit 钩子入口。
 *
 * 只在本次提交改到「会影响 playground release 内容哈希」的输入时才自动发布
 * （输入清单与 apps/playground/vite.config.ts 的 HASH_INPUTS 保持一致）。
 * 发布动作复用 publish-release.mjs，并附加 --post-commit：此时 commit 刚生成、还没 push，
 * 跳过脚本默认的 origin 同步校验，其它校验（工作区干净等）保持不变。
 */

import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '../../..');

/** 与 vite.config.ts 的 HASH_INPUTS 一致；改那里时记得同步这里。 */
const RELEASE_INPUTS = [
  'apps/playground/src',
  'apps/playground/index.html',
  'apps/playground/package.json',
  'apps/playground/vite.config.ts',
  'packages/monitor-sdk/src',
  'packages/monitor-sdk/package.json',
  'pnpm-lock.yaml',
];

function git(args, { quiet = false } = {}) {
  const r = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
  if (r.status !== 0) {
    if (!quiet)
      console.warn(`[auto-release] git ${args.join(' ')} 失败：${(r.stderr || '').trim()}`);
    return null;
  }
  return r.stdout || '';
}

const hasParent = git(['rev-parse', '--verify', '--quiet', 'HEAD^'], { quiet: true }) !== null;
const changed = git(
  hasParent
    ? ['diff', '--name-only', '-z', 'HEAD^', 'HEAD']
    : ['diff-tree', '--root', '--no-commit-id', '--name-only', '-r', '-z', 'HEAD'],
  { quiet: true },
);
if (changed === null) process.exit(0);

const files = changed.split('\0').filter(Boolean);
const touchesReleaseInput = files.some((file) =>
  RELEASE_INPUTS.some((input) => file === input || file.startsWith(`${input}/`)),
);

if (!touchesReleaseInput) {
  console.log('[auto-release] 本次提交未改动 playground 的 release 输入，跳过 release。');
  process.exit(0);
}

const status = git(['status', '--porcelain']);
if (status === null || status.trim()) {
  console.warn(
    '[auto-release] 工作区不干净，跳过自动 release；请整理后手动运行 `pnpm release:playground`。',
  );
  process.exit(0);
}

console.log('[auto-release] 本次提交改动了 playground 的 release 输入，自动发布 …');
const result = spawnSync(
  process.execPath,
  [resolve(scriptDir, 'publish-release.mjs'), '--post-commit'],
  { cwd: repoRoot, stdio: 'inherit' },
);
if (result.error) console.error('[auto-release] 无法启动发布脚本：', result.error.message);
if (result.status !== 0) {
  console.error('\n[auto-release] 自动发布失败（commit 已完成，不受影响）。');
  console.error('[auto-release] 排查后可手动运行 `pnpm release:playground`。');
}
process.exit(result.status ?? 1);
