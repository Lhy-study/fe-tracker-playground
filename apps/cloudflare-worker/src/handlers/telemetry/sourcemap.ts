import { TraceMap, originalPositionFor, sourceContentFor } from '@jridgewell/trace-mapping';
import type { Env, RouteHandler } from '../../types';

/**
 * 还原压缩堆栈到源码位置。
 * 数据流：release(构建版本) -> GitHub Release API 找到发布资产 -> 下载对应 .map -> 解析映射。
 */
export const resolveSourcemap: RouteHandler = async ({ env, url }) => {
  const release = url.searchParams.get('release')?.trim();
  const file = url.searchParams.get('file')?.trim();
  const line = Number(url.searchParams.get('line'));
  const column = Number(url.searchParams.get('column') ?? 0);

  if (!release || !file || !Number.isFinite(line)) {
    return Response.json(
      { ok: false, reason: 'missing_params', message: 'release / file / line 必填' },
      { status: 400 },
    );
  }

  const repo = env.GITHUB_REPO;
  if (!repo || !repo.includes('/')) {
    return Response.json(
      {
        ok: false,
        reason: 'not_configured',
        message: '未配置 GITHUB_REPO（格式 owner/repo），无法还原源码，请见 README',
      },
      { status: 503 },
    );
  }

  try {
    const result = await restore(env, repo, release, file, line, column);
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ ok: false, reason: 'github_error', message }, { status: 502 });
  }
};

/** 编译后文件名 -> 常见 .map 命名候选。 */
function mapCandidates(file: string): string[] {
  const base = (() => {
    try {
      const u = new URL(file);
      return u.pathname.split('/').pop() ?? file;
    } catch {
      return file.split('/').pop() ?? file;
    }
  })();

  return [`${base}.map`, base.endsWith('.map') ? base : `${base.replace(/\.js$/, '')}.map`];
}

interface GithubReleaseAsset {
  name: string;
  browser_download_url: string;
}

interface GithubRelease {
  tag_name: string;
  assets: GithubReleaseAsset[];
}

/**
 * 带缓存的 fetch：GitHub 匿名 API 只有 60 次/小时，靠 Cache API 把
 * release 列表与 .map 内容缓存住，避免反复调用触发限流。
 */
async function cachedFetch(
  cache: Cache,
  requestUrl: string,
  headers: Record<string, string>,
  ttl: number,
): Promise<Response> {
  const cacheKey = new URL(requestUrl);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const resp = await fetch(requestUrl, { headers });
  if (resp.ok) {
    // fetch 返回的 Response headers 在 Workers 里是 immutable 的，clone 之后也不能 set，
    // 必须用新的 Headers 重建一个 Response 再写入缓存（否则 cache.put 前就会抛错 → 502）。
    const cacheHeaders = new Headers(resp.headers);
    cacheHeaders.set('Cache-Control', `public, max-age=${ttl}`);
    const snapshot = new Response(resp.clone().body, {
      status: resp.status,
      statusText: resp.statusText,
      headers: cacheHeaders,
    });
    try {
      await cache.put(cacheKey, snapshot);
    } catch {
      // 缓存只是加速与限流保护，写缓存失败不应让还原本身失败。
    }
  }
  return resp;
}

async function restore(
  env: Env,
  repo: string,
  release: string,
  file: string,
  line: number,
  column: number,
) {
  const token = env.GITHUB_TOKEN;
  const apiHeaders: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'fe-tracker-monitor',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) apiHeaders.Authorization = `Bearer ${token}`;

  // 1) 按 tag 定位 release（缓存 5 分钟，缓解匿名限流）
  const cache = await caches.open('github-sourcemap');
  const releaseUrl = `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(release)}`;
  const releaseResp = await cachedFetch(cache, releaseUrl, apiHeaders, 300);
  if (releaseResp.status === 404) {
    return {
      ok: false,
      reason: 'release_not_found',
      message: `未找到 tag 为「${release}」的 GitHub Release`,
    };
  }
  if (!releaseResp.ok) {
    throw new Error(`GitHub Release API ${releaseResp.status}`);
  }
  const releaseData = (await releaseResp.json()) as GithubRelease;

  // 2) 匹配 .map 资产
  const candidates = mapCandidates(file);
  const asset = releaseData.assets.find((a) => candidates.includes(a.name));
  if (!asset) {
    return {
      ok: false,
      reason: 'asset_not_found',
      message: `Release「${release}」中找不到 ${candidates.join(' 或 ')} 的映射资产`,
    };
  }

  // 3) 下载 .map（缓存 1 小时：同一 release 的映射不变）
  const downloadHeaders: Record<string, string> = { Accept: 'application/octet-stream' };
  if (token) downloadHeaders.Authorization = `Bearer ${token}`;
  const mapResp = await cachedFetch(cache, asset.browser_download_url, downloadHeaders, 3600);
  if (!mapResp.ok) {
    throw new Error(`下载 sourcemap ${asset.name} 失败: ${mapResp.status}`);
  }
  const rawMap = await mapResp.text();

  // 4) 解析映射：bundle 型 map 的 sources 含多个模块，逐个尝试，取第一个命中
  const trace = new TraceMap(JSON.parse(rawMap));
  const hit = originalPositionFor(trace, {
    line,
    column: stackColumnToSourcemapColumn(column),
  });

  if (!hit.source) {
    return {
      ok: false,
      reason: 'no_mapping',
      message: `压缩位置 ${file}:${line}:${column} 没有对应的源码映射`,
    };
  }

  // 5) 取原始文件内容，截取命中行附近片段
  const source = hit.source;
  const content = (sourceContentFor(trace, source) as string | null) ?? '';
  const lines = content.split('\n');
  const originLine = hit.line ?? 1;
  const radius = 12;
  const start = Math.max(1, originLine - radius);
  const end = Math.min(lines.length, originLine + radius);
  const snippet = lines.slice(start - 1, end).map((text, i) => ({
    line: start + i,
    text,
    active: start + i === originLine,
  }));

  return {
    ok: true,
    source,
    line: originLine,
    // 库返回的源码列也是 0-based；对外统一成和堆栈/编辑器一致的 1-based
    column: hit.column === null ? 0 : hit.column + 1,
    name: hit.name ?? '',
    snippet,
  };
}

/**
 * V8 堆栈里的 column 是 1-based（首列是 1），SourceMap 的 generated column
 * 是 0-based（首列是 0）。两者只在服务端入口转换这一次，line 两边都是 1-based，不能减。
 */
export function stackColumnToSourcemapColumn(column: number): number {
  return column > 0 ? column - 1 : 0;
}
