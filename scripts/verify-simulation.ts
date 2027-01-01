import assert from "node:assert/strict";
import { experiment } from "../packages/terminal/sandbox";
import { connect, quote, symbols } from "../packages/terminal";
import type { Trade } from "../packages/common";
import ports from "../packages/terminal/ports.json";

const base = "http://127.0.0.1:" + ports.api;
const remote = connect(base);
const { market, simulation } = experiment({ scenario: "block", steps: 24 });
let frame = await simulation.next();
while (!simulation.done) frame = await simulation.next();
for (const asset of symbols) {
  const expected = await market.book(asset);
  const actual = await remote.book(asset);
  assert.deepEqual(quote(asset, actual), quote(asset, expected));
  assert.deepEqual(actual.asks, expected.asks);
  assert.deepEqual(actual.bids, expected.bids);
  const fill = ({
    side,
    price,
    qty,
  }: {
    side: string;
    price: number;
    qty: number;
  }) => ({ side, price, qty });
  const response = await fetch(
    base + "/trades?market=" + asset + "&limit=1000",
  );
  assert.ok(response.ok);
  const { data: all } = (await response.json()) as { data: Trade[] };
  assert.equal(all.length, frame[asset].fills);
  assert.equal(
    all.reduce((sum, t) => sum + t.qty, 0),
    frame[asset].units,
  );
  const trades = await remote.trades(asset);
  assert.deepEqual(trades.map(fill), all.slice(-80).map(fill));
  assert.ok(trades.length > 0);
  assert.deepEqual(
    trades.map(fill),
    (await market.trades(asset)).slice(-trades.length).map(fill),
  );
  console.log(asset + " depth and trade sequence match the in-memory run.");
}
const account = {
  email: "simulation-test-" + crypto.randomUUID() + "@example.invalid",
  password: crypto.randomUUID(),
};
async function post(path: string) {
  const res = await fetch(base + "/" + path, {
    method: "POST",
    body: JSON.stringify(account),
    headers: { "Content-Type": "application/json" },
    redirect: "error",
  });
  assert.ok(res.ok);
  return res.json() as Promise<{ token: string }>;
}
await post("signup");
const visitor = connect(base, (await post("signin")).token);
const ticket = {
  market: "SPOT",
  symbol: "INR/AXIS",
  side: "BUY",
  type: "MARKET",
  price: 0,
  qty: 1,
} as const;
const { total } = await visitor.preview(ticket);
const result = await visitor.submit(ticket, crypto.randomUUID());
assert.equal(result.filledQty, 1);
assert.equal(result.total, total);
const wallet = (await visitor.account()).balances;
assert.equal(wallet.AXIS.total, 1001);
assert.equal(wallet.INR.total, 100000 - total);
console.log("An independent paper account traded against the shared maker.");
