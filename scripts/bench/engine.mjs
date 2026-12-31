import assert from "node:assert/strict";
import { SpotEngine } from "../../apps/engine/spot.ts";
import { rounds, quick, summary, group, report } from "./metrics.mjs";

const at = new Date("2026-01-01T00:00:00Z");
const cash = 10_000_000;
function fixture(count, levels, stops) {
  const orders = [],
    balances = {};
  for (let i = 0; i < count + stops; i++) {
    const userId = "maker" + (i % 32);
    const wallet = (balances[userId] ??= {
      INR: { total: cash, locked: 0 },
      AXIS: { total: 1000, locked: 0 },
      TATA: { total: 1000, locked: 0 },
    });
    const stop = i >= count;
    if (!stop) wallet.AXIS.locked++;
    orders.push({
      id: "seed" + i,
      userId,
      market: "AXIS",
      qty: 1,
      filledQty: 0,
      createdAt: at,
      updatedAt: at,
      status: "OPEN",
      ...(stop
        ? {
            type: "MARKET",
            side: "BUY",
            price: 0,
            triggerPrice: 500 + (i % 64),
          }
        : {
            type: "LIMIT",
            side: "SELL",
            price: (10000 + ((i * 73) % levels)) / 100,
          }),
    });
  }
  let id = 0;
  return new SpotEngine({
    snapshot: { orders, balances, fills: [] },
    initialCash: cash,
    now: () => at,
    id: () => "fill" + ++id,
  });
}
const input = { market: "SPOT", symbol: "INR/AXIS", way: "MANUAL", qty: 1 };
function trial({ name, count = 4096, levels = 128, stops = 0, kind }, n) {
  const engine = fixture(count, levels, stops);
  const buys = [],
    sells = [];
  for (let i = 0; i < n; i++) {
    buys.push({
      ...input,
      orderId: "b" + i,
      userId: "buyer",
      side: "BUY",
      type: "MARKET",
      qty: kind === "sweep" ? 16 : 1,
      price: 0,
    });
    sells.push({
      ...input,
      orderId: "s" + i,
      userId: "other" + (i % 16),
      side: "SELL",
      type: "LIMIT",
      price: (10000 + ((i * 53) % levels)) / 100,
    });
  }
  let sum = 0,
    operation;
  switch (kind) {
    case "match":
      operation = (i) => {
        const result = engine.submit(buys[i]);
        sum += Math.round(result.total * 100);
        engine.submit(sells[i]);
      };
      break;
    case "sweep":
      operation = (i) => {
        sum += engine.submit(buys[i]).fills.length;
      };
      break;
    case "cancel":
      operation = (i) => {
        engine.submit(sells[i]);
        engine.cancel(sells[i].userId, sells[i].orderId);
      };
      break;
    case "depth":
      operation = () => {
        sum += engine.depth("AXIS").asks.length;
      };
      break;
    case "account":
      operation = (i) => {
        sum += engine.orders("maker" + (i % 32), true).length;
      };
      break;
  }
  const latency = new Float64Array(n);
  const start = performance.now();
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    operation(i);
    latency[i] = performance.now() - t;
  }
  const result = summary(latency, performance.now() - start);
  const spent = Math.round((cash - engine.balance("buyer").INR.total) * 100);
  const expected = kind === "sweep" ? 16 * n : kind === "match" ? n : 0;
  assert.equal(engine.trades("AXIS").length, expected, name);
  assert.equal(
    engine.depth("AXIS").asks.reduce((n, l) => n + l.qty, 0),
    count - (kind === "sweep" ? expected : 0),
    name,
  );
  assert.equal(engine.balance("buyer").AXIS.total, 1000 + expected);
  if (kind === "match") assert.equal(sum, spent);
  if (kind === "sweep") assert.equal(sum, expected);
  if (kind === "cancel") assert.equal(engine.balance("other0").AXIS.locked, 0);
  if (kind === "depth") assert.equal(sum, n * levels);
  if (kind === "account") assert.equal(sum, (n * count) / 32);
  return { ...result, checksum: sum, executions: expected };
}
const workloads = [
  { name: "Match + refill, 128 orders", kind: "match", count: 128 },
  { name: "Match + refill, 4096 orders", kind: "match" },
  {
    name: "Match + refill, 4096 stops",
    kind: "match",
    count: 128,
    stops: 4096,
  },
  { name: "Sweep 16 makers", kind: "sweep", levels: 1024, n: 224 },
  { name: "Limit + cancel", kind: "cancel" },
  { name: "Depth, 128 prices", kind: "depth" },
  { name: "Open orders, 1 of 32 users", kind: "account" },
];
const cases = workloads.map((workload) => {
  const n = quick ? 64 : (workload.n ?? 1600);
  trial(workload, quick ? 12 : Math.min(150, n));
  const runs = Array.from({ length: rounds }, () => trial(workload, n));
  for (const r of runs) assert.equal(r.checksum, runs[0].checksum);
  return group(workload.name, runs);
});
report("engine", cases, {
  workloads,
  unit: "One complete operation as named, measured in the matching process",
});
