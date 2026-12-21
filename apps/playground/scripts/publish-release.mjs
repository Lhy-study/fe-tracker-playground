#!/usr/bin/env node
/**
 * 演练场发布脚本：构建 → 拿到内容寻址 release → 打 git tag → 建 GitHub Release → 上传 .map
 *
 * 用法：
 *   pnpm --filter playground release             # 正式发布
 *   pnpm --filter playground release --dry-run   # 只构建 + 打印发布计划，不写 tag、不调 GitHub
 *   pnpm --filter playground release --post-commit  # husky post-commit 钩子使用：跳过 origin 同步校验
 *
 * 环境变量（会自动从 apps/cloudflare-worker/.dev.vars 间接加载，不会打印）：
 *   GITHUB_TOKEN          需要该仓库 Contents: Read and write（fine-grained PAT）
 *   GITHUB_RELEASE_TOKEN  可选；专给发布用的写权限 token，优先于 GITHUB_TOKEN
 *   GITHUB_REPO           默认 Lhy-study/fe-tracker-playground
 *
 * 手动发布的前提：工作区必须干净、HEAD 已 push 到 origin。
 * --post-commit 模式由 husky post-commit 钩子调用：此时 commit 刚生成、还没 push，跳过 origin 同步校验。
 * release 是内容寻址的（见 vite.config.ts），tag 必须指向「构建所用的那份代码」所在的 commit。
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(scriptDir, '..');
const repoRoot = resolve(appDir, '../..');

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const postCommit = args.has('--post-commit');

function fail(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

function step(n, title) {
  console.log(`\n[${n}] ${title}`);
}

if (args.has('--help') || args.has('-h')) {
  console.log(
    [
      '用法: pnpm --filter playground release [--dry-run]',
      '流程: build → 内容寻址 release → git tag → 推送 tag → GitHub Release → 上传 dist/**/*.map',
      '      --post-commit  由 husky post-commit 钩子调用：跳过 origin 同步校验（此时 HEAD 尚未 push）',
    ].join('\n'),
  );
  process.exit(0);
}

// ── 0. 从 worker 的 .dev.vars 间接加载环境变量（不直接读文件、不打印 token）──────────
const devVarsPath = resolve(repoRoot, 'apps/cloudflare-worker/.dev.vars');
if (existsSync(devVarsPath) && typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile(devVarsPath);
  } catch (error) {
    console.warn(
      `   ⚠ 读取 .dev.vars 失败（忽略，继续用现有环境变量）：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

const repo = (process.env.GITHUB_REPO || 'Lhy-study/fe-tracker-playground').trim();
const token = (process.env.GITHUB_RELEASE_TOKEN || process.env.GITHUB_TOKEN || '').trim();
const branchHint = '请先 commit 并 push 后重试';

if (!dryRun && !token) {
  fail(
    '缺少 GITHUB_TOKEN。发布需要写 GitHub Release / 上传资产：' +
      '请设置 GITHUB_TOKEN（Contents: Read and write）或 GITHUB_RELEASE_TOKEN。',
  );
}

function run(command, cmdArgs, options = {}) {
  return spawnSync(command, cmdArgs, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    ...options,
  });
}

function git(gitArgs, { allowFail = false } = {}) {
  const r = run('git', gitArgs);
  if (r.status !== 0) {
    if (allowFail) return null;
    fail(`git ${gitArgs.join(' ')} 失败：${(r.stderr || '').trim()}`);
  }
  return (r.stdout || '').trim();
}

// ── 预检：正式发布要求工作区干净（tag 必须指向「构建所用代码」的 commit）──────
if (!dryRun) {
  const dirty = git(['status', '--porcelain']);
  if (dirty) {
    fail(
      '工作区不干净，无法发布。请先 commit 并 push 后重试。\n' +
        dirty.split('\n').slice(0, 12).join('\n'),
    );
  }
}

// ── 1. 构建，解析内容寻址 release ──────────────────────────────────────
step(1, '构建 playground …');
const build = run('pnpm', ['run', 'build'], { cwd: appDir });
if (build.status !== 0) {
  process.stderr.write(build.stdout || '');
  process.stderr.write(build.stderr || '');
  fail('构建失败');
}
const buildOutput = `${build.stdout || ''}\n${build.stderr || ''}`;
const releaseMatch = buildOutput.match(/\[app-release\]\s+(\S+)/);
if (!releaseMatch) fail('没有从构建输出里解析到 [app-release]，构建可能未成功');
const release = releaseMatch[1];
console.log(`   release = ${release}`);

// ── 2. 收集 .map 资产 ─────────────────────────────────────────────────
function collectMaps(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectMaps(full));
    else if (entry.isFile() && entry.name.endsWith('.map')) out.push(full);
  }
  return out.sort();
}
const mapFiles = collectMaps(resolve(appDir, 'dist'));
if (mapFiles.length === 0) {
  fail('dist 下没有 .map 文件。检查 vite.config.ts 的 build.sourcemap 是否开启。');
}
step(2, 'sourcemap 资产');
for (const file of mapFiles) {
  const kb = (statSync(file).size / 1024).toFixed(1);
  console.log(`   - ${basename(file)} (${kb} KB)`);
}

// ── 3. git 状态检查：必须干净且 HEAD 已同步到 origin ───────────────────
step(3, '检查 git 状态 …');
const status = git(['status', '--porcelain']);
if (status) {
  const lines = status.split('\n').slice(0, 12).join('\n');
  if (dryRun) {
    console.warn('   ⚠ 工作区不干净：正式发布会拒绝（tag 必须指向构建所用代码的 commit）。');
    console.warn(`   ${lines}`);
  } else {
    fail(`工作区不干净，无法发布。请先 commit 并 push。\n${lines}`);
  }
} else {
  console.log('   工作区干净 ✓');
}

const head = git(['rev-parse', 'HEAD']);
const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
console.log(`   HEAD ${head.slice(0, 12)} @ ${branch}`);

if (postCommit && !dryRun) {
  console.log('   [post-commit] 跳过 origin 同步校验（HEAD 刚提交，尚未 push）');
} else if (!dryRun) {
  const remoteLine = git(['ls-remote', 'origin', `refs/heads/${branch}`], { allowFail: true });
  if (!remoteLine) {
    fail(`无法读取 origin/${branch} 的状态（网络问题或分支未推送）。` + branchHint);
  }
  const remoteSha = (remoteLine.split(/\s+/)[0] || '').trim();
  if (remoteSha !== head) {
    fail(`origin/${branch} 与本地 HEAD 不一致，` + branchHint);
  }
  console.log(`   origin/${branch} 已与本地同步 ✓`);
}

// ── 4. git tag ────────────────────────────────────────────────────────
step(4, `git tag ${release}`);
const localTag = git(['rev-parse', '-q', '--verify', `refs/tags/${release}`], { allowFail: true });
if (localTag) {
  if (localTag !== head) {
    console.warn(
      `   ⚠ 本地已存在 tag ${release}，指向 ${localTag.slice(0, 12)}（不是当前 HEAD）。` +
        '内容哈希相同说明应用代码一致，复用已有 tag。',
    );
  } else {
    console.log('   本地 tag 已存在且指向 HEAD');
  }
} else if (dryRun) {
  console.log('   [dry-run] 将创建 tag');
} else {
  git(['tag', release]);
  console.log('   已创建本地 tag');
}

if (dryRun) {
  console.log('   [dry-run] 将推送 tag 到 origin');
} else {
  const remoteTag = git(['ls-remote', '--tags', 'origin', `refs/tags/${release}`], {
    allowFail: true,
  });
  if (remoteTag) {
    console.log('   远端 tag 已存在，跳过推送');
  } else {
    git(['push', 'origin', `refs/tags/${release}`]);
    console.log('   已推送 tag 到 origin');
  }
}

// ── 5. GitHub Release + 上传 .map ──────────────────────────────────────
step(5, 'GitHub Release 与 sourcemap 上传');
if (dryRun) {
  console.log(`   [dry-run] repo = ${repo}`);
  console.log(
    `   [dry-run] 将创建/复用 tag=${release} 的 Release 并上传 ${mapFiles.length} 个 .map`,
  );
  console.log('   [dry-run] 未写 tag、未调用 GitHub API、未上传资产。');
  process.exit(0);
}

const apiHeaders = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'fe-tracker-release-script',
};

function githubHint(status) {
  if (status === 403 || status === 404) {
    return (
      '\n提示：发布需要 token 对 ' +
      repo +
      ' 具备 Contents: Read and write 权限（fine-grained PAT）。' +
      '若现有 GITHUB_TOKEN 只有只读权限，可在 GitHub 上调高，或新建写权限 token 并在 .dev.vars 中设置 GITHUB_RELEASE_TOKEN。'
    );
  }
  return '';
}

async function github(method, apiPath, { body, allow404 = false } = {}) {
  const res = await fetch(`https://api.github.com${apiPath}`, {
    method,
    headers: { ...apiHeaders, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (allow404 && res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(
      `GitHub API ${method} ${apiPath} → ${res.status} ${text.slice(0, 400)}${githubHint(res.status)}`,
    );
  }
  if (res.status === 204) return null;
  return res.json();
}

const releaseBody = [
  `## ${release}`,
  '',
  '- 数据来源：`apps/playground` 内容寻址构建（release = 语义版本-应用内容哈希）',
  '- 本 Release 的 assets 为构建产物 sourcemap，供 cloudflare-worker 的 `/api/telemetry/sourcemap` 还原压缩堆栈',
  '- 由 `apps/playground/scripts/publish-release.mjs` 自动发布',
].join('\n');

let releaseInfo = await github(
  'GET',
  `/repos/${repo}/releases/tags/${encodeURIComponent(release)}`,
  { allow404: true },
);
if (releaseInfo) {
  console.log(`   Release 已存在，复用：${releaseInfo.html_url}`);
} else {
  releaseInfo = await github('POST', `/repos/${repo}/releases`, {
    body: {
      tag_name: release,
      name: release,
      body: releaseBody,
      draft: false,
      prerelease: false,
    },
  });
  console.log(`   已创建 Release：${releaseInfo.html_url}`);
}

for (const file of mapFiles) {
  const name = basename(file);
  const existing = (releaseInfo.assets || []).find((a) => a.name === name);
  if (existing) {
    await github('DELETE', `/repos/${repo}/releases/assets/${existing.id}`);
    console.log(`   已删除同名旧资产 ${name}，准备重传`);
  }
  const buf = readFileSync(file);
  const uploadUrl = `https://uploads.github.com/repos/${repo}/releases/${releaseInfo.id}/assets?name=${encodeURIComponent(name)}`;
  const resp = await fetch(uploadUrl, {
    method: 'POST',
    headers: { ...apiHeaders, 'Content-Type': 'application/octet-stream' },
    body: buf,
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(
      `上传 ${name} 失败：${resp.status} ${text.slice(0, 300)}${githubHint(resp.status)}`,
    );
  }
  const asset = await resp.json();
  console.log(`   已上传 ${name}（${(asset.size / 1024).toFixed(1)} KB）`);
}

console.log(`\n✓ 发布完成：${releaseInfo.html_url}`);
console.log(`  release=${release}，assets=${mapFiles.length} 个 .map`);
