# fe-tracker-playground

前端监控 SDK 演练场：一个模拟真实业务网站（演练场）+ 一个监控仪表盘，
中间经 Cloudflare Worker 收发数据，并支持通过 GitHub Release 归档的 sourcemap 还原压缩堆栈到源码。
线上两个前端部署在 Cloudflare Pages，`/api/*` 经 Pages Function 同源转发给 Worker。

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
# 手动发布的前置：把改动 commit 并 push 到 origin（脚本会校验工作区干净、HEAD 与 origin 同步）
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

### 提交后自动 release（husky post-commit）

根目录的 `prepare` 会安装 husky。每次 commit 后 `.husky/post-commit` 调用
`apps/playground/scripts/post-commit-release.mjs`：只有本次提交改到了 `HASH_INPUTS` 范围内的文件
（playground 应用代码 / SDK 源码 / 相关配置 / lockfile）才自动执行一次
`pnpm --filter playground release --post-commit` —— 构建、打 tag、推送 tag、创建 GitHub Release
并上传 `.map`；只改 README、worker、dashboard 等会跳过。

`--post-commit` 模式会跳过默认的「HEAD 与 origin 已同步」校验（commit 刚生成、尚未 push），
其余校验不变。自动发布失败不会回滚 commit，修好后手动执行 `pnpm release:playground` 即可
（手动发布仍要求先 commit 并 push）。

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
pnpm deploy:worker     # 部署 Worker（wrangler deploy）
pnpm deploy:dashboard  # 构建 dashboard（Cloudflare Pages 用）
pnpm deploy:playground # 构建 playground（Cloudflare Pages 用，会先构建 workspace 依赖 monitor-sdk）
```

## 部署到 Cloudflare

推荐**在本地直接执行仓库根目录的脚本**来部署，不要依赖 Cloudflare 的 Git 自动构建流程（Workers Builds / Pages 的 Git 构建）：
本仓库是 pnpm workspace，`playground` 依赖不入库的 `packages/monitor-sdk/dist`，Worker 还需要远程建表和注入 secret，本地脚本更可控，也与本地验证过的流程一致。

先登录 Wrangler（首次，登录态保存在本机）：

```bash
pnpm --filter cloudflare-worker exec wrangler login
```

### 1. 部署 Worker

`.dev.vars` 只在本地 `wrangler dev` 生效，**不会被 `wrangler deploy` 上传**；线上要单独给 Worker 配置：

| 名称 | 敏感 | 线上配置方式 | 说明 |
| --- | --- | --- | --- |
| `GITHUB_REPO` | 否 | `wrangler.jsonc` 的 `vars`（已配 `Lhy-study/fe-tracker-playground`） | 也可在 Dashboard → Worker → Settings → Variables and Secrets 里改 |
| `GITHUB_TOKEN` | 是 | `pnpm --filter cloudflare-worker run put:secret`（交互式输入），或 Dashboard 的 Secret | worker 只读 Release / sourcemap，只读 PAT 就够；public 仓库可留空（匿名 API 60 次/小时，有缓存） |

> `GITHUB_RELEASE_TOKEN` 只给本地发布脚本用（需要写权限），不需要配到线上 Worker。

```bash
# 首次：线上 D1 建表（本地数据不会上传）
pnpm --filter cloudflare-worker exec wrangler d1 execute telemetry --remote --file=./schema.sql

# 可选：给线上 Worker 注入只读 GitHub token（对应 worker 的 put:secret 脚本）
pnpm --filter cloudflare-worker run put:secret

# 部署 Worker（= cd apps/cloudflare-worker && wrangler deploy）
pnpm deploy:worker
```

部署后用 Worker 地址验证：`GET https://<worker 地址>/api/telemetry?page=1&pageSize=1`。

### 2. 部署前端（Cloudflare Pages）

仪表盘和演练场各建一个 Pages 项目。项目名可自定（全账号唯一），下面以 `fe-tracker-dashboard` / `fe-tracker-playground` 为例。
两个根脚本就是给 Pages 的 **Build command** 准备的：

| Pages 项目 | Build command | Build output directory |
| --- | --- | --- |
| 仪表盘 | `pnpm deploy:dashboard` | `apps/dashboard/dist` |
| 演练场 | `pnpm deploy:playground` | `apps/playground/dist` |

> `pnpm deploy:playground` 是 `pnpm --filter playground... build`，会先构建其 workspace 依赖 `monitor-sdk`（`dist` 不入库）。

#### 推荐：本地构建 + 直接上传（Direct Upload）

不经过 Cloudflare 的构建队列，直接把你本地构建好的 `dist` 上传：

```bash
# 首次：创建 Pages 项目（项目名换成你自己的）
pnpm --filter cloudflare-worker exec wrangler pages project create fe-tracker-dashboard --production-branch=master
pnpm --filter cloudflare-worker exec wrangler pages project create fe-tracker-playground --production-branch=master

# 仪表盘：构建并上传
pnpm deploy:dashboard
pnpm --filter cloudflare-worker exec wrangler --cwd ../.. pages deploy apps/dashboard/dist --project-name=fe-tracker-dashboard

# 演练场：构建并上传（deploy:playground 会先构建 monitor-sdk）
pnpm deploy:playground
pnpm --filter cloudflare-worker exec wrangler --cwd ../.. pages deploy apps/playground/dist --project-name=fe-tracker-playground
```

> `wrangler pages deploy` 只从**当前工作目录**下的 `functions/` 读取 Pages Functions。`--cwd ../..` 让 wrangler 回到仓库根，才能把根目录的 `functions/api/[[path]].ts` 一并上传；漏掉它部署照样成功，但 `/api/*` 不会被代理。
> Direct Upload 创建的项目之后不能切换成 Git 集成，建项目前先想好走哪种方式。

#### 备选：Pages 的 Git 集成（用 Cloudflare 自动构建）

如果希望 push 后自动发布，就在 Cloudflare 里连接 Git 仓库，给两个 Pages 项目分别填：

- **Root directory** 留空（仓库根目录）；不要填 `apps/dashboard` / `apps/playground`，否则根目录的 `pnpm deploy:*` 脚本找不到
- **Build command** / **Build output directory** 按上表填
- **Build system version** 选 V3（monorepo 支持需要）
- **环境变量** 加 `PNPM_VERSION=11.13.0`（Pages 构建镜像默认是 pnpm 10.11.1，本仓库用 pnpm 11）
- 可选：设置 build watch paths，让 dashboard 只在 `apps/dashboard/**` 变化时构建，playground 加 `packages/monitor-sdk/**`

### 3. `/api` 同源代理：前端怎么找到 Worker

前端请求的都是相对路径 `/api/...`：本地由 Vite 的 `server.proxy` 代理到 `localhost:8787`；线上由仓库根目录的 Pages Function `functions/api/[[path]].ts` 接手，把 `pathname + search` 原样转发到 `env.API_WORKER`（`/api` 前缀保留，因为 Worker 的路由本身就带 `/api`）。

在每个 Pages 项目的 **Settings → Variables and Secrets** 里，给 **Production 和 Preview 两个环境**都加一个普通变量：

| 变量 | 值 | 说明 |
| --- | --- | --- |
| `API_WORKER` | `https://cloudflare-worker.<subdomain>.workers.dev` | Pages Function 的转发目标；写到 Worker 源站即可，**不要带 `/api` 后缀**，也不要加 `VITE_` 前缀 |

这样前端与 API 同源，不需要 `VITE_API_BASE_URL`，也不用为预览地址配 CORS 或绑定同域路由；以后给 Pages 绑自定义域名时前端代码无需改动。改完变量后重新部署一次 Pages 才会生效。

本地用 `wrangler pages dev` 单独验证 Function 时同样要从仓库根运行并传入绑定：

```bash
pnpm --filter cloudflare-worker exec wrangler --cwd ../.. pages dev apps/dashboard/dist --binding API_WORKER=http://localhost:8787
```

日常 `pnpm dev:dashboard` / `pnpm dev:playground` 仍然走 Vite 代理，不受影响。

### 4. 上线后验证

1. `GET <worker 地址>/api/telemetry?page=1&pageSize=1` 返回 200；
2. `GET <pages 地址>/api/telemetry?page=1&pageSize=1` 返回 200，说明 Pages Function 已上传且 `API_WORKER` 生效；否则先检查部署命令是否带了 `--cwd ../..`、变量是否配在对应环境；
3. 打开 playground 触发错误，仪表盘能按 release / userId 查到这条数据；
4. 先 `pnpm release:playground` 发一个包含 `.map` 的 GitHub Release，生产构建采集的 `js` / `promise` 堆栈才能还原源码（dev 堆栈只显示 `DEV_STACK` 提示）。

## 技术栈

- **构建**：Vite 8 + pnpm workspace（catalog 统一版本）
- **前端**：React 18.2、SCSS（演练场手写黑白主题）/ Ant Design 5（仪表盘）
- **后端**：Cloudflare Worker + D1（SQLite）
- **前端托管**：Cloudflare Pages + Pages Functions（`/api/*` 同源代理）
- **SDK 构建**：tsup（ESM + CJS + d.ts）
- **SourceMap 还原**：@jridgewell/trace-mapping + GitHub Release API
