import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";

async function api(path, body, token) {
  const res = await fetch("http://127.0.0.1:4000" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(6500),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(path + " " + JSON.stringify(result));
  return result;
}
async function user() {
  const account = {
    email: "test-" + crypto.randomUUID() + "@example.invalid",
    password: crypto.randomUUID(),
  };
  await api("/signup", account);
  const { token } = await api("/signin", account);
  const profile = await api("/profile", undefined, token);
  assert.ok(profile.profile.id);
  const balance = await api("/balance", undefined, token);
  assert.equal(balance.data.INR.total, 10000);
  return token;
}
async function quote() {
  const res = await fetch(
    "http://127.0.0.1:3000/api/kite?view=cex&format=json",
  );
  const result = await res.json();
  assert.equal(res.status, 200, JSON.stringify(result));
  return JSON.parse(result.output)["CEX:AXIS"];
}
export async function verifyExchange() {
  const ws = new WebSocket("ws://127.0.0.1:8080");
  ws.addEventListener("message", (event) => {
    const data = JSON.parse(event.data);
    console.log("WS", data.type, data.data);
  });
  try {
    await once(ws, "open", { signal: AbortSignal.timeout(5000) });
    ws.send(
      JSON.stringify({ type: "SUBSCRIBE", payload: { symbol: "INR-AXIS" } }),
    );
    const buyer = await user();
    const seller = await user();
    const order = {
      type: "LIMIT",
      market: "SPOT",
      symbol: "INR/AXIS",
      qty: 3,
      price: 172,
    };
    const broadcast = once(ws, "message", {
      signal: AbortSignal.timeout(6500),
    }).catch(() => null);
    const buy = await api("/order", { ...order, side: "BUY" }, buyer);
    console.log("Order", buy.message);
    const depth = (await api("/depth/INR-AXIS")).orderbookToSend;
    console.log("Depth", depth);
    const kite = await quote();
    console.log("Kite", kite);
    assert.ok(
      kite.depth.buy.some(
        (level) => level.price === 172 && level.quantity === 3,
      ),
    );
    const event = await broadcast;
    assert.ok(event, "Missing WebSocket event");
    assert.deepEqual(JSON.parse(event[0].data).data, depth);
    await wait(800);
    const sell = await api("/order", { ...order, side: "SELL" }, seller);
    console.log("Sale", sell.message);
    await wait(1000);
    const matched = await quote();
    console.log("Kite after match", matched);
    assert.equal(matched.last_price, 172);
    const trades = await api("/trades");
    const fills = await api("/fills", undefined, buyer);
    const candles = await api("/klines?market=AXIS&interval=1h");
    console.log(
      "CEX",
      trades.data.length,
      "trades,",
      fills.data.length,
      "fills, candles:",
      candles,
    );
    assert.ok(fills.data.length && candles.candles.length);
    async function kiteAccount(view, auth) {
      const response = await fetch(
        "http://127.0.0.1:3000/api/kite?view=cex-" + view + "&format=json",
        {
          headers: { Authorization: "Bearer " + auth },
          signal: AbortSignal.timeout(12000),
        },
      );
      const result = await response.json();
      assert.equal(response.status, 200, result.error);
      assert.ok(!result.output.includes(auth));
      return JSON.parse(result.output);
    }
    const [a, b] = await Promise.all([
      kiteAccount("funds", buyer),
      kiteAccount("funds", seller),
    ]);
    assert.equal(a.net, 9484);
    assert.equal(b.net, 10516);
    const [buyFill, sellFill] = await Promise.all([
      kiteAccount("fills", buyer),
      kiteAccount("fills", seller),
    ]);
    assert.equal(buyFill[0].transaction_type, "BUY");
    assert.equal(sellFill[0].transaction_type, "SELL");
    const [buyOrder, sellOrder] = await Promise.all([
      kiteAccount("orders", buyer),
      kiteAccount("orders", seller),
    ]);
    assert.equal(buyOrder[0].order_id, buyFill[0].order_id);
    assert.equal(sellOrder[0].order_id, sellFill[0].order_id);
    assert.equal(buyOrder[0].status, "COMPLETE");
    assert.equal(sellOrder[0].status, "COMPLETE");
    assert.equal(buyOrder[0].filled_quantity, 3);
    assert.equal(buyOrder[0].average_price, 172);
    assert.equal(trades.data.length, 1);
    console.log(
      "Kite orders, fills and funds match both CEX accounts.",
      a.net,
      b.net,
    );

    // Two orders from the same buyer at a single price must fill in time order.
    await api("/order", { ...order, side: "BUY", qty: 2 }, buyer);
    await api("/order", { ...order, side: "BUY", qty: 4 }, buyer);
    await api("/order", { ...order, side: "SELL", qty: 3 }, seller);
    const orders = await kiteAccount("orders", buyer);
    assert.equal(orders[1].status, "COMPLETE");
    assert.equal(orders[1].filled_quantity, 2);
    assert.equal(orders[2].status, "PARTIAL_FILLED");
    assert.equal(orders[2].filled_quantity, 1);
    assert.equal((await quote()).buy_quantity, 3);
    assert.equal((await kiteAccount("funds", buyer)).utilised.debits, 3 * 172);
    const cancel = await fetch(
      "http://127.0.0.1:4000/order/" + orders[2].order_id,
      {
        method: "DELETE",
        headers: { Authorization: "Bearer " + buyer },
        signal: AbortSignal.timeout(6500),
      },
    );
    assert.ok(cancel.ok);
    assert.equal((await quote()).buy_quantity, 0);
    assert.equal((await kiteAccount("funds", buyer)).utilised.debits, 0);
    assert.equal((await kiteAccount("orders", buyer))[2].status, "CANCELLED");
    const records = await kiteAccount("fills", buyer);
    assert.deepEqual(
      records.map((fill) => fill.quantity),
      [3, 2, 1],
    );
    const history = await api("/klines?market=AXIS&interval=1h");
    assert.equal(
      history.candles.reduce((sum, c) => sum + c.volume, 0),
      6,
    );
    console.log(
      "Partial fills, reserved funds, cancellation and persisted volume agree.",
    );
  } finally {
    ws.close();
  }
}
