import { useEffect, useMemo, useState } from 'react';
import { Collapse, Descriptions, Drawer, Empty, Spin, Tag, Typography } from 'antd';
import { fetchSourcemap } from '../api';
import type { Breadcrumb, SourcemapResult, TelemetryItem } from '../types';
import './DetailDrawer.scss';

const { Text } = Typography;

interface SourceRef {
  filename: string;
  line: number;
  column: number;
  /** 本地 dev server 的堆栈：文件路径本身就是源码，不需要 sourcemap */
  dev: boolean;
}

/** 解析 V8/Chrome 堆栈帧：`at fn (url:line:col)` 或 `at url:line:col` */
function parseStackFrames(stack: string): { url: string; line: number; column: number }[] {
  const frames: { url: string; line: number; column: number }[] = [];
  for (const raw of stack.split("\n")) {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("at ")) continue;
    const rest = trimmed.slice(3).trim();
    const open = rest.lastIndexOf(" (");
    const location = open >= 0 && rest.endsWith(")") ? rest.slice(open + 2, -1) : rest;
    const match = /^(.+):(\d+):(\d+)$/.exec(location);
    if (!match) continue;
    frames.push({ url: match[1]!, line: Number(match[2]), column: Number(match[3]) });
  }
  return frames;
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** dev server 的堆栈帧：/src/... 或 /node_modules/...；生产构建是 /assets/index-*.js */
function isDevSource(url: string): boolean {
  try {
    const pathname = new URL(url).pathname;
    return pathname.startsWith("/src/") || pathname.includes("/node_modules/");
  } catch {
    return false;
  }
}

/**
 * 提取可还原源码的位置（仅 js / promise 有堆栈）。
 *
 * 优先从 stack 取第一个「同源且不在 node_modules」的业务帧：
 * - 生产构建下是 /assets/index-xxx.js 的压缩位置，sourcemap 能还原；
 * - dev 下是 /src/pages/LabPage.tsx 这类源码路径，标记 dev 后不再请求 worker；
 * - Promise 的 payload.filename / line 不可靠（SDK 解析问题），统一以 stack 为准。
 */
function extractSourceRef(item: TelemetryItem): SourceRef | null {
  const p = item.payload;
  if (p.errorType !== "js" && p.errorType !== "promise") return null;

  const pageOrigin = originOf(item.page_url);
  const frame = parseStackFrames(p.stack ?? "").find(
    (f) =>
      f.line > 0 &&
      (pageOrigin === null || originOf(f.url) === pageOrigin) &&
      !f.url.includes("/node_modules/"),
  );
  if (frame) {
    return { filename: frame.url, line: frame.line, column: frame.column, dev: isDevSource(frame.url) };
  }

  // 兜底：没有可用堆栈时用 payload 自带的 filename / line / column
  const fallbackLine = Number(p.line ?? 0);
  const fallbackColumn = Number(p.column ?? 0);
  if (p.filename && fallbackLine > 0) {
    return { filename: p.filename, line: fallbackLine, column: fallbackColumn, dev: isDevSource(p.filename) };
  }
  return null;
}

export function DetailDrawer({ item, onClose }: { item: TelemetryItem | null; onClose: () => void }) {
  const ref = item ? extractSourceRef(item) : null;

  return (
    <Drawer
      open={!!item}
      onClose={onClose}
      width={720}
      title={item ? `错误详情 #${item.id}` : ""}
      destroyOnClose
    >
      {item ? (
        <div className="detail">
          <Descriptions
            column={2}
            size="small"
            className="detail__desc"
            items={[
              { key: "app", label: "应用", children: <span className="mono-code">{item.app_id}</span> },
              {
                key: "type",
                label: "类型",
                children: <Tag>{item.error_type}</Tag>,
              },
              {
                key: "user",
                label: "用户",
                children: item.user_id ? <span className="mono-code">{item.user_id}</span> : <span className="mono-muted">游客</span>,
              },
              { key: "release", label: "版本", children: <span className="mono-code">{item.release}</span> },
              {
                key: "time",
                label: "发生时间",
                children: <span className="mono-code">{new Date(item.occurred_at).toLocaleString()}</span>,
              },
              { key: "page", label: "页面", children: <Text copyable={{ text: item.page_url }}>{item.page_url}</Text>, span: 2 },
            ]}
          />

          <Collapse
            className="detail__collapse"
            defaultActiveKey={ref ? ["source"] : ["payload"]}
            items={[
              ...(ref
                ? [
                    {
                      key: "source",
                      label: "源码还原",
                      children: <SourcePanel key={item.id} item={item} />,
                    },
                  ]
                : []),
              {
                key: "stack",
                label: "堆栈信息",
                children: <StackViewer item={item} />,
              },
              {
                key: "payload",
                label: "原始载荷",
                children: (
                  <pre className="detail__json mono-code">{JSON.stringify(item.payload, null, 2)}</pre>
                ),
              },
              {
                key: "breadcrumbs",
                label: `面包屑（${item.breadcrumbs?.length ?? 0}）`,
                children: <BreadcrumbList list={item.breadcrumbs} />,
              },
              ...(item.repeat
                ? [
                    {
                      key: "repeat",
                      label: "重复合并信息",
                      children: (
                        <pre className="detail__json mono-code">
                          {JSON.stringify(item.repeat, null, 2)}
                        </pre>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </div>
      ) : null}
    </Drawer>
  );
}

const DEV_SOURCE_MESSAGE =
  "这条堆栈采集自 Vite dev server：文件路径本身就是 TS/TSX 源码（如 /src/pages/LabPage.tsx），" +
  "不需要 sourcemap 还原。用 pnpm --filter playground preview 打开 4173 端口的构建产物触发错误，" +
  "才会走生产 sourcemap 还原。";

/** 源码还原面板：独立子组件，用 key 重挂载来重置加载态 */
function SourcePanel({ item }: { item: TelemetryItem }) {
  // ref 必须是稳定引用：之前每次 render 都新建对象，effect 依赖 [item, ref] 每轮都变，
  // 于是 setSourcemap → 重渲染 → 再次 fetch，几秒内能打出上百次 sourcemap 请求。
  const ref = useMemo(() => extractSourceRef(item), [item]);
  const [sourcemap, setSourcemap] = useState<SourcemapResult | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!ref || ref.dev) return;
    let cancelled = false;
    fetchSourcemap({
      release: item.release,
      file: ref.filename,
      line: ref.line,
      column: ref.column,
    })
      .then((res) => {
        if (!cancelled) setSourcemap(res);
      })
      .catch(() => {
        if (!cancelled) {
          setSourcemap({ ok: false, reason: "network", message: "源码还原请求失败" });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [item, ref]);

  if (ref?.dev) {
    return (
      <SourceViewer
        loading={false}
        result={{ ok: false, reason: "dev_stack", message: DEV_SOURCE_MESSAGE }}
      />
    );
  }

  return <SourceViewer loading={loading} result={sourcemap} />;
}

/** 源码还原视图 */
function SourceViewer({ loading, result }: { loading: boolean; result: SourcemapResult | null }) {
  if (loading) {
    return (
      <div className="source__state">
        <Spin />
        <span>正在从 GitHub Release 拉取 sourcemap…</span>
      </div>
    );
  }

  if (!result) return <Empty description="暂无还原结果" />;

  if (!result.ok) {
    return (
      <div className="source__state">
        <p className="source__reason">{(result.reason ?? "").toUpperCase()}</p>
        <p className="mono-muted">{result.message}</p>
      </div>
    );
  }

  return (
    <div className="source">
      <div className="source__head">
        <span className="mono-code">{result.source}</span>
        <span className="mono-muted">
          :{result.line}:{result.column}
          {result.name ? ` · ${result.name}` : ""}
        </span>
      </div>
      <pre className="source__code mono-code">
        {result.snippet?.map((line) => (
          <span key={line.line} className={`source__line${line.active ? " is-active" : ""}`}>
            <span className="source__lineno">{line.line}</span>
            <span className="source__text">{line.text || " "}</span>
          </span>
        ))}
      </pre>
    </div>
  );
}

/** 堆栈信息视图：switch 显式窄化联合类型 */ 
function StackViewer({ item }: { item: TelemetryItem }) {
  const p = item.payload;

  switch (p.errorType) {
    case "js":
    case "promise":
      return (
        <pre className="detail__stack mono-code">
          {p.stack || "（无堆栈信息）"}
        </pre>
      );
    case "resource":
      return (
        <pre className="detail__stack mono-code">
          {[`tagName: ${p.tagName ?? "-"}`, `resourceType: ${p.resourceType ?? "-"}`, `resourceUrl: ${p.resourceUrl ?? "-"}`].join("\n")}
        </pre>
      );
    case "http":
      return (
        <pre className="detail__stack mono-code">
          {[`method: ${p.method}`, `url: ${p.url}`, `status: ${p.status ?? 0}`, `elapsedTime: ${p.elapsedTime ?? "-"}ms`, `reqType: ${p.reqType ?? "-"}`, `httpErrorType: ${p.httpErrorType ?? "-"}`].join("\n")}
        </pre>
      );
    default:
      return (
        <pre className="detail__stack mono-code">
          {JSON.stringify(p, null, 2)}
        </pre>
      );
  }
}

/** 面包屑列表 */
function BreadcrumbList({ list }: { list: Breadcrumb[] }) {
  if (!list || list.length === 0) return <Empty description="无面包屑" />;
  return (
    <ol className="crumbs">
      {list.map((crumb, index) => (
        <li key={index} className="crumbs__item">
          <span className="crumbs__type">{crumb.type}</span>
          <span className="mono-muted">{new Date(crumb.timeStamp).toLocaleTimeString()}</span>
          <span className="crumbs__msg">{crumb.message}</span>
        </li>
      ))}
    </ol>
  );
}
