import { createClient } from "redis";
import { ORDER_ENGINE_STREAM_CONFIGS, type Health } from "@repo/common/common";
import { counters, parse, windowStats, type Values } from "./metrics";

const prefix = "arcline:monitor:v1:";
const telemetry = createClient({
  url: process.env.REDIS_URL,
  disableOfflineQueue: true,
  commandsQueueMaxLength: 512,
});
telemetry.on("error", () => {}); // Service probes show disconnection. Never log the connection string.
let started = false;
let lastRead = 0;
export function engineProgress() {
  lastRead = Date.now();
}

// Monitoring has an independent connection. Drop an unavailable interval instead
// of blocking settlement, retaining unbounded samples or retrying an ambiguous write.
export function monitor(
  service: "engine" | "api" | "feed" | "audit",
  feed?: () => number | null,
) {
  if (started) return;
  started = true;
  void telemetry
    .connect()
    .catch(() => console.error("Monitoring connection unavailable"));
  let flushing = false;
  async function flush() {
    if (flushing) return;
    const fields = Object.entries(counters.drain());
    if (!telemetry.isReady) return;
    flushing = true;
    try {
      const now = Date.now();
      const current = prefix + "second:" + Math.floor(now / 1000);
      const batch = telemetry.multi();
      if (service === "engine" && now - lastRead < 5000)
        batch.set(prefix + "engine", "1", { EX: 6 });
      if (feed) {
        const n = feed();
        if (n !== null) batch.set(prefix + "clients", String(n), { EX: 6 });
      }
      for (const [key, val] of fields) {
        batch.hIncrBy(prefix + "total", key, val);
        if (key.startsWith("order") || key === "fills" || key === "failed")
          batch.hIncrBy(current, key, val);
      }
      if (fields.length) batch.expire(current, 70);
      if (fields.length || feed || service === "engine") await batch.exec();
    } catch {
      /* Redis can restart independently of the worker. */
    } finally {
      flushing = false;
    }
  }
  setInterval(() => void flush(), 1000).unref();
}
export async function publishAudit(
  value: NonNullable<Health["audit"]>,
  interval: number,
) {
  counters.add(value.ok ? "audit_pass" : "audit_fail");
  if (!telemetry.isReady) return;
  await telemetry
    .set(prefix + "audit", JSON.stringify(value), {
      PX: Math.max(5000, interval * 3),
    })
    .catch(() => {});
}
export async function readMonitor(now: number) {
  if (!telemetry.isReady) throw Error("Metrics unavailable");
  const second = Math.floor(now / 1000);
  const [keys, depth, total, rows] = await Promise.all([
    telemetry.mGet(["engine", "clients", "audit"].map((k) => prefix + k)),
    telemetry.xLen(ORDER_ENGINE_STREAM_CONFIGS.stream),
    telemetry.hGetAll(prefix + "total"),
    Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        telemetry.hGetAll(prefix + "second:" + (second - 60 + i)),
      ),
    ),
  ]);
  const [engine, clients, report] = keys;
  const audit: Health["audit"] = report ? JSON.parse(report) : null;
  const data: Values = parse(total);
  const samples = rows.map((row, i) => ({
    second: second - 60 + i,
    data: parse(row),
  }));
  return {
    engine: engine === "1",
    clients: clients == null ? null : Number(clients),
    audit,
    queue: Number(depth),
    data,
    ...windowStats(samples),
  };
}
