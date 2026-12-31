import { describe, expect, test } from "bun:test";
import { SpotEngine } from "../apps/engine/spot";
import {
  Runtime,
  type Entry,
  type Command,
  sameRequest,
  parseGenesis,
} from "../apps/engine/runtime";
import { Ledger } from "../apps/engine/ledger";

const empty = { initialCash: 10000, snapshot: new SpotEngine().snapshot() };
const wire = <T>(value: T) => JSON.parse(JSON.stringify(value)) as T;
function replay(entry: Entry): Entry {
  const { sequence, recordedAt, ...rest } = entry;
  return {
    ...wire(rest),
    sequence,
    recordedAt: new Date(recordedAt.toISOString()),
  };
}
function fixture() {
  const state = new Runtime(empty);
  const log: Entry[] = [];
  const send = (command: Command) => {
    const entry = state.apply(
      command,
      "key:" + log.length,
      new Date(1710000000000 + log.length),
    );
    if (entry.receipt.ok) {
      state.sequence = entry.sequence;
      log.push(entry);
    }
    return entry;
  };
  for (const userId of ["a", "b", "c"])
    send({ type: "open_wallet", data: { userId } });
  const order = (
    userId: string,
    side: "BUY" | "SELL",
    qty: number,
    price: number,
    extra = {},
  ) =>
    send({
      type: "create_order",
      data: {
        userId,
        orderId: "order-" + log.length,
        symbol: "INR/AXIS",
        side,
        qty,
        price,
        type: price ? "LIMIT" : "MARKET",
        market: "SPOT",
        way: "MANUAL",
        ...extra,
      },
    });
  return { state, send, log, order };
}
describe("journal replay and ledger", () => {
  test("every reservation and fill has paired cash or inventory transfers", () => {
    const { state, order, send } = fixture();
    const resting = order("a", "SELL", 4, 101.25);
    expect(resting.transfers).toEqual([
      {
        asset: "AXIS",
        amount: 4,
        source: "a:available",
        destination: "a:reserved",
        reason: "RESERVE",
        reference: "order-3",
      },
    ]);
    const trade = order("b", "BUY", 3, 0);
    expect(
      trade.transfers.map((t) => [
        t.asset,
        t.reason,
        t.amount,
        t.source,
        t.destination,
      ]),
    ).toEqual([
      ["AXIS", "RELEASE", 3, "a:reserved", "a:available"],
      ["INR", "TRADE", 30375, "b:available", "a:available"],
      ["AXIS", "TRADE", 3, "a:available", "b:available"],
    ]);
    const release = send({
      type: "cancel_order",
      data: { userId: "a", orderId: "order-3" },
    });
    expect(release.transfers[0]).toMatchObject({
      asset: "AXIS",
      amount: 1,
      reason: "RELEASE",
    });
    state.ledger.verify(state.engine.snapshot());
  });
  test("replay of serialized commands restores stop cascades, replacements, holds, deposits and queue priority", () => {
    const { state, order, send, log } = fixture();
    send({ type: "add_user_balance", data: { amount: 20000.05, userId: "a" } });
    order("a", "SELL", 6, 100.25, { displayQty: 2 });
    order("b", "SELL", 2, 100.25);
    order("c", "BUY", 2, 0, { triggerPrice: 100 });
    order("c", "BUY", 2, 0);
    const limit = order("c", "BUY", 5, 95);
    order("c", "BUY", 3, 97, { replaceOrderId: limit.effects.orders[0]!.id });
    const copy = new Runtime(empty);
    for (const item of log) copy.replay(replay(item));
    expect(copy.engine.snapshot()).toEqual(state.engine.snapshot());
    expect(copy.engine.balance("a").INR.total).toBe(30200.55);
    expect(copy.engine.balance("c").INR.locked).toBe(291);
    copy.ledger.verify(copy.engine.snapshot());
  });
  test("a rejected order cannot leak transfers or consume a sequence", () => {
    const { state, order } = fixture();
    const before = state.engine.snapshot(),
      cursor = state.sequence;
    const rejected = order("b", "BUY", 1, 0);
    expect(rejected.receipt.ok).toBe(false);
    expect(rejected.transfers).toHaveLength(0);
    expect(state.sequence).toBe(cursor);
    expect(state.engine.snapshot()).toEqual(before);
  });
  test("a migrated opening snapshot preserves the reserved and available portions separately", () => {
    const { state, order } = fixture();
    order("a", "BUY", 10, 1.25);
    const restored = new Runtime(
      parseGenesis(
        wire({ initialCash: 10000, snapshot: state.engine.snapshot() }),
      ),
    );
    expect(
      restored.initialTransfers
        .filter((t) => t.reference === "a" && t.asset === "INR")
        .map((t) => t.amount),
    ).toEqual([998750, 1250]);
    expect(restored.engine.snapshot()).toEqual(state.engine.snapshot());
  });
  test("gaps and modified receipts, effects or amounts fail replay", () => {
    const { order, log } = fixture();
    order("a", "SELL", 3, 100);
    order("c", "BUY", 2, 0);
    const last = log.at(-1)!;
    for (const tamper of [
      (e: Entry) => {
        e.sequence += 1n;
      },
      (e: Entry) => {
        e.receipt.ok = false;
      },
      (e: Entry) => {
        e.effects.fills[0]!.filledQty++;
      },
      (e: Entry) => {
        e.transfers[0]!.amount++;
      },
    ]) {
      const copy = new Runtime(empty);
      for (const e of log.slice(0, -1)) copy.replay(replay(e));
      const changed = replay(last);
      tamper(changed);
      expect(() => copy.replay(changed)).toThrow();
    }
  });
  test("reconciliation detects a corrupted balance or order quantity", () => {
    const { state, order } = fixture();
    order("a", "SELL", 4, 102);
    order("b", "BUY", 1, 0);
    const snapshot = state.engine.snapshot();
    snapshot.balances.a!.INR.total += 1;
    expect(() => state.ledger.verify(snapshot)).toThrow("wallet mismatch");
    const altered = state.engine.snapshot();
    altered.orders[0]!.filledQty = 2;
    expect(() => state.ledger.verify(altered)).toThrow("filled units");
    expect(() => new Ledger().verify(state.engine.snapshot())).toThrow();
  });
  test("a request key ignores generated order IDs but binds every user-provided order field", () => {
    const { order } = fixture();
    const cmd = order("a", "BUY", 5, 99).command;
    if (cmd.type !== "create_order") throw new Error("Missing order");
    expect(
      sameRequest(cmd, {
        ...cmd,
        data: { ...cmd.data, orderId: "generated-again" },
      }),
    ).toBe(true);
    expect(sameRequest(cmd, { ...cmd, data: { ...cmd.data, qty: 4 } })).toBe(
      false,
    );
  });
});
