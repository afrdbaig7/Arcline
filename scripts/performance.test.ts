import { compareStrategies } from "../packages/terminal/backtest";
import { expect, test } from "bun:test";
import { SpotEngine } from "../apps/engine/spot";
import type { Candle, CreateOrder, OrderBookKey } from "../packages/common";
import { connect, indicators, run } from "../packages/terminal";
import { experiment, sandbox } from "../packages/terminal/sandbox";

function fixture(marked = true) {
  const engine = new SpotEngine({
    initialCash: 100000,
    now: () => new Date("2026-12-31T12:00:00Z"),
  });
  let order = 0;
  function submit(
    userId: string,
    side: "BUY" | "SELL",
    qty: number,
    price: number,
    asset: OrderBookKey = "AXIS",
  ) {
    const input: CreateOrder = {
      userId,
      orderId: String(++order),
      side,
      qty,
      price,
      market: "SPOT",
      symbol: asset === "AXIS" ? "INR/AXIS" : "INR/TATA",
      way: "MANUAL",
      type: "LIMIT",
    };
    return engine.submit(input);
  }
  function trade(price: number, asset: OrderBookKey = "AXIS") {
    submit("supplier", "SELL", 1, price, asset);
    submit("other", "BUY", 1, price, asset);
  }
  if (marked) {
    trade(100);
    trade(50, "TATA");
  }
  engine.balance("p");
  return { engine, submit, trade, read: () => engine.performance("p") };
}

test("wait for marks, value grant inventory and exclude trades before account opening", () => {
  const { trade, read } = fixture(false);
  expect(read().summary.equity).toBeNull();
  trade(100);
  expect(read().curve).toEqual([]);
  expect(read().summary.profit).toBeNull();
  expect(read().holdings[1]!.value).toBeNull();
  trade(50, "TATA");
  expect(read().summary).toMatchObject({
    equity: 250000,
    exposurePct: 60,
    largestWeightPct: 40,
    profit: 0,
    returnPct: 0,
    winRate: null,
  });
  expect(read().journal).toEqual([]);
  expect(fixture().read().curve).toHaveLength(1);
});

test("weighted cost, partial realization and reservations reconcile to wallet totals", () => {
  const { submit, read } = fixture();
  submit("supplier", "SELL", 100, 110);
  submit("p", "BUY", 100, 110);
  expect(read().holdings[0]).toMatchObject({
    qty: 1100,
    average: 100.9091,
    cost: 111000,
    mark: 110,
  });
  submit("p", "SELL", 100, 120);
  submit("bidder", "BUY", 100, 120);
  submit("p", "SELL", 5, 130);
  submit("p", "BUY", 3, 90);
  const r = read();
  expect(r.summary).toMatchObject({
    equity: 271000,
    cash: 101000,
    reservedCash: 270,
    availableCash: 100730,
    profit: 21000,
    returnPct: 8.4,
    realized: 1909.09,
    unrealized: 19090.91,
    winRate: 100,
    wins: 1,
    sellOrders: 1,
    turnover: 23000,
    fees: 0,
  });
  expect(r.holdings[0]).toMatchObject({
    qty: 1000,
    reserved: 5,
    cost: 100909.09,
    openingMark: 100,
    mark: 120,
  });
  expect(r.journal[0]).toMatchObject({
    side: "SELL",
    role: "MAKER",
    realized: 1909.09,
    sweepCost: null,
  });
  expect(r.journal[1]).toMatchObject({
    side: "BUY",
    role: "TAKER",
    realized: null,
  });
});
test("one exit sweeping several prices counts once and final liquidation leaves no cost", () => {
  const { read, submit } = fixture();
  submit("high", "BUY", 400, 101);
  submit("low", "BUY", 600, 99);
  submit("p", "SELL", 1000, 99);
  const r = read();
  expect(r.summary).toMatchObject({
    fillCount: 2,
    realized: -200,
    unrealized: 0,
    profit: -200,
    winRate: 0,
    sellOrders: 1,
    wins: 0,
    sweepCost: 1200,
    makerShare: 0,
  });
  expect(r.holdings[0]).toMatchObject({
    qty: 0,
    average: null,
    cost: 0,
    value: 0,
  });
  expect(r.journal.map((f) => f.sweepCost)).toEqual([1200, 0]);
});
test("deposits between matching timestamps preserve drawdown and compound the next return on new capital", () => {
  const { engine, read, trade } = fixture();
  trade(75);
  engine.deposit("p", 20000);
  expect(read().summary).toMatchObject({
    profit: -25000,
    equity: 245000,
    deposits: 20000,
    returnPct: -10,
    drawdown: 10,
  });
  trade(100);
  expect(read().summary).toMatchObject({
    profit: 0,
    equity: 270000,
    maxDrawdown: 10,
    returnPct: -0.8163,
    drawdown: 0.8163,
  });
  expect(read().curve.map((p) => p.equity)).toEqual([
    250000, 225000, 245000, 270000,
  ]);
});
test("imports rebase existing assets and exclude pre-import fills", () => {
  const { engine, submit } = fixture();
  submit("supplier", "SELL", 3, 102);
  submit("p", "BUY", 3, 102);
  const r = new SpotEngine({ snapshot: engine.snapshot() }).performance("p");
  expect(r.imported).toBe(true);
  expect(r.summary).toMatchObject({ equity: 252000, profit: 0, fillCount: 0 });
  expect(r.holdings[0]!.average).toBe(102);
});
test("private commands, multi-level sweep and duplicate submit report one execution per fill", async () => {
  const m = sandbox(),
    line = "buy AXIS 15 market";
  const before = await m.performance();
  await run(m, line);
  expect(await m.performance()).toEqual(before);
  await run(m, line, "same");
  await run(m, line, "same");
  const r = await m.performance();
  expect(r.summary).toMatchObject({
    sweepCost: 0.5,
    turnover: 2723,
    fillCount: 2,
    fees: 0,
    winRate: null,
  });
  for (const [cmd, rows] of Object.entries({
    positions: r.holdings,
    performance: [r.summary],
    equity: r.curve,
    journal: r.journal,
  })) {
    expect((await run(m, cmd)).rows).toEqual(rows);
    await expect(run(connect("http://127.0.0.1:1"), cmd)).rejects.toThrow(
      "Sign in",
    );
  }
});
test("long simulation preserves the opening and last point without exposing agent fills", async () => {
  const { simulation, market } = experiment(
    { steps: 300, scenario: "normal" },
    Date.UTC(2026, 0, 1),
  );
  const [first] = (await market.performance()).curve;
  while (!simulation.done) await simulation.next();
  const { summary, curve, journal } = await market.performance();
  expect(journal).toEqual([]);
  expect(curve[0]).toEqual(first);
  expect(curve.length).toBeLessThanOrEqual(502);
  expect(curve.at(-1)).toMatchObject({
    profit: summary.profit,
    equity: summary.equity,
    returnPct: summary.returnPct,
  });
  expect(summary.equity! - first!.equity).toBeCloseTo(summary.profit!, 2);
});

function series(closes: number[]) {
  return indicators(
    closes.map((close, i) => ({
      timestamp: (i * 60) as Candle["timestamp"],
      open: close,
      high: close,
      low: close,
      close,
      volume: 1,
    })),
  );
}
test("indicators warm up without lookahead and match a linear series", () => {
  const rows = series(Array.from({ length: 40 }, (_, i) => i + 1));
  expect(rows[13]!.rsi14).toBeNull();
  expect(rows[14]!.rsi14).toBe(100);
  expect(rows[18]!.bbMiddle).toBeNull();
  expect(rows[19]).toMatchObject({
    bbMiddle: 10.5,
    bbUpper: 22.032563,
    bbLower: -1.032563,
  });
  expect(rows[24]!.macd).toBeNull();
  expect(rows[25]!.macd).toBe(7);
  expect(rows[32]!.signal).toBeNull();
  expect(rows[33]).toMatchObject({ macd: 7, signal: 7, histogram: 0 });
  expect(series(rows.slice(0, 35).map((r) => r.close))).toEqual(
    rows.slice(0, 35),
  );
});
test("Wilder averages handle reversals, losses and neutral flat markets", () => {
  const rows = series([
    44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89,
    46.03, 45.61, 46.28, 46.28, 46,
  ]);
  expect(rows[14]!.rsi14).toBeCloseTo(70.464135, 5);
  expect(rows[15]!.rsi14).toBeCloseTo(66.249619, 5);
  expect(
    series(Array.from({ length: 20 }, (_, i) => 30 - i)).at(-1)!.rsi14,
  ).toBe(0);
  expect(series(Array(50).fill(123)).at(-1)).toMatchObject({
    rsi14: 50,
    bbUpper: 123,
    bbLower: 123,
    macd: 0,
    signal: 0,
    histogram: 0,
  });
});

test("backtests execute only on the next tick, reproduce partial fills and keep a passive control", async () => {
  const input = { scenario: "crash", seed: 42, steps: 90 } as const;
  const result = await compareStrategies(input);
  expect(await compareStrategies(input)).toEqual(result);
  const [hold, momentum, reversion] = result.results;
  expect(hold!.requested).toBe(0);
  expect(hold!.summary.fillCount).toBe(0);
  expect(momentum!.attempts[0]!.signalTick).toBe(10);
  expect(momentum!.attempts[0]!.side).not.toBe(reversion!.attempts[0]!.side);
  for (const trial of [momentum!, reversion!]) {
    expect(trial.attempts.every((a) => a.tick === a.signalTick + 1)).toBe(true);
    expect(trial.filled).toBeLessThan(trial.requested);
    expect(trial.filled).toBe(trial.executions.reduce((n, a) => n + a.qty, 0));
    expect(trial.summary.turnover).toBeCloseTo(
      trial.executions.reduce((n, a) => n + a.price * a.qty, 0),
      2,
    );
  }
  const { market, simulation } = experiment(input, Date.UTC(2026, 0, 1));
  while (!simulation.done) await simulation.next();
  expect(hold!.summary).toEqual((await market.performance()).summary);
});
test("TATA strategies respect restricted liquidity and bounded inputs", async () => {
  const { results } = await compareStrategies(
    { scenario: "shortage", seed: 19, steps: 40, size: 6 },
    "TATA",
  );
  expect(results[1]!.filled).toBeGreaterThan(0);
  expect(results[1]!.executions.every((f) => f.asset === "TATA")).toBe(true);
  await expect(compareStrategies({ steps: 700 })).rejects.toThrow("steps");
  await expect(
    compareStrategies({}, "INVALID" as OrderBookKey),
  ).rejects.toThrow("AXIS");
});
