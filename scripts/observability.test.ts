import { expect, test } from "bun:test";
import type { Health } from "../packages/common/health";
import { Counters, prometheus, windowStats } from "../packages/redis/metrics";
import { AuditAlerts } from "../apps/db-worker/alerts";

function sample(redis = true): Health {
  return {
    at: 2000,
    ready: redis,
    services: {
      api: true,
      redis,
      database: true,
      engine: redis,
      feed: redis,
      reconciliation: redis,
    },
    sequence: "500",
    queue: redis ? 0 : null,
    clients: redis ? 3 : null,
    audit: redis
      ? { ok: true, at: 1000, durationMs: 50, sequence: "480" }
      : null,
    ...windowStats([]),
  };
}

test("latency bounds use all observations, including idle intervals and slow tails", () => {
  const counts = new Counters();
  for (let i = 0; i < 18; i++) counts.observe("order", 5);
  counts.observe("order", 24.8);
  counts.observe("engine", 1);
  counts.add("orders", 4);
  const first = counts.drain();
  const empty = counts.drain();
  counts.observe("order", 31000);
  const window = windowStats([
    { second: 1, data: first },
    { second: 2, data: empty },
    { second: 3, data: counts.drain() },
  ]);
  expect(window.recent[0]).toMatchObject({ orders: 4, attempts: 19 });
  expect(window.recent[1]?.latencyMs).toBeNull();
  expect(window.latency).toEqual({ p50: 5, p95: 25, p99: -1 });
  expect(sample().latency).toEqual({ p50: null, p95: null, p99: null });
});

test("Prometheus exports cumulative buckets, converts milliseconds to seconds and omits unavailable measurements", () => {
  const counts = new Counters();
  for (const ms of [2, 6, 10, 90000]) counts.observe("order", ms);
  counts.observe("order", NaN);
  const data = counts.drain();
  const report = prometheus(sample(), data);
  expect(report).toContain(
    'arcline_duration_seconds_bucket{stage="order",le="0.01"} 3\n',
  );
  expect(report).toContain(
    'arcline_duration_seconds_bucket{stage="order",le="+Inf"} 4\n',
  );
  expect(report).toContain(
    'arcline_duration_seconds_sum{stage="order"} 90.018\n',
  );
  expect(report).toContain("arcline_audit_duration_seconds 0.05\n");
  expect(report).toContain("arcline_queue_depth 0\n");
  expect(report).not.toMatch(/NaN|undefined/);
  const down = prometheus(sample(false), data);
  expect(down).toContain('arcline_service_up{service="redis"} 0\n');
  expect(down).toContain("arcline_ready 0\n");
  expect(down).not.toMatch(
    /arcline_queue_depth|arcline_duration_seconds|arcline_orders_total/,
  );
});

test("a webhook outage preserves the failure before recovery and repeated checks are quiet", async () => {
  const sent: unknown[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      sent.push(await req.json());
      return new Response(null, { status: sent.length === 1 ? 503 : 204 });
    },
  });
  try {
    const alerts = new AuditAlerts(server.url.href);
    for (const ok of [true, false, true, true, false, false, true])
      await alerts.update(ok);
    expect(sent).toEqual(
      ["firing", "firing", "resolved", "firing", "resolved"].map((status) => ({
        alert: "ArclineReconciliationFailed",
        status,
      })),
    );
  } finally {
    await server.stop(true);
  }
});

test("the Grafana boards point to the provisioned metrics source and known series", async () => {
  const cfg = await Bun.file(
    "ops/monitoring/grafana/datasources/arcline.yml",
  ).text();
  const metrics = prometheus(sample(), {});
  for (const name of ["exchange", "integrity"]) {
    const board = await Bun.file(
      "ops/monitoring/dashboards/" + name + ".json",
    ).json();
    expect(board.panels.length).toBeGreaterThan(0);
    const ids = new Set();
    for (const panel of board.panels) {
      expect(ids.has(panel.id)).toBe(false);
      ids.add(panel.id);
      expect(cfg).toContain("uid: " + panel.datasource.uid);
      for (const target of panel.targets) {
        expect(target.datasource.uid).toBe(panel.datasource.uid);
        for (const series of target.expr.match(/arcline_[a-z_]+/g) ?? [])
          expect(metrics).toContain(series);
      }
    }
  }
});
