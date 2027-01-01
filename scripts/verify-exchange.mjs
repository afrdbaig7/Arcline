import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";

let base, web;
async function api(path, body, token, key) {
  const res = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(key ? { "Idempotency-Key": key } : {}),
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(6500),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(path + " " + JSON.stringify(result));
  return result;
}
async function persistedCandles(asset, volume, close) {
  for (let i = 0; i < 80; i++) {
    const { candles } = await api("/klines?market=" + asset + "&interval=1h");
    if (
      candles.at(-1)?.close === close &&
      candles.reduce((a, c) => a + c.volume, 0) === volume
    )
      return candles;
    await wait(100);
  }
  assert.fail(
    "Missing persisted " + asset + " volume " + volume + " at close " + close,
  );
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
async function terminal(line, auth, extra = []) {
  const { stdout } = await promisify(execFile)(
    "bun",
    ["scripts/arc.ts", ...line.split(" "), ...extra, "--json"],
    {
      windowsHide: true,
      timeout: 12000,
      env: {
        ...process.env,
        ARCLINE_HTTP_URL: base,
        ARCLINE_TOKEN: auth ?? "",
      },
    },
  );
  if (auth) assert.ok(!stdout.includes(auth));
  return JSON.parse(stdout);
}
async function quote() {
  return (await terminal("quote AXIS"))[0];
}
async function funds(token) {
  return (await terminal("funds", token)).find((r) => r.asset === "INR");
}
export async function verifyExchange(ports, controls) {
  base = "http://127.0.0.1:" + ports.api;
  web = "http://127.0.0.1:" + ports.web;
  const ws = new WebSocket("ws://127.0.0.1:" + ports.ws);
  let axisFrames = 0;
  ws.addEventListener("message", (event) => {
    const data = JSON.parse(event.data);
    if (data.type === "order_book") axisFrames++;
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
    const [buy] = await terminal("buy AXIS 3 172", buyer, [
      "--confirm",
      "--key",
      crypto.randomUUID(),
    ]);
    assert.equal(buy.status, "OPEN");
    const depth = (await api("/depth/INR-AXIS")).orderbookToSend;
    console.log("Depth", depth);
    assert.equal((await fetch(web + "/console")).status, 200);
    assert.ok(
      (await terminal("depth AXIS")).some(
        (level) => level.bid === 172 && level.bidQty === 3,
      ),
    );
    const event = await broadcast;
    assert.ok(event, "Missing WebSocket event");
    assert.deepEqual(JSON.parse(event[0].data).data, depth);

    const sell = await api("/order", { ...order, side: "SELL" }, seller);
    console.log("Sale", sell.message);

    const matched = await quote();
    console.log("Console after match", matched);
    assert.equal(matched.last, 172);
    const trades = await api("/trades");
    const fills = await api("/fills", undefined, buyer);
    const candles = { candles: await persistedCandles("AXIS", 3, 172) };
    console.log(
      "Arcline",
      trades.data.length,
      "trades,",
      fills.data.length,
      "fills, candles:",
      candles,
    );
    assert.ok(fills.data.length && candles.candles.length);
    const [a, b] = await Promise.all([funds(buyer), funds(seller)]);
    assert.equal(a.total, 9484);
    assert.equal(b.total, 10516);
    const [buyFill, sellFill] = await Promise.all([
      terminal("fills", buyer),
      terminal("fills", seller),
    ]);
    assert.equal(buyFill[0].side, "BUY");
    assert.equal(sellFill[0].side, "SELL");
    const [buyOrder, sellOrder] = await Promise.all([
      terminal("orders", buyer),
      terminal("orders", seller),
    ]);
    assert.equal(buyOrder[0].id, buyFill[0].orderId);
    assert.equal(sellOrder[0].id, sellFill[0].orderId);
    assert.equal(buyOrder[0].status, "FILLED");
    assert.equal(sellOrder[0].status, "FILLED");
    assert.equal(buyOrder[0].filledQty, 3);
    assert.equal(buyOrder[0].averagePrice, 172);
    assert.equal(trades.data.length, 1);
    console.log(
      "Console orders, fills and funds match both Arcline accounts.",
      a.total,
      b.total,
    );

    // Two orders from the same buyer at a single price must fill in time order.
    await api("/order", { ...order, side: "BUY", qty: 2 }, buyer);
    await api("/order", { ...order, side: "BUY", qty: 4 }, buyer);
    await api("/order", { ...order, side: "SELL", qty: 3 }, seller);
    const orders = await terminal("orders", buyer);
    assert.equal(orders[1].status, "FILLED");
    assert.equal(orders[1].filledQty, 2);
    assert.equal(orders[2].status, "PARTIAL_FILLED");
    assert.equal(orders[2].filledQty, 1);
    assert.equal((await quote()).bids, 3);
    assert.equal((await funds(buyer)).reserved, 3 * 172);
    const cancel = await fetch(base + "/order/" + orders[2].id, {
      method: "DELETE",
      headers: { Authorization: "Bearer " + buyer },
      signal: AbortSignal.timeout(6500),
    });
    assert.ok(cancel.ok);
    const path = "/order/" + orders[2].id + "/timeline";
    const timeline = await api(path, undefined, buyer);
    assert.deepEqual(
      timeline.events.map((e) => e.status),
      ["CANCELLED", "PARTIAL_FILLED", "OPEN"],
    );
    assert.equal(timeline.events[1].value, 172);
    assert.equal(timeline.events[1].units, 1);
    assert.equal(timeline.events[1].executions, 1);
    assert.doesNotMatch(
      JSON.stringify(timeline),
      /userId|makerId|takerId|requestKey|orderId/,
    );
    assert.equal(
      (
        await api(
          path + "?before=" + timeline.events[1].sequence,
          undefined,
          buyer,
        )
      ).events.length,
      1,
    );
    for (const [suffix, token, status] of [
      ["", null, 401],
      ["", seller, 404],
      ["?before=-1", buyer, 400],
    ]) {
      assert.equal(
        (
          await fetch(base + path + suffix, {
            headers: token ? { Authorization: "Bearer " + token } : {},
          })
        ).status,
        status,
      );
    }
    await controls?.receiver?.verify(base, cancel.headers.get("x-trace-id"));
    console.log(
      "Timeline: partial settlement, pagination and account isolation passed.",
    );
    assert.equal((await quote()).bids, 0);
    assert.equal((await funds(buyer)).reserved, 0);
    assert.equal((await terminal("orders", buyer))[2].status, "CANCELLED");
    const records = await terminal("fills", buyer);
    assert.deepEqual(
      records.map((fill) => fill.filledQty),
      [3, 2, 1],
    );
    const history = { candles: await persistedCandles("AXIS", 6, 172) };
    assert.equal(
      history.candles.reduce((sum, c) => sum + c.volume, 0),
      6,
    );
    console.log(
      "Partial fills, reserved funds, cancellation and persisted volume agree.",
    );
    const sellAt = (price, qty) =>
      api("/order", { ...order, price, qty, side: "SELL" }, seller);
    await sellAt(181, 2);
    await sellAt(182, 3);
    const sweep = { ...order, price: 182, qty: 5, side: "BUY" };
    const key = crypto.randomUUID();
    const before = async () =>
      Promise.all([
        api("/account", undefined, buyer),
        api("/account", undefined, seller),
        api("/depth/INR-AXIS"),
        api("/ledger", undefined, buyer),
      ]);
    const snapshot = await before();
    assert.equal(
      (
        await fetch(base + "/order/preview", {
          method: "POST",
          body: JSON.stringify(sweep),
          headers: { "Content-Type": "application/json" },
        })
      ).status,
      401,
    );
    const [estimate] = await terminal("buy AXIS 5 182", buyer);
    assert.equal(estimate.total, 908);
    assert.equal(estimate.filledQty, 5);
    assert.deepEqual(await before(), snapshot);
    const replies = await Promise.all(
      Array.from({ length: 12 }, () => api("/order", sweep, buyer, key)),
    );
    const first = replies[0].data;
    const check = await terminal("verify", buyer);
    assert.equal(check.length, 3);
    assert.ok(check.every((row) => row.matched));
    const [bar] = await terminal("chart AXIS 1h");
    assert.ok(bar.volume > 0);
    assert.ok((await terminal("tape AXIS")).length);
    assert.equal(
      (await terminal("timeline " + first.orderId, buyer))[0].value,
      908,
    );
    for (const reply of replies) assert.deepEqual(reply.data, first);
    assert.equal(first.status, "FILLED");
    assert.equal(first.averagePrice, 181.6);
    assert.equal(first.total, 908);
    assert.equal(first.fills.length, 2);
    const multi = await api(
      "/order/" + first.orderId + "/timeline",
      undefined,
      buyer,
    );
    assert.equal(multi.events.length, 1);
    assert.equal(multi.events[0].units, 5);
    assert.equal(multi.events[0].value, 908);
    assert.equal(multi.events[0].executions, 2);
    await controls?.receiver?.verifyRetries(base);
    const conflicting = await fetch(base + "/order", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + buyer,
        "Idempotency-Key": key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ...sweep, qty: 1 }),
    });
    assert.equal(conflicting.status, 409);
    const statuses = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        api("/balance", undefined, i % 2 ? buyer : seller),
      ),
    );
    for (const [index, status] of statuses.entries()) {
      assert.equal(status.data.INR.total, index % 2 ? 8060 : 11940);
      assert.equal(status.data.INR.locked, 0);
    }
    assert.equal(
      (await api("/order/" + first.orderId, undefined, buyer)).data.qty,
      5,
    );
    assert.deepEqual(
      (await api("/trades")).data.slice(-2).map((t) => [t.qty, t.price]),
      [
        [2, 181],
        [3, 182],
      ],
    );
    const view = (await api("/fills", undefined, seller)).data.at(-1);
    assert.equal(view.side, "SELL");
    assert.equal(view.askedQty, 3);
    assert.equal(view.role, "MAKER");
    assert.equal(view.takerId, undefined);
    const consoleView = (await terminal("fills", seller)).at(-1);
    assert.equal(consoleView.side, view.side);
    assert.equal(consoleView.orderId, view.orderId);
    assert.equal((await terminal("orders", buyer)).at(-1).averagePrice, 181.6);
    const pending = await sellAt(184.75, 4);
    const patch = await fetch(base + "/order/" + pending.data.orderId, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer " + seller,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ...order, side: "SELL", price: 183.25, qty: 3 }),
    });
    assert.ok(patch.ok);
    const market = await api(
      "/order",
      { ...order, type: "MARKET", price: 0, qty: 3, side: "BUY" },
      buyer,
    );
    assert.equal(market.data.total, 549.75);
    assert.equal(
      (await api("/balance", undefined, buyer)).data.INR.total,
      7510.25,
    );
    assert.equal(
      (await api("/orders?open=true", undefined, seller)).data.length,
      0,
    );
    assert.equal(
      (await api("/depth/INR-TATA")).orderbookToSend.lastTradedPrice,
      0,
    );
    await persistedCandles("AXIS", 14, 183.25);
    console.log(
      "Concurrent retries, maker views, price levels, replace and decimal settlement agree.",
    );

    const framesBeforeTata = axisFrames;
    const tata = {
      ...order,
      symbol: "INR/TATA",
      price: 80.15,
      qty: 7,
      side: "SELL",
      displayQty: 2,
    };
    const iceberg = await api("/order", tata, seller);
    assert.equal((await terminal("quote TATA"))[0].asks, 2);
    const stop = await api(
      "/order",
      {
        ...order,
        symbol: "INR/TATA",
        price: 81,
        qty: 4,
        side: "BUY",
        triggerPrice: 80,
      },
      buyer,
    );
    assert.equal(
      (await api("/balance", undefined, buyer)).data.INR.locked,
      324,
    );
    const third = await user();
    await api(
      "/order",
      {
        ...order,
        symbol: "INR/TATA",
        side: "BUY",
        price: 0,
        type: "MARKET",
        qty: 1,
      },
      third,
    );
    const stopResult = (
      await api("/order/" + stop.data.orderId, undefined, buyer)
    ).data;
    assert.equal(stopResult.status, "FILLED");
    assert.ok(stopResult.triggeredAt);
    const trigger = await api(
      "/order/" + stop.data.orderId + "/timeline",
      undefined,
      buyer,
    );
    assert.equal(trigger.events[0].triggered, true);
    assert.equal(trigger.events[1].triggered, false);
    assert.deepEqual((await api("/balance", undefined, buyer)).data.INR, {
      total: 7189.65,
      locked: 0,
    });
    assert.equal(
      (await api("/order/" + iceberg.data.orderId, undefined, seller)).data
        .filledQty,
      5,
    );
    assert.equal(
      (await api("/depth/INR-AXIS")).orderbookToSend.lastTradedPrice,
      183.25,
    );
    assert.equal((await api("/depth/INR-TATA")).orderbookToSend.asks[0].qty, 1);
    assert.equal((await terminal("orders", buyer)).at(-1).market, "TATA");
    await persistedCandles("TATA", 5, 80.15);
    assert.equal(
      axisFrames,
      framesBeforeTata,
      "Unrelated symbol sent a depth frame",
    );
    assert.equal((await fetch(base + "/account")).status, 401);
    const { data: account } = await api("/account", undefined, buyer);
    assert.equal((await fetch(base + "/performance")).status, 401);
    const response = await fetch(base + "/performance?userId=ignored", {
      headers: { Authorization: "Bearer " + buyer },
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    const { data: analytics } = await response.json();
    assert.equal(analytics.summary.cash, account.balances.INR.total);
    assert.equal(analytics.summary.fillCount, account.fills.length);
    assert.equal(analytics.summary.sweepCost, 3);
    assert.equal(analytics.summary.winRate, null);
    assert.deepEqual(
      analytics.journal.map((r) => r.id),
      account.fills.map((f) => f.id).reverse(),
    );
    assert.ok(
      analytics.journal.every(
        (f) =>
          f.side === "BUY" && account.orders.some((o) => o.id === f.orderId),
      ),
    );
    assert.doesNotMatch(
      JSON.stringify(analytics),
      /userId|makerId|takerId|requestKey|takerOrderId|makerOrderId/,
    );
    const other = await terminal("journal", seller);
    assert.ok(
      other.length &&
        other.every(
          (f) =>
            f.side === "SELL" &&
            !account.orders.some((o) => o.id === f.orderId),
        ),
    );
    assert.deepEqual(await terminal("positions", buyer), analytics.holdings);
    assert.deepEqual(await terminal("performance", buyer), [analytics.summary]);
    assert.deepEqual(await terminal("equity", buyer), analytics.curve);
    console.log(
      "Portfolio report, private execution history, CLI and wallet agree.",
    );
    for (const [path, field] of [
      ["/balance", "balances"],
      ["/orders", "orders"],
      ["/fills", "fills"],
    ]) {
      assert.deepEqual(
        account[field],
        (await api(path, undefined, buyer)).data,
      );
    }
    const tape = (await api("/trades?market=AXIS")).data;
    assert.deepEqual(
      (await api("/trades?market=AXIS&limit=2")).data,
      tape.slice(-2),
    );
    assert.deepEqual(
      (await api("/trades?market=TATA&limit=1")).data,
      (await api("/trades?market=TATA")).data.slice(-1),
    );
    for (const invalid of ["0", "-1", "2.1", "1001", "bad", "1&limit=2"]) {
      assert.equal(
        (await fetch(base + "/trades?limit=" + invalid)).status,
        400,
      );
    }
    // Compare SQL candles against an independent aggregation of the public tape.
    for (const [interval, seconds] of [
      ["1m", 60],
      ["1h", 3600],
      ["1d", 86400],
      ["1w", 604800],
    ]) {
      const expected = new Map();
      for (const { price, qty, createdAt } of tape) {
        const timestamp =
          Math.floor(Date.parse(createdAt) / (1000 * seconds)) * seconds;
        const c = expected.get(timestamp) ?? {
          timestamp,
          open: price,
          high: price,
          low: price,
          close: price,
          volume: 0,
        };
        c.high = Math.max(c.high, price);
        c.low = Math.min(c.low, price);
        c.close = price;
        c.volume += qty;
        expected.set(timestamp, c);
      }
      assert.deepEqual(
        (await api("/klines?market=AXIS&interval=" + interval)).candles,
        [...expected.values()],
      );
    }
    console.log(
      "Account snapshot, tape limits, symbol filtering and four OHLCV intervals agree.",
    );
    console.log(
      "TATA stop-limit, iceberg display, settlement, console and persisted fills agree.",
    );
    if (controls) {
      const { verifyRecovery } = await import("./verify-recovery.mjs");
      await verifyRecovery({
        controls,
        base,
        api,
        buyer,
        seller,
        order,
        sweep,
        key,
        first,
      });
    }
  } finally {
    ws.close();
  }
}
