# fe-tracker-playground

前端监控 SDK 演练场：一个模拟真实业务网站（演练场）+ 一个监控仪表盘，
中间经 Cloudflare Worker 收发数据，并支持通过 GitHub Release 归档的 sourcemap 还原压缩堆栈到源码。

## 仓库结构

```text
apps/
  playground/          # 演练场：模拟极简电商网站，接入 monitor-sdk 上报错误
  dashboard/           # 仪表盘：antd 检索 / 展示上报数据，stack 错误还原源码
  cloudflare-worker/   # 数据中枢：接收上报、过滤查询、sourcemap 还原
packages/
  monitor-sdk/         # 前端监控 SDK：错误采集 / 去重 / 面包屑 / 批量上报
```

## 快速开始

```bash
# 1. 安装依赖
pnpm install

# 2. 构建 SDK（产出 dist 供演练场消费）
pnpm build:sdk

# 3. 初始化 worker 本地 D1（建表 + 灌入示例数据）
pnpm db:apply

# 4. 三个终端分别启动
pnpm dev:worker      # Cloudflare Worker，localhost:8787
pnpm dev:playground  # 演练场，localhost:5173
pnpm dev:dashboard   # 仪表盘，localhost:5174
```

启动后：

1. 打开 http://localhost:5173 ，在「错误演练场」页手动触发各类错误；
2. 打开 http://localhost:5174 ，即可按 userId / 发生时间 / 版本 / 错误类型检索上报数据。

## 构建版本（release）如何确定

SDK 上报的 `release` 字段 = 构建版本标识，**必须与 GitHub Release 的 tag 名完全一致**，
worker 正是拿它当 key 去定位 sourcemap 归档的。

release 采用**内容寻址**：`{语义版本}-{application 内容哈希}`，例如 `v1.0.0-3f9a2c1d`。

- **语义版本**：`package.json` 的 `version`（可用 `APP_VERSION` 环境变量覆盖 base）；
- **内容哈希**：`apps/playground/vite.config.ts` 在构建时对「application 构建输入」做 sha256 取前 8 位。
  输入范围 = `apps/playground/src`、`index.html`、`package.json`、`vite.config.ts`，
  以及它引入的 `packages/monitor-sdk/src`、`packages/monitor-sdk/package.json` 和 `pnpm-lock.yaml`。

这样做的效果：

| 变化 | release 是否变化 |
| --- | --- |
| 改 playground 业务代码 / SDK 源码 / 依赖 | ✅ 变，需重新归档 sourcemap |
| 改 README / worker / dashboard / 其他包 | ❌ 不变 |
| 同一份代码提交多次 / 重复构建 | ❌ 不变（内容相同 → 哈希相同） |

发版示例：

```bash
# 本地构建：release 形如 v1.0.0-3f9a2c1d
pnpm --filter playground build

# 发布时指定语义版本（哈希仍由内容算出）
APP_VERSION=v1.2.0 pnpm --filter playground build
# Windows PowerShell:
# $env:APP_VERSION='v1.2.0'; pnpm --filter playground build
```

构建产物会额外生成 `.map` 文件（`build.sourcemap: 'hidden'`，不写 sourceMappingURL）。
构建 / dev 启动时会打印 `[app-release] v1.0.0-xxxxxxxx`，页面左下角也会显示当前 release。

## 发布：打 tag + 上传 sourcemap

`pnpm --filter playground release` 一条命令完成：构建 → 取得内容寻址 release →
创建并推送同名 git tag → 创建 GitHub Release → 把 `dist/**/*.map` 上传为 Release assets。

```bash
# 前置：把改动 commit 并 push 到 origin（脚本会校验工作区干净、HEAD 与 origin 同步）
git add -A && git commit -m "chore: ..." && git push origin master

# 先预览：只构建 + 打印计划，不写 tag、不调 GitHub
pnpm --filter playground release --dry-run

# 正式发布
pnpm --filter playground release
```

- 脚本：`apps/playground/scripts/publish-release.mjs`
- 环境变量：自动从 `apps/cloudflare-worker/.dev.vars` 间接加载 `GITHUB_REPO` / `GITHUB_TOKEN`
- **token 权限**：worker 读取 release 只需只读，但发布要写权限 ——
  fine-grained PAT 需要 `Contents: Read and write`；不想改 worker 的只读 token 时，
  可在 `.dev.vars` 里单独配置写权限的 `GITHUB_RELEASE_TOKEN`（优先级高于 `GITHUB_TOKEN`）
- 幂等：同一 release 重复执行会复用已有 tag / Release，删除同名旧 asset 后重传
- 发布失败（如 403 权限不足）时脚本会给出明确提示

## SourceMap 源码还原（GitHub Release 归档）

仪表盘展示 `js` / `promise` 类型错误时，会调用 worker 的 `/api/telemetry/sourcemap`
接口，经 GitHub Release API 拉取对应版本的 `.map` 文件，把压缩堆栈还原成源码片段。

### 配置

1. 用 `pnpm --filter playground release` 自动创建 Release 并上传 `.map`（见上一节）。
   手动方式：在 GitHub 仓库（`Lhy-study/fe-tracker-playground`，public）创建一个 **Release**，
   tag 名 = 构建版本标识（如 `v1.0.0-3f9a2c1d`），并把 `dist/**/*.map` 作为该 Release 的 **asset** 上传；
2. 复制 `apps/cloudflare-worker/.dev.vars.example` 为 `.dev.vars`，填入：

```bash
GITHUB_REPO=Lhy-study/fe-tracker-playground
GITHUB_TOKEN=          # public 仓库可留空；私库需 fine-grained PAT（Contents: Read-only）
```

> `.dev.vars` 已被 `.gitignore` 排除，不会提交到 git。
> 匿名访问 GitHub API 有 60 次/小时的限流，worker 已用 Cache API 缓存 release 列表与 `.map` 内容。

未配置 `GITHUB_REPO` 时，源码还原会优雅降级：只展示原始堆栈文本，不报错、不影响其余功能。

### 本地验证 sourcemap 还原

dev server（5173）里的堆栈是 Vite 转换后的 TS/TSX 源码路径，浏览器已经直接给出源码位置，没有可还原的压缩位置。因此这类堆栈在仪表盘会显示 `DEV_STACK` 提示，不会请求 worker。

要验证 sourcemap 还原，请用生产构建采集的堆栈：

```bash
pnpm --filter playground build
pnpm --filter playground preview -- --port 4173   # preview 继承 server.proxy，/api 同样代理到 8787
```

在 http://localhost:4173/lab 触发错误，再打开仪表盘里这条新上报的详情即可。生产构建的堆栈帧是 `/assets/index-*.js:line:column`，worker 会按 `release` 找到对应的 GitHub Release，拉取 `.map` 还原到源码。

> 本地预览与正式发布的 release 同名（同一份源码算出的内容哈希相同），sourcemap 使用已发布的 release asset。

## 常用脚本

```bash
pnpm build:all        # 构建 SDK + 演练场 + 仪表盘
pnpm typecheck        # 全 workspace 类型检查
pnpm lint             # ESLint（本仓库统一配置）
pnpm format           # Prettier 格式化
pnpm release:playground  # 构建 → 打 tag → 建 GitHub Release → 上传 .map
pnpm db:reset         # 清空本地 D1 数据
pnpm db:apply         # 建表
```

## 部署到 Cloudflare

`.dev.vars` 只在本地 `wrangler dev` 生效，**不会被 `wrangler deploy` 上传**；线上要单独给 Worker 配置：

| 名称 | 敏感 | 线上配置方式 | 说明 |
| --- | --- | --- | --- |
| `GITHUB_REPO` | 否 | `wrangler.jsonc` 的 `vars`（已配 `Lhy-study/fe-tracker-playground`） | 也可在 Dashboard → Worker → Settings → Variables and Secrets 里改 |
| `GITHUB_TOKEN` | 是 | `wrangler secret put GITHUB_TOKEN` 或 Dashboard 的 Secret | worker 只读 Release / sourcemap，只读 PAT 就够；public 仓库可留空（匿名 API 60 次/小时，有缓存） |

> `GITHUB_RELEASE_TOKEN` 只给本地发布脚本用（需要写权限），不需要配到线上 Worker。

首次部署：

```bash
cd apps/cloudflare-worker
pnpm exec wrangler login                                              # 首次
pnpm exec wrangler d1 execute telemetry --remote --file=./schema.sql  # 线上 D1 建表（仅首次）
pnpm exec wrangler deploy
pnpm exec wrangler secret put GITHUB_TOKEN                             # 可选；写入后会立即发布一个新版本
```

也可以回到仓库根目录执行 `pnpm --filter cloudflare-worker run deploy`。部署后用 Worker 地址验证：`GET https://<worker 地址>/api/telemetry?page=1&pageSize=1`。

## 技术栈

- **构建**：Vite 8 + pnpm workspace（catalog 统一版本）
- **前端**：React 18.2、SCSS（演练场手写黑白主题）/ Ant Design 5（仪表盘）
- **后端**：Cloudflare Worker + D1（SQLite）
- **SDK 构建**：tsup（ESM + CJS + d.ts）
- **SourceMap 还原**：@jridgewell/trace-mapping + GitHub Release API
