import type { Health } from "@repo/common/common";

// All label values come from these fixed sets. Never tag a series with an account,
// idempotency key, market input, exception message or trace identifier.
export const timings = ["order", "queue", "engine", "commit"] as const;
const bounds = [
  0.0001, 0.00025, 0.0005, 0.001, 0.0025, 0.005, 0.01, 0.015, 0.02, 0.025, 0.05,
  0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30,
];
const counts = [
  "orders",
  "fills",
  "accepted",
  "rejected",
  "failed",
  "audit_pass",
  "audit_fail",
] as const;
type Field = (typeof counts)[number];
type Stage = (typeof timings)[number];
export type Values = Record<string, number>;
export function parse(raw: Record<string, string>): Values {
  return Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Number(v)]),
  );
}

export class Counters {
  private data: Values = {};
  add(key: Field, n = 1) {
    this.data[key] = (this.data[key] ?? 0) + n;
  }
  observe(stage: Stage, ms: number) {
    if (!Number.isFinite(ms)) return;
    const us = Math.round(Math.max(ms, 0) * 1000);
    const index = bounds.findIndex((s) => us <= s * 1e6);
    const bucket = stage + "_" + (index < 0 ? bounds.length : index);
    this.data[bucket] = (this.data[bucket] ?? 0) + 1;
    const total = stage + "_us";
    this.data[total] = (this.data[total] ?? 0) + us;
  }
  drain() {
    const data = this.data;
    this.data = {};
    return data;
  }
}
export const counters = new Counters();
const buckets = (data: Values, stage: Stage) =>
  [...bounds, Infinity].map((_, i) => data[stage + "_" + i] ?? 0);
const sum = (items: number[]) => items.reduce((a, b) => a + b, 0);

export function windowStats(
  samples: { second: number; data: Values }[],
): Pick<Health, "latency" | "recent"> {
  const hist = buckets({}, "order");
  const recent = samples.map(({ second, data }) => {
    const values = buckets(data, "order");
    const attempts = sum(values);
    values.forEach((v, i) => (hist[i] = hist[i]! + v));
    return {
      second,
      orders: data.orders ?? 0,
      fills: data.fills ?? 0,
      failures: data.failed ?? 0,
      attempts,
      latencyMs: attempts ? (data.order_us ?? 0) / 1000 / attempts : null,
    };
  });
  // The desk displays bucket ceilings, including a separate overflow marker.
  function percentile(q: number) {
    let remaining = Math.ceil(sum(hist) * q);
    if (!remaining) return null;
    for (const [i, count] of hist.entries()) {
      remaining -= count;
      if (remaining <= 0)
        return bounds[i] === undefined ? -1 : bounds[i]! * 1000;
    }
    return null;
  }
  return {
    recent,
    latency: {
      p50: percentile(0.5),
      p95: percentile(0.95),
      p99: percentile(0.99),
    },
  };
}

export function prometheus(health: Health, data: Values) {
  const lines: string[] = [];
  function metric(name: string, type: string, help: string) {
    const id = "arcline_" + name;
    lines.push("# HELP " + id + " " + help, "# TYPE " + id + " " + type);
    return id;
  }
  let name = metric(
    "service_up",
    "gauge",
    "Most recent service check, one for healthy.",
  );
  for (const [service, up] of Object.entries(health.services))
    lines.push(name + '{service="' + service + '"} ' + Number(up));
  const gauges = [
    ["ready", Number(health.ready), "All exchange services ready."],
    [
      "queue_depth",
      health.queue,
      "Commands waiting or processing in the Redis stream.",
    ],
    ["feed_clients", health.clients, "Connected WebSocket clients."],
    ["journal_sequence", health.sequence, "Last committed journal sequence."],
    [
      "audit_timestamp_seconds",
      health.audit ? health.audit.at / 1000 : null,
      "Completion time of the last reconciliation check.",
    ],
    [
      "audit_duration_seconds",
      health.audit ? health.audit.durationMs / 1000 : null,
      "Last reconciliation duration.",
    ],
  ] as const;
  for (const [id, value, help] of gauges)
    if (value != null) lines.push(metric(id, "gauge", help) + " " + value);
  if (!health.services.redis) return lines.join("\n") + "\n";
  for (const [id, help] of [
    ["orders", "Newly committed order submissions including replacements."],
    ["fills", "Newly committed executions."],
  ] as const) {
    lines.push(metric(id + "_total", "counter", help) + " " + (data[id] ?? 0));
  }
  name = metric(
    "order_requests_total",
    "counter",
    "Order submissions dispatched by the API, including retries.",
  );
  for (const result of ["accepted", "rejected", "failed"])
    lines.push(name + '{result="' + result + '"} ' + (data[result] ?? 0));
  name = metric(
    "reconciliations_total",
    "counter",
    "Completed verification attempts.",
  );
  for (const result of ["pass", "fail"])
    lines.push(
      name + '{result="' + result + '"} ' + (data["audit_" + result] ?? 0),
    );
  name = metric(
    "duration_seconds",
    "histogram",
    "Order dispatch to receipt, Redis wait, engine handling and journal commit durations.",
  );
  for (const stage of timings) {
    let accumulated = 0;
    const labels = 'stage="' + stage + '"';
    for (const [i, count] of buckets(data, stage).entries()) {
      accumulated += count;
      lines.push(
        name +
          "_bucket{" +
          labels +
          ',le="' +
          (bounds[i] ?? "+Inf") +
          '"} ' +
          accumulated,
      );
    }
    lines.push(
      name + "_sum{" + labels + "} " + (data[stage + "_us"] ?? 0) / 1e6,
      name + "_count{" + labels + "} " + accumulated,
    );
  }
  return lines.join("\n") + "\n";
}
