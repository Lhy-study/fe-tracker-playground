import { useEffect, useState } from 'react';
import { Collapse, Descriptions, Drawer, Empty, Spin, Tag, Typography } from 'antd';
import { fetchSourcemap } from '../api';
import type { Breadcrumb, SourcemapResult, TelemetryItem } from '../types';
import './DetailDrawer.scss';

const { Text } = Typography;

/** 从 payload 里提取可还原源码所需的三要素（仅 js/promise 有 stack） */
function extractSourceRef(item: TelemetryItem) {
  const p = item.payload;
  if (p.errorType !== "js" && p.errorType !== "promise") return null;

  // 优先取 payload.filename；否则从 stack 首帧里解析文件 / 行 / 列
  const filename = p.filename;
  const line = Number(p.line ?? 0);
  const column = Number(p.column ?? 0);

  if (!filename || !line) return null;
  return { filename, line, column };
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

/** 源码还原面板：独立子组件，用 key 重挂载来重置加载态 */
function SourcePanel({ item }: { item: TelemetryItem }) {
  const ref = extractSourceRef(item);
  const [sourcemap, setSourcemap] = useState<SourcemapResult | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!ref) return;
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
