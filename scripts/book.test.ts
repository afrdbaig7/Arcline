import { expect, test, describe } from "bun:test";
import { OrderBook, StopBook } from "../apps/engine/book";
import { WsUserManager } from "../apps/ws/wsUserManager";
import type { Order, ClientOrderBook } from "../packages/common";
import { summary, group } from "./bench/metrics.mjs";

const date = new Date("2026-01-01T00:00:00Z");
function order(
  id: string,
  price: number,
  side: Order["side"] = "SELL",
  qty = 1,
): Order {
  return {
    id,
    userId: id,
    price,
    side,
    type: "LIMIT",
    status: "OPEN",
    market: "AXIS",
    qty,
    filledQty: 0,
    createdAt: date,
    updatedAt: date,
  };
}

describe("Indexed book", () => {
  test("a one-unit taker never visits a deeper maker or examines all orders at one price", () => {
    const book = new OrderBook();
    const best = order("oldest", 99);
    book.add(best);
    let reads = 0;
    for (let i = 0; i < 2000; i++) {
      const passive = order("passive-" + i, i % 2 ? 99 : 100 + i / 100);
      book.add(
        new Proxy(passive, {
          get(target, key, receiver) {
            reads++;
            return Reflect.get(target, key, receiver);
          },
        }),
      );
    }
    reads = 0;
    const first = book.makers(true, 99).next().value;
    expect(first?.maker.id).toBe(best.id);
    expect(reads).toBe(0);
    expect(book.depth(0).asks[0]).toEqual({ price: 99, qty: 1001 });
    expect(reads).toBe(0);
    expect([...book.makers(true, 98)]).toHaveLength(0);
    expect(reads).toBe(0);
  });
  test("opening and removing levels keeps bids and asks in public order and matching order", () => {
    const book = new OrderBook();
    for (const p of [3, 1, 5, 2, 4]) {
      book.add(order("buy" + p, p, "BUY"));
      book.add(order("sell" + p, 10 + p));
    }
    book.remove(order("buy2", 2, "BUY"));
    book.remove(order("sell3", 13));
    expect([...book.makers(false, 3)].map((x) => x.maker.price)).toEqual([
      5, 4, 3,
    ]);
    expect([...book.makers(true, 14)].map((x) => x.maker.price)).toEqual([
      11, 12, 14,
    ]);
    const previous = book.depth(0);
    previous.asks[0]!.qty = 99;
    expect(book.depth(0).asks[0]!.qty).toBe(1);
    expect(book.depth(0).bids.map((x) => x.price)).toEqual([1, 3, 4, 5]);
  });
  test("iceberg planning is read-only and multiple slices rotate at one price", () => {
    const book = new OrderBook();
    const a = { ...order("a", 100, "BUY", 7), displayQty: 2 };
    const b = { ...order("b", 100, "BUY", 4), displayQty: 1 };
    for (const maker of [
      a,
      b,
      order("c", 100, "BUY", 3),
      order("d", 99, "BUY"),
    ])
      book.add(maker);
    const plan = [...book.makers(false, 100)];
    expect(plan.map((x) => x.maker.id + x.units)).toEqual([
      "a2",
      "b1",
      "c3",
      "a2",
      "b1",
      "a2",
      "b1",
      "a1",
      "b1",
    ]);
    expect(book.depth(0).bids.at(-1)?.qty).toBe(6);
    a.filledQty = 1;
    book.filled(a, 1);
    expect(book.depth(0).bids.at(-1)?.qty).toBe(5);
    a.filledQty = 2;
    book.filled(a, 1);
    expect(book.depth(0).bids.at(-1)?.qty).toBe(6);
    expect([...book.makers(false, 100)][0]?.maker.id).toBe("b");
    book.remove(b);
    expect(book.depth(0).bids.at(-1)?.qty).toBe(5);
  });
  test("stops at different prices activate in arrival order, skipping cancellations and untouched levels", () => {
    const book = new StopBook();
    const stop = (id: string, triggerPrice: number, side: Order["side"]) => ({
      ...order(id, 100, side),
      triggerPrice,
    });
    const cancelled = stop("cancel", 104, "BUY");
    for (const s of [
      stop("a", 105, "BUY"),
      cancelled,
      stop("b", 107, "SELL"),
      stop("c", 101, "BUY"),
      stop("d", 99, "SELL"),
      stop("e", 109, "BUY"),
    ])
      book.add(s);
    book.remove(cancelled);
    expect(book.take(105).map((s) => s.order.id)).toEqual(["a", "b", "c"]);
    expect(book.take(105)).toHaveLength(0);
    expect(book.take(98).map((s) => s.order.id)).toEqual(["d"]);
    expect(book.take(110).map((s) => s.order.id)).toEqual(["e"]);
  });
});

test("slow sockets retain one complete snapshot and never receive unrelated depth", () => {
  const manager = new WsUserManager();
  const frames: ClientOrderBook[] = [];
  const writes: (() => void)[] = [];
  const user = {
    readyState: 1,
    send: (frame: string, cb: () => void) => {
      frames.push(JSON.parse(frame).data);
      writes.push(cb);
    },
  } as unknown as Parameters<typeof manager.add>[0];
  const book = (lastTradedPrice: number) => ({
    bids: [],
    asks: [],
    lastTradedPrice,
  });
  manager.add(user, "INR-AXIS");
  manager.broadcastOrderBook({ TATA: book(80) });
  expect(frames).toHaveLength(0);
  for (let i = 1; i <= 100; i++) manager.broadcastOrderBook({ AXIS: book(i) });
  expect(frames).toEqual([book(1)]);
  writes.shift()!();
  expect(frames).toEqual([book(1), book(100)]);
  manager.broadcastOrderBook({ AXIS: book(101) });
  manager.add(user, "INR-TATA");
  writes.shift()!();
  manager.broadcastOrderBook({ TATA: book(81) });
  manager.remove(user);
  expect(frames).toEqual([book(1), book(100), book(81)]);
});

test("benchmark rates use wall time and nearest-rank percentiles include tail samples", () => {
  const latencies = Array.from({ length: 100 }, (_, i) => 100 - i);
  const run = summary(latencies, 500);
  expect(run).toMatchObject({
    count: 100,
    opsPerSecond: 200,
    p50Ms: 50,
    p95Ms: 95,
    p99Ms: 99,
    maxMs: 100,
  });
  expect(
    group("reads", [summary(latencies, 100), run, summary(latencies, 1000)])
      .opsPerSecond,
  ).toBe(200);
});
