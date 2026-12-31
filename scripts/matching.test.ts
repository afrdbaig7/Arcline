import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkpoint, restore } from "../apps/engine/engine-store";
import { describe, test, expect } from "bun:test";
import { SpotEngine, OrderError } from "../apps/engine/spot";
import type { CreateOrder } from "../packages/common";
import { cexTrade } from "../apps/client/src/kite/cex";

function setup() {
  let seq = 0;
  const e = new SpotEngine({
    initialCash: 10000,
    now: () => new Date(1700000000000),
    id: () => "fill-" + ++seq,
  });
  const order = (
    userId: string,
    side: "BUY" | "SELL",
    price: number,
    qty: number,
    options: Partial<CreateOrder> = {},
  ) =>
    e.submit({
      orderId: "order-" + ++seq,
      userId,
      side,
      price,
      qty,
      symbol: "INR/AXIS",
      type: price ? "LIMIT" : "MARKET",
      market: "SPOT",
      way: "MANUAL",
      ...options,
    });
  return { e, order };
}
describe("execution and settlement", () => {
  test("market buys walk the asks without using a stale last price", () => {
    const { e, order } = setup();
    order("alice", "SELL", 179, 1);
    order("bob", "BUY", 179, 1);
    order("alice", "SELL", 181, 2);
    order("alice", "SELL", 182, 3);
    expect(order("carol", "BUY", 0, 1).total).toBe(181);
    expect(order("bob", "BUY", 0, 3).total).toBe(545);
    expect(e.balance("bob").INR).toEqual({ total: 9276, locked: 0 });
  });
  test("unfillable market order leaves cash and liquidity alone", () => {
    const { e, order } = setup();
    order("a", "SELL", 181, 2);
    expect(() => order("b", "BUY", 0, 3)).toThrow();
    expect(e.balance("b").INR.locked).toBe(0);
    expect(e.depth("AXIS").asks).toEqual([{ price: 181, qty: 2 }]);
    expect(e.trades("AXIS")).toHaveLength(0);
  });
  test("a limit sweep reports every fill and preserves the limit", () => {
    const { e, order } = setup();
    order("a", "SELL", 182, 3);
    order("b", "SELL", 181, 2);
    const r = order("c", "BUY", 182, 5);
    expect(r).toMatchObject({
      status: "FILLED",
      filledQty: 5,
      total: 908,
      averagePrice: 181.6,
    });
    expect(r.fills.map((f) => [f.price, f.filledQty])).toEqual([
      [181, 2],
      [182, 3],
    ]);
    expect(e.orders("c")[0]).toMatchObject({ price: 182, averagePrice: 181.6 });
    expect(e.trades("AXIS").map((t) => t.qty)).toEqual([2, 3]);
    expect(e.balance("c").INR).toEqual({ total: 9092, locked: 0 });
  });
  test("maker and taker see their own side and quantity in both clients", () => {
    const { e, order } = setup();
    const s = order("a", "SELL", 181, 10);
    order("b", "BUY", 181, 4);
    const [maker] = e.fills("a"),
      [taker] = e.fills("b");
    expect(maker).toMatchObject({
      side: "SELL",
      role: "MAKER",
      orderId: s.orderId,
      filledQty: 4,
      askedQty: 10,
    });
    expect(taker).toMatchObject({
      side: "BUY",
      role: "TAKER",
      filledQty: 4,
      askedQty: 4,
    });
    expect(cexTrade(maker!, "a").transaction_type).toBe("SELL");
    expect(cexTrade(taker!, "b").transaction_type).toBe("BUY");
    expect(maker).not.toHaveProperty("takerId");
  });
});

describe("spot order policies", () => {
  test("market sells take the highest bids first, then the oldest bid", () => {
    const { e, order } = setup();
    order("a", "BUY", 100, 5);
    order("b", "BUY", 100.1, 2);
    order("c", "BUY", 100.1, 3);
    const r = order("d", "SELL", 0, 4);
    expect(r.total).toBe(400.4);
    expect(e.balance("a").INR.locked).toBe(500);
    expect(e.balance("b").INR).toEqual({ total: 9799.8, locked: 0 });
    expect(e.balance("c").INR).toEqual({ total: 9799.8, locked: 100.1 });
    expect(e.depth("AXIS").bids).toEqual([
      { price: 100, qty: 5 },
      { price: 100.1, qty: 1 },
    ]);
  });
  test("only outstanding units stay reserved and cancellation releases them once", () => {
    const { e, order } = setup();
    order("a", "SELL", 99.99, 4);
    const r = order("b", "BUY", 101.05, 7);
    expect(e.balance("b").INR).toEqual({ total: 9600.04, locked: 303.15 });
    expect(() => e.cancel("a", r.orderId)).toThrow("Order not found");
    e.cancel("b", r.orderId);
    expect(() => e.cancel("b", r.orderId)).toThrow("no longer open");
    expect(e.balance("b").INR).toEqual({ total: 9600.04, locked: 0 });
    expect(e.order("b", r.orderId).filledQty).toBe(4);
  });
  test("a rejected replacement keeps its reservation, a successful one loses FIFO priority", () => {
    const { e, order } = setup();
    const first = order("a", "BUY", 100, 99);
    order("b", "BUY", 100, 1);
    const replaceOrderId = first.orderId;
    expect(() => order("a", "BUY", 100, 101, { replaceOrderId })).toThrow(
      "Insufficient",
    );
    expect(e.balance("a").INR.locked).toBe(9900);
    const replacement = order("a", "BUY", 100, 100, { replaceOrderId });
    expect(e.order("a", first.orderId).status).toBe("CANCELLED");
    order("seller", "SELL", 0, 1);
    expect(e.order("a", replacement.orderId).filledQty).toBe(0);
    expect(e.balance("b").INR.locked).toBe(0);
  });
  test("self-trade prevention rejects the entire incoming sweep", () => {
    const { e, order } = setup();
    order("a", "SELL", 100, 1);
    order("b", "SELL", 101, 2);
    const before = e.snapshot();
    expect(() => order("b", "BUY", 102, 2)).toThrow("Self-trade");
    expect(e.snapshot()).toEqual(before);
  });
  test("FOK and post-only checks are atomic, IOC cancels any remainder", () => {
    const { e, order } = setup();
    order("s", "SELL", 100, 2, { timeInForce: "POST_ONLY" });
    expect(() => order("a", "BUY", 101, 3, { timeInForce: "FOK" })).toThrow(
      "liquidity",
    );
    expect(() =>
      order("a", "BUY", 100, 1, { timeInForce: "POST_ONLY" }),
    ).toThrow("Post-only");
    expect(order("a", "BUY", 101, 3, { timeInForce: "IOC" })).toMatchObject({
      total: 200,
      filledQty: 2,
      status: "CANCELLED",
    });
    expect(e.balance("a").INR).toEqual({ total: 9800, locked: 0 });
    expect(e.orders("a", true)).toHaveLength(0);
    expect(e.depth("AXIS").asks).toHaveLength(0);
  });
  test("market cash orders cap spending and target proceeds in whole units", () => {
    const { order, e } = setup();
    order("s", "SELL", 100.01, 5);
    expect(order("a", "BUY", 201, 0, { type: "MARKET" })).toMatchObject({
      filledQty: 2,
      total: 200.02,
    });
    order("b", "BUY", 99.99, 3);
    expect(() => order("c", "SELL", 300, 0, { type: "MARKET" })).toThrow(
      "liquidity",
    );
    expect(order("c", "SELL", 100, 0, { type: "MARKET" })).toMatchObject({
      filledQty: 2,
      total: 199.98,
    });
    expect(e.balance("c").INR.total).toBe(10199.98);
  });
  test("rejects fractional units, sub-paise prices and unsafe amounts", () => {
    const { e, order } = setup();
    expect(() => order("a", "BUY", 1, 1.5)).toThrow("whole-unit");
    expect(() => order("a", "BUY", 1.001, 1)).toThrow("decimal");
    expect(() => order("a", "BUY", 90_000_000_000, 2)).toThrow("range");
    expect(e.orders("a")).toHaveLength(0);
  });
  test("user-scoped retries preserve the original receipt after restoring a snapshot", () => {
    const { e, order } = setup();
    const opts = { clientOrderId: "repeat" };
    order("s", "SELL", 100, 2, opts);
    const original = order("a", "BUY", 101, 4, opts);
    expect(order("a", "BUY", 101, 4, opts)).toEqual(original);
    expect(() => order("a", "BUY", 101, 3, opts)).toThrow("Idempotency");
    const snapshot = e.snapshot();
    e.cancel("a", original.orderId);
    const restored = new SpotEngine({ snapshot });
    const receipt = restored.submit({
      userId: "a",
      side: "BUY",
      qty: 4,
      price: 101,
      type: "LIMIT",
      symbol: "INR/AXIS",
      way: "MANUAL",
      market: "SPOT",
      orderId: "new",
      ...opts,
    });
    expect(receipt).toEqual(original);
    expect(restored.balance("a").INR).toEqual({ total: 9800, locked: 202 });
    expect(restored.fills("a")).toHaveLength(1);
  });
  test("symbols share INR but keep inventory and liquidity separate", () => {
    const { e, order } = setup();
    order("a", "SELL", 25, 3, { symbol: "INR/TATA" });
    order("b", "BUY", 100, 99);
    expect(() => order("b", "BUY", 25, 5, { symbol: "INR/TATA" })).toThrow(
      "balance",
    );
    order("b", "BUY", 0, 2, { symbol: "INR/TATA" });
    expect(e.balance("a").TATA).toEqual({ total: 998, locked: 1 });
    expect(e.balance("b").AXIS.total).toBe(1000);
    expect(e.trades("AXIS")).toHaveLength(0);
    expect(e.trades("TATA")).toHaveLength(1);
  });
});

function simulate(seed: number) {
  const { e, order } = setup();
  const users = ["alice", "bob", "carol", "david", "eric", "fran"];
  const assets = ["AXIS", "TATA"] as const;
  const pick = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed * n) / 4294967296);
  };
  const cash = (n: number) => Math.round(n * 100);
  for (let i = 0; i < 500; i++) {
    const user = users[pick(users.length)]!;
    const open = e.orders(user, true);
    const mode = pick(10);
    if (mode < 2 && open.length) e.cancel(user, open[pick(open.length)]!.id);
    else {
      const side = pick(2) ? "BUY" : "SELL";
      const symbol = pick(2) ? "INR/AXIS" : "INR/TATA";
      const price = mode === 2 ? 0 : (9800 + pick(401)) / 100;
      const timeInForce =
        mode === 3
          ? "FOK"
          : mode === 4
            ? "IOC"
            : mode === 5
              ? "POST_ONLY"
              : undefined;
      try {
        order(user, side, price, 1 + pick(15), { symbol, timeInForce });
      } catch (err) {
        if (
          !(err instanceof OrderError) ||
          ![
            "Insufficient liquidity",
            "Insufficient available balance",
            "Self-trade prevented",
            "Post-only order would trade",
          ].includes(err.message)
        )
          throw err;
      }
    }
    let totalCash = 0;
    const inventory = { AXIS: 0, TATA: 0 };
    for (const u of users) {
      const wallet = e.balance(u);
      const reserved = { AXIS: 0, TATA: 0, INR: 0 };
      for (const o of e.orders(u, true)) {
        const remaining = o.qty - o.filledQty;
        expect(remaining).toBeGreaterThan(0);
        if (o.side === "BUY") reserved.INR += remaining * cash(o.price);
        else reserved[o.market] += remaining;
      }
      totalCash += cash(wallet.INR.total);
      expect(cash(wallet.INR.locked)).toBe(reserved.INR);
      expect(wallet.INR.total).toBeGreaterThanOrEqual(wallet.INR.locked);
      for (const asset of assets) {
        inventory[asset] += wallet[asset].total;
        expect(wallet[asset].locked).toBe(reserved[asset]);
        expect(wallet[asset].total).toBeGreaterThanOrEqual(
          wallet[asset].locked,
        );
      }
    }
    expect(totalCash).toBe(users.length * 1_000_000);
    for (const asset of assets) {
      const { asks, bids } = e.depth(asset);
      expect(inventory[asset]).toBe(users.length * 1000);
      if (asks.length && bids.length)
        expect(bids.at(-1)!.price).toBeLessThan(asks[0]!.price);
    }
  }
  return e.snapshot();
}
for (const seed of [11, 27, 2026]) {
  test(
    "randomized matching conserves assets and replays deterministically, seed " +
      seed,
    () => {
      const result = simulate(seed);
      expect(result.fills.length).toBeGreaterThan(30);
      expect(simulate(seed)).toEqual(result);
    },
  );
}

describe("conditional and disclosed quantity orders", () => {
  test("a stop-loss is hidden until a trade at the trigger, then consumes the next bid", () => {
    const { e, order } = setup();
    order("bid", "BUY", 101, 1);
    order("bid", "BUY", 100, 4);
    const stop = order("s", "SELL", 0, 3, { triggerPrice: 101 });
    expect(e.depth("AXIS").asks).toHaveLength(0);
    expect(e.balance("s").AXIS.locked).toBe(3);
    order("x", "SELL", 0, 1);
    expect(e.order("s", stop.orderId)).toMatchObject({
      status: "FILLED",
      averagePrice: 100,
    });
    expect(e.balance("s").AXIS).toEqual({ total: 997, locked: 0 });
    expect(e.balance("s").INR.total).toBe(10300);
  });
  test("a triggered stop without liquidity cancels and releases the full reservation", () => {
    const { e, order } = setup();
    const stop = order("s", "SELL", 0, 3, { triggerPrice: 101 });
    order("a", "BUY", 100, 1);
    order("b", "SELL", 0, 1);
    expect(e.order("s", stop.orderId).status).toBe("CANCELLED");
    expect(e.balance("s").AXIS).toEqual({ total: 1000, locked: 0 });
    expect(e.fills("s")).toHaveLength(0);
  });
  test("a stop-limit releases and reuses reserved cash, including after restore", () => {
    const { e, order } = setup();
    const stop = order("a", "BUY", 100, 100, { triggerPrice: 101 });
    expect(e.balance("a").INR.locked).toBe(10000);
    expect(e.depth("AXIS").bids).toHaveLength(0);
    order("b", "SELL", 102, 1);
    const restored = new SpotEngine({ snapshot: e.snapshot() });
    restored.submit({
      orderId: "trigger",
      userId: "c",
      side: "BUY",
      type: "MARKET",
      price: 0,
      qty: 1,
      symbol: "INR/AXIS",
      market: "SPOT",
      way: "MANUAL",
    });
    expect(restored.depth("AXIS").bids).toEqual([{ price: 100, qty: 100 }]);
    expect(restored.order("a", stop.orderId).triggeredAt).toBeDefined();
    restored.cancel("a", stop.orderId);
    expect(restored.balance("a").INR.locked).toBe(0);
  });
  test("a stop can trigger another stop on the same book", () => {
    const { e, order } = setup();
    for (const price of [100, 101, 102]) order("s", "SELL", price, 1);
    order("b", "BUY", 0, 1, { triggerPrice: 100 });
    order("c", "BUY", 0, 1, { triggerPrice: 101 });
    order("d", "BUY", 0, 1);
    expect(e.trades("AXIS").map((f) => f.price)).toEqual([100, 101, 102]);
    expect(e.balance("c").INR.total).toBe(9898);
  });
  test("an iceberg hides its reserve and gives the next order priority after a clip", () => {
    const { e, order } = setup();
    const ice = order("a", "SELL", 100, 7, { displayQty: 2 });
    order("b", "SELL", 100, 1);
    order("c", "SELL", 101, 3);
    expect(e.balance("a").AXIS.locked).toBe(7);
    expect(e.depth("AXIS").asks[0]?.qty).toBe(3);
    expect(() => order("d", "BUY", 100, 9, { timeInForce: "FOK" })).toThrow(
      "liquidity",
    );
    order("d", "BUY", 0, 2);
    const restored = new SpotEngine({ snapshot: e.snapshot() });
    const result = restored.submit({
      orderId: "take",
      userId: "d",
      type: "MARKET",
      price: 0,
      qty: 5,
      side: "BUY",
      market: "SPOT",
      symbol: "INR/AXIS",
      way: "MANUAL",
    });
    expect(result.fills.map((f) => f.filledQty)).toEqual([1, 2, 2]);
    expect(restored.order("a", ice.orderId).filledQty).toBe(6);
    expect(restored.depth("AXIS").asks).toEqual([
      { price: 100, qty: 1 },
      { price: 101, qty: 3 },
    ]);
    restored.cancel("a", ice.orderId);
    expect(restored.balance("a").AXIS.locked).toBe(0);
  });
});

test("a disk checkpoint restores holds, dates, depth and idempotent receipts", () => {
  const dir = mkdtempSync(join(tmpdir(), "arcline-engine-"));
  try {
    const { e, order } = setup();
    const { orderId } = order("s", "SELL", 81.35, 8, { displayQty: 2 });
    order("a", "BUY", 0, 3, { clientOrderId: "retry" });
    order("b", "BUY", 0, 1, { triggerPrice: 82 });
    checkpoint(e.snapshot(), dir);
    const restored = new SpotEngine({ snapshot: restore(dir) });
    expect(restored.order("s", orderId).createdAt).toBeInstanceOf(Date);
    expect(restored.depth("AXIS")).toEqual(e.depth("AXIS"));
    expect(restored.balance("s").AXIS.locked).toBe(5);
    const receipt = restored.submit({
      orderId: "retry-id",
      clientOrderId: "retry",
      userId: "a",
      type: "MARKET",
      side: "BUY",
      market: "SPOT",
      qty: 3,
      price: 0,
      symbol: "INR/AXIS",
      way: "MANUAL",
    });
    expect(receipt.total).toBe(244.05);
    expect(restored.snapshot()).toEqual(e.snapshot());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
