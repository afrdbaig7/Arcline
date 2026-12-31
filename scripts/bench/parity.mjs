// Run with a trusted Phase 2 checkout on disk. Both engines receive the same
// commands, timestamps and fill IDs. No services or private data are required.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { SpotEngine } from "../../apps/engine/spot.ts";

const dir = process.argv[2];
if (!dir)
  throw Error(
    "Supply the local directory containing the reference spot.ts and ledger.ts",
  );
const { SpotEngine: Reference } = await import(
  pathToFileURL(resolve(dir, "spot.ts")).href
);
assert.notEqual(Reference, SpotEngine, "Supply a different checkout");
let seed = 39261;
function pick(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return Math.floor((seed * n) / 4294967296);
}
const users = Array.from({ length: 20 }, (_, i) => "u" + i);
let clock = 0;
function instance(Type, snapshot) {
  let id = 0;
  const transfers = [],
    events = [];
  const engine = new Type({
    snapshot,
    initialCash: 1000000,
    now: () => new Date(1700000000000 + clock),
    id: () => "f" + clock + "-" + ++id,
    transfer: (t) => transfers.push(t),
    publish: (e) => events.push(e),
  });
  return {
    engine,
    run(fn) {
      transfers.length = events.length = 0;
      try {
        return { ok: true, response: fn(engine), transfers, events };
      } catch (e) {
        if (e.status === undefined) throw e;
        return {
          ok: false,
          status: e.status,
          message: e.message,
          transfers,
          events,
        };
      }
    },
  };
}
let current = instance(SpotEngine),
  before = instance(Reference);
let accepted = 0,
  cancelled = 0;
for (clock = 1; clock <= 5000; clock++) {
  const userId = users[pick(users.length)];
  const mode = pick(18);
  const open = mode < 4 ? before.engine.orders(userId, true) : [];
  const old = open.length ? open[pick(open.length)] : null;
  const data = {
    orderId: "ord-" + clock,
    userId,
    side: pick(2) ? "BUY" : "SELL",
    market: "SPOT",
    way: "MANUAL",
    symbol: pick(2) ? "INR/AXIS" : "INR/TATA",
    type: "LIMIT",
    qty: 2 + pick(15),
    price: (9950 + pick(21) * 5) / 100,
  };
  let action = (e) => e.submit(data);
  if (mode < 3 && old) {
    action = (e) => e.cancel(userId, old.id);
    cancelled++;
  } else if (mode === 3 && old) {
    Object.assign(data, {
      replaceOrderId: old.id,
      side: old.side,
      symbol: "INR/" + old.market,
    });
  } else if (mode === 4) {
    Object.assign(data, { type: "MARKET", price: 0 });
  } else if (mode === 5) {
    Object.assign(data, { type: "MARKET", price: 50 + pick(600), qty: 0 });
  } else if (mode === 6 || mode === 7) {
    data.triggerPrice =
      (10000 + (data.side === "BUY" ? 1 : -1) * pick(51)) / 100;
    if (mode === 6) Object.assign(data, { type: "MARKET", price: 0 });
  } else if (mode === 8 || mode === 9) data.displayQty = 1 + pick(data.qty - 1);
  else if (mode === 10) data.timeInForce = "POST_ONLY";
  else if (mode === 11) data.timeInForce = "IOC";
  else if (mode === 12) data.timeInForce = "FOK";
  const expected = before.run(action);
  assert.deepEqual(
    current.run(action),
    expected,
    "receipt, rejection or postings at " + clock,
  );
  if (expected.ok) accepted++;
  for (const asset of ["AXIS", "TATA"])
    assert.deepEqual(
      current.engine.depth(asset),
      before.engine.depth(asset),
      "depth at " + clock,
    );
  if (clock % 250 === 0) {
    for (const user of users) {
      assert.deepEqual(current.engine.orders(user), before.engine.orders(user));
      assert.deepEqual(current.engine.fills(user), before.engine.fills(user));
    }
    const snapshot = before.engine.snapshot();
    assert.deepEqual(
      current.engine.snapshot(),
      snapshot,
      "snapshot at " + clock,
    );
    before = instance(Reference, snapshot);
    current = instance(SpotEngine, snapshot);
  }
}
console.log(
  JSON.stringify({
    commands: 5000,
    accepted,
    rejected: 5000 - accepted,
    cancellations: cancelled,
    executions: current.engine.snapshot().fills.length,
    restores: 20,
  }),
);
