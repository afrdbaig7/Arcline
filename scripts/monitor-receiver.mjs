import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

// Local verification only. Exercise the real OTLP HTTP exporter and alert sender.
export async function receiver() {
  const spans = [],
    alerts = [];
  const server = createServer(async (req, res) => {
    let data = "";
    for await (const chunk of req) data += chunk;
    try {
      const body = JSON.parse(data);
      if (req.url === "/alert") alerts.push(body.status);
      else if (req.url === "/v1/traces") {
        for (const r of body.resourceSpans)
          for (const scope of r.scopeSpans) spans.push(...scope.spans);
      } else throw Error("Unknown route");
      res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
    } catch {
      res.writeHead(400).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const until = async (fn) => {
    for (let i = 0; i < 60; i++) {
      if (await fn()) return;
      await wait(180);
    }
    throw Error(
      "Monitoring timeout. Alerts " +
        JSON.stringify(alerts) +
        " and spans " +
        JSON.stringify([...new Set(spans.map((s) => s.name))]),
    );
  };
  return {
    env: {
      ARCLINE_ALERT_WEBHOOK: origin + "/alert",
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: origin + "/v1/traces",
      OTEL_SDK_DISABLED: "false",
      ARCLINE_AUDIT_MS: "1000",
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
    alerts,
    async verify(base, traceId) {
      assert.match(traceId, /^[0-9a-f]{32}$/);
      const find = (name) =>
        spans.find((s) => s.traceId === traceId && s.name === name);
      await until(() => find("postgres.commit") && find("http.cancel_order"));
      const root = find("http.cancel_order");
      const producer = find("redis.request");
      const consumer = find("engine.command");
      assert.equal(producer.parentSpanId, root.spanId);
      assert.equal(consumer.parentSpanId, producer.spanId);
      for (const child of ["postgres.commit", "engine.apply"])
        assert.equal(find(child).parentSpanId, consumer.spanId);
      assert.doesNotMatch(
        JSON.stringify(spans),
        /Bearer |@example|userId|password|clientOrderId/i,
      );
      await until(async () => (await fetch(base + "/health/ready")).ok);
      const current = await (await fetch(base + "/status")).json();
      assert.equal(current.ready, true);
      assert.ok(current.audit.ok);
      assert.equal(current.recent.length, 60);
      let metrics;
      await until(async () => {
        metrics = await (await fetch(base + "/metrics")).text();
        return (
          metrics.includes("arcline_orders_total 5\n") &&
          metrics.includes('arcline_duration_seconds_count{stage="order"} 5\n')
        );
      });
      assert.match(metrics, /^arcline_fills_total 3$/m);
      assert.match(
        metrics,
        /arcline_duration_seconds_count\{stage="order"\} 5\n/,
      );
      console.log(
        "Monitoring: service probes, Prometheus counters and linked OTLP spans passed.",
      );
    },
    async verifyRetries(base) {
      let text;
      await until(async () => {
        text = await (await fetch(base + "/metrics")).text();
        return (
          text.includes(
            'arcline_order_requests_total{result="accepted"} 19\n',
          ) && text.includes("arcline_orders_total 8\n")
        );
      });
      assert.match(text, /^arcline_fills_total 5$/m);
      console.log(
        "Monitoring: 12 concurrent retries produced one new committed order.",
      );
    },
    async ready(base) {
      await until(async () => (await fetch(base + "/health/ready")).ok);
    },
    async checkAudit(base, ok) {
      await until(async () => {
        const status = await (await fetch(base + "/status")).json();
        return (
          status.audit?.ok === ok &&
          status.ready === ok &&
          alerts.at(-1) === (ok ? "resolved" : "firing")
        );
      });
      assert.equal(
        (await fetch(base + "/health/ready")).status,
        ok ? 200 : 503,
      );
      assert.equal((await fetch(base + "/health/live")).status, 200);
    },
  };
}
