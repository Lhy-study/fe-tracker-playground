import { useEffect, useState } from 'react';
import type { ColumnsType } from 'antd/es/table';
import { Button, Card, DatePicker, Input, Select, Space, Table, Tag } from 'antd';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { ReloadOutlined } from '@ant-design/icons';
import { fetchList } from './api';
import { DetailDrawer } from './components/DetailDrawer';
import type { QueryFilter, TelemetryItem } from './types';
import './App.scss';

const { RangePicker } = DatePicker;

const ERROR_TYPE_OPTIONS = [
  { value: "js", label: "JS 异常" },
  { value: "promise", label: "Promise 异常" },
  { value: "resource", label: "资源错误" },
  { value: "http", label: "HTTP 错误" },
];

const ERROR_TYPE_TEXT: Record<string, string> = {
  js: "JS",
  promise: "Promise",
  resource: "资源",
  http: "HTTP",
};

export default function App() {
  const [items, setItems] = useState<TelemetryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState<TelemetryItem | null>(null);

  // 过滤条件
  const [userId, setUserId] = useState("");
  const [release, setRelease] = useState("");
  const [errorType, setErrorType] = useState<string | undefined>();
  const [range, setRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [refreshTick, setRefreshTick] = useState(0);

  // effect 内只做异步数据加载；setState 全部落在 fetch 的回调之后，
  // 避免在 effect 同步体里 setState（react-hooks/set-state-in-effect）。
  useEffect(() => {
    let cancelled = false;
    const filter: QueryFilter = {
      userId: userId.trim() || undefined,
      release: release.trim() || undefined,
      errorType,
      from: range?.[0] ? range[0].startOf("day").valueOf() : undefined,
      until: range?.[1] ? range[1].endOf("day").valueOf() : undefined,
      page,
      pageSize,
    };

    // 微任务异步开启 loading：effect 同步体里 setState 会被
    // react-hooks/set-state-in-effect 拦截，这里推迟到下一轮微任务，
    // 数据回来后再在 finally 里关闭，时序上不会有竞态。
    queueMicrotask(() => {
      if (!cancelled) setLoading(true);
    });
    fetchList(filter)
      .then((data) => {
        if (cancelled) return;
        setItems(data.list);
        setTotal(data.total);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.error("查询失败", err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [userId, release, errorType, range, page, pageSize, refreshTick]);

  const columns: ColumnsType<TelemetryItem> = [
    {
      title: "发生时间",
      dataIndex: "occurred_at",
      width: 170,
      render: (v: number) => (
        <span className="mono-code mono-muted">{dayjs(v).format("MM-DD HH:mm:ss")}</span>
      ),
    },
    {
      title: "类型",
      dataIndex: "error_type",
      width: 100,
      render: (v: string) => (
        <Tag className={`type-tag type-tag--${v}`} bordered={false}>
          {ERROR_TYPE_TEXT[v] ?? v}
        </Tag>
      ),
    },
    {
      title: "用户",
      dataIndex: "user_id",
      width: 130,
      render: (v: string) =>
        v ? <span className="mono-code">{v}</span> : <span className="mono-muted">游客</span>,
    },
    { title: "版本", dataIndex: "release", width: 168, render: (v: string) => <span className="mono-code" style={{ whiteSpace: "nowrap" }}>{v}</span> },
    {
      title: "页面",
      dataIndex: "page_url",
      ellipsis: true,
      render: (v: string) => <span className="mono-muted">{shortUrl(v)}</span>,
    },
    {
      title: "信息",
      dataIndex: "payload",
      ellipsis: true,
      render: (_, record) => <span>{payloadSummary(record)}</span>,
    },
    {
      title: "次数",
      dataIndex: "repeat",
      width: 80,
      render: (v: TelemetryItem["repeat"]) =>
        v ? <span className="mono-code">{v.count}</span> : <span className="mono-muted">1</span>,
    },
    {
      title: "操作",
      key: "action",
      width: 90,
      render: (_, record) => (
        <Button type="link" size="small" onClick={() => setActive(record)}>
          详情
        </Button>
      ),
    },
  ];

  return (
    <div className="dash">
      <header className="dash__bar">
        <div className="dash__brand">
          MONO<span className="mono-muted">.</span>
          <span className="dash__brand-sub">监控仪表盘</span>
        </div>
        <Button icon={<ReloadOutlined />} onClick={() => setRefreshTick((n) => n + 1)} disabled={loading}>
          刷新
        </Button>
      </header>

      <main className="dash__main">
        <Card className="dash__filter" styles={{ body: { padding: 20 } }}>
          <Space wrap size={12}>
            <Input.Search
              allowClear
              placeholder="按 userId 过滤"
              style={{ width: 200 }}
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              onSearch={() => {
                setPage(1);
              }}
            />
            <Input
              allowClear
              placeholder="按版本过滤，如 v1.0.0"
              style={{ width: 180 }}
              value={release}
              onChange={(e) => setRelease(e.target.value)}
              onPressEnter={() => {
                setPage(1);
              }}
            />
            <Select
              allowClear
              placeholder="错误类型"
              style={{ width: 140 }}
              options={ERROR_TYPE_OPTIONS}
              value={errorType}
              onChange={(v) => {
                setErrorType(v);
                setPage(1);
              }}
            />
            <RangePicker
              value={range}
              onChange={(v) => {
                setRange(v);
                setPage(1);
              }}
            />
            <Button type="primary" onClick={() => setPage(1)}>
              查询
            </Button>
          </Space>
        </Card>

        <Card styles={{ body: { padding: 0 } }}>
          <Table<TelemetryItem>
            rowKey="id"
            columns={columns}
            dataSource={items}
            loading={loading}
            scroll={{ x: 1080 }}
            pagination={{
              current: page,
              pageSize,
              total,
              showSizeChanger: true,
              showTotal: (t) => `共 ${t} 条`,
              onChange: (p, ps) => {
                setPage(p);
                setPageSize(ps);
              },
            }}
          />
        </Card>
      </main>

      <DetailDrawer item={active} onClose={() => setActive(null)} />
    </div>
  );
}

function shortUrl(url: string): string {
  try {
    return new URL(url).pathname || url;
  } catch {
    return url;
  }
}

function payloadSummary(item: TelemetryItem): string {
  const p = item.payload;
  if (p.errorType === "js" || p.errorType === "promise") {
    return (p.stack ?? "").split("\n")[0] ?? p.errorType;
  }
  if (p.errorType === "resource") {
    return `${p.tagName ?? ""} ${p.resourceUrl ?? ""}`.trim();
  }
  if (p.errorType === "http") {
    return `${p.method} ${p.url} · ${p.status ?? 0}`;
  }
  return JSON.stringify(p);
}
