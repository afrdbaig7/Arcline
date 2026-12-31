import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { rounds, quick, summary, group, report } from "./metrics.mjs";

async function measure(n, parallel, perform) {
  const times = new Float64Array(n);
  let next = 0;
  async function worker() {
    for (let i = next++; i < n; i = next++) {
      const t = performance.now();
      await perform(i);
      times[i] = performance.now() - t;
    }
  }
  const t = performance.now();
  await Promise.all(Array.from({ length: parallel }, worker));
  return { duration: performance.now() - t, times };
}

// The only caller is the private loopback launcher. No target URL or external
// credentials are accepted by the benchmark.
export async function benchmark(ports, services, root) {
  const base = "http://127.0.0.1:" + ports.api;
  const getOrPost = async (path, body, token) => {
    const r = await fetch(base + path, {
      method: body ? "POST" : "GET",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(path === "/order" ? { "Idempotency-Key": randomUUID() } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw Error(path + " returned HTTP " + r.status);
    return r.json();
  };
  const createUser = async () => {
    const credentials = {
      email: "bench-" + randomUUID() + "@example.invalid",
      password: randomUUID(),
    };
    await getOrPost("/signup", credentials);
    const { token } = await getOrPost("/signin", credentials);
    assert.equal(
      (await getOrPost("/balance", undefined, token)).data.INR.total,
      10000,
    );
    return token;
  };
  const sockets = [];
  const frames = { AXIS: 0, TATA: 0 };
  let last,
    totalBytes = 0;
  const price = (i) => 10 + (i % 8) / 100;
  let volume = 0,
    cost = 0;
  const common = { symbol: "INR/AXIS", market: "SPOT", qty: 1 };
  try {
    for (const symbol of ["AXIS", "TATA"]) {
      const ws = new WebSocket("ws://127.0.0.1:" + ports.ws);
      sockets.push(ws);
      ws.onmessage = (e) => {
        const parsed = JSON.parse(e.data);
        if (parsed.type === "order_book") {
          frames[symbol]++;
          totalBytes += Buffer.byteLength(e.data);
          if (symbol === "AXIS") last = parsed.data;
        }
      };
      await once(ws, "open", { signal: AbortSignal.timeout(5000) });
      ws.send(
        JSON.stringify({
          type: "SUBSCRIBE",
          payload: { symbol: "INR-" + symbol },
        }),
      );
    }
    const seller = await createUser(),
      buyer = await createUser();
    async function trade(n, parallel) {
      const sells = await measure(n, parallel, async (i) => {
        const { data } = await getOrPost(
          "/order",
          { ...common, type: "LIMIT", price: price(i), side: "SELL" },
          seller,
        );
        assert.equal(data.status, "OPEN");
        cost += Math.round(price(i) * 100);
      });
      let paid = 0;
      const buys = await measure(n, parallel, async () => {
        const { data } = await getOrPost(
          "/order",
          { ...common, type: "MARKET", price: 0, side: "BUY" },
          buyer,
        );
        assert.equal(data.status, "FILLED");
        assert.equal(data.fills.length, 1);
        paid += Math.round(data.total * 100);
      });
      assert.equal(
        paid,
        Array.from({ length: n }, (_, i) => 1000 + (i % 8)).reduce(
          (x, y) => x + y,
          0,
        ),
      );
      volume += n;
      return {
        post: summary(sells.times, sells.duration),
        take: summary(buys.times, buys.duration),
        both: summary(
          [...sells.times, ...buys.times],
          sells.duration + buys.duration,
        ),
      };
    }
    await trade(16, 2);
    const cases = [];
    for (const parallel of [1, 8]) {
      const trials = [];
      for (let i = 0; i < rounds; i++)
        trials.push(
          await trade(quick ? 16 : parallel === 1 ? 64 : 160, parallel),
        );
      cases.push(
        group(
          "Resting sell x" + parallel,
          trials.map((t) => t.post),
        ),
        group(
          "Market buy x" + parallel,
          trials.map((t) => t.take),
        ),
        group(
          "All orders x" + parallel,
          trials.map((t) => t.both),
        ),
      );
    }
    for (const [token, sign] of [
      [buyer, -1],
      [seller, 1],
    ]) {
      const { data: w } = await getOrPost("/balance", undefined, token);
      assert.deepEqual(w.INR, {
        total: (1000000 + sign * cost) / 100,
        locked: 0,
      });
      assert.deepEqual(w.AXIS, { total: 1000 - sign * volume, locked: 0 });
    }
    const finalDepth = (await getOrPost("/depth/INR-AXIS")).orderbookToSend;
    for (let i = 0; i < 40 && (!last || last.asks.length); i++) await wait(25);
    assert.ok(frames.AXIS > 0);
    assert.equal(frames.TATA, 0, "Cross-market WebSocket updates");
    assert.deepEqual(last, finalDepth);
    assert.equal(last.asks.length, 0);
    const history = async () => {
      const { candles } = await getOrPost("/klines?market=AXIS&interval=1h");
      assert.equal(
        candles.reduce((n, c) => n + c.volume, 0),
        volume,
      );
      assert.equal(candles.at(-1).close, 10.07);
    };
    await history();
    const reads = [];
    for (let i = 0; i < rounds; i++) {
      const block = await measure(quick ? 5 : 60, 1, history);
      reads.push(summary(block.times, block.duration));
    }
    cases.push(group("Hourly candles x1", reads));
    const start = performance.now();
    const audit = spawnSync("bun", ["apps/engine/audit.ts"], {
      cwd: root,
      env: { ...process.env, ...services },
      encoding: "utf8",
      timeout: 60000,
      windowsHide: true,
    });
    const auditMs = performance.now() - start;
    assert.equal(audit.status, 0, audit.stderr);
    const verified = JSON.parse(audit.stdout);
    assert.equal(verified.orders, volume * 2);
    assert.equal(verified.fills, volume);
    assert.equal(verified.sequence, String(volume * 2 + 2));
    assert.deepEqual(verified.depth.AXIS, finalDepth);
    const details = {
      orders: verified.orders,
      fills: volume,
      transfers: verified.transfers,
      sequence: verified.sequence,
      frames,
      totalBytes,
      auditMs,
      engineRuntime: spawnSync("bun", ["--version"], {
        encoding: "utf8",
        windowsHide: true,
      }).stdout.trim(),
    };
    console.log("Reconciled", JSON.stringify(details));
    report("exchange", cases, details);
  } finally {
    for (const ws of sockets) ws.close();
  }
}
