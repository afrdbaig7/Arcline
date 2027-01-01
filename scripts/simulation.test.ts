import { expect, test } from "bun:test";
import { run, symbols } from "../packages/terminal";
import { experiment, sandbox } from "../packages/terminal/sandbox";
import {
  Simulation,
  configuration,
  presets,
  type Frame,
  type Scenario,
  type Settings,
} from "../packages/terminal/simulation";
import { options } from "./sim-options";

const start = Date.UTC(2026, 0, 1);
async function sample(scenario: Scenario, changes: Partial<Settings> = {}) {
  const { simulation, market } = experiment({ scenario, ...changes }, start);
  const frames: Frame[] = [];
  while (!simulation.done) frames.push(await simulation.next());
  return { frames, market, simulation };
}
test("every scenario produces deterministic two-market reports and bounded orders", async () => {
  for (const preset of presets) {
    const a = await sample(preset, { steps: 36 }),
      b = await sample(preset, { steps: 36 });
    expect(a.frames).toEqual(b.frames);
    for (const s of symbols) {
      const reports = a.frames.map((f) => f[s]);
      expect(
        reports.every(
          (r) =>
            r.bids >= 0 && r.asks >= 0 && (r.spread === null || r.spread > 0),
        ),
      ).toBe(true);
      const last = reports.at(-1)!;
      expect(last.units).toBeGreaterThan(0);
      expect(last.stats.retail.orders).toBe(36);
      const depth = await a.market.book(s);
      expect(depth.asks.length).toBeLessThanOrEqual(4);
      expect(depth.bids.length).toBeLessThanOrEqual(4);
      expect((await a.market.book(s)).lastTradedPrice).toBe(last.last!);
      expect((await a.market.candles(s, "1m")).at(-1)!.timestamp).toBe(
        start / 1000 + 36 * 60,
      );
    }
    await expect(a.simulation.next()).rejects.toThrow("completed");
  }
  const a = await sample("normal", { steps: 24 }),
    b = await sample("normal", { steps: 24, seed: 43 });
  expect(a.frames.map((f) => f.AXIS.last)).not.toEqual(
    b.frames.map((f) => f.AXIS.last),
  );
});
test("a quote-only maker restores consumed levels, leaves user orders alone and never prints fictitious fills", async () => {
  const { simulation, market } = experiment(
    { enabled: ["maker"], size: 15 },
    start,
  );
  const original = await market.trades("AXIS");
  await simulation.next();
  const book = await market.book("AXIS");
  expect(book.asks).toHaveLength(4);
  expect(book.bids).toHaveLength(4);
  expect(book.asks[0]!.qty).toBe(15);
  expect(await market.trades("AXIS")).toEqual(original);
  const order = (await run(market, "buy AXIS 1 10 post", "low")).rows[0]!
    .orderId;
  const fill = await run(market, "buy AXIS 15 market", "take");
  expect(fill.rows[0]!.filledQty).toBe(15);
  expect((await market.book("AXIS")).asks).toHaveLength(3);
  await simulation.next();
  expect((await market.book("AXIS")).asks).toHaveLength(4);
  expect((await run(market, "orders open")).rows[0]!.id).toBe(order);
  expect((await run(market, "verify")).rows.every((r) => r.matched)).toBe(true);
  expect((await market.account()).balances.AXIS.total).toBe(1015);
  expect((await sandbox(start).account()).orders.length).toBe(0);
});
test("bots can fill manual limits and publish the correct maker events without a market maker", async () => {
  const { simulation, market } = experiment({ enabled: ["retail"] }, start);
  await run(market, "buy AXIS 10 150", "manual-bid");
  await run(market, "sell AXIS 10 195", "manual-ask");
  const first = await simulation.next();
  expect(first.AXIS.stats.maker.orders).toBe(0);
  const { fills } = await market.account();
  expect(fills).toHaveLength(1);
  expect(fills[0]!.role).toBe("MAKER");
  const events = await market.timeline(fills[0]!.orderId);
  expect(events.events[0]!.units).toBe(fills[0]!.filledQty);
  expect((await run(market, "verify")).rows.every((r) => r.matched)).toBe(true);
});
test("stress profiles affect observed trades and depth, with a recovery after the shock", async () => {
  const normal = await sample("normal"),
    volatile = await sample("volatile"),
    crash = await sample("crash"),
    rebound = await sample("recovery"),
    thin = await sample("shortage");
  for (const s of symbols) {
    const range = ({ frames }: typeof normal) =>
      Math.max(...frames.map((f) => f[s].last!)) -
      Math.min(...frames.map((f) => f[s].last!));
    expect(range(volatile)).toBeGreaterThan(4 * range(normal));
    expect(crash.frames[43]![s].move!).toBeLessThan(-14);
    expect(rebound.frames[34]![s].move!).toBeLessThan(-10);
    expect(rebound.frames[65]![s].move!).toBeGreaterThan(-3);
    const visible = (n: number) =>
      thin.frames[n]![s].bids + thin.frames[n]![s].asks;
    expect(visible(45)).toBeLessThan(visible(0) / 10);
    expect(visible(89)).toBeGreaterThan(10 * visible(45));
    const stats = crash.frames.at(-1)![s].stats;
    expect(stats.momentum.orders).toBeGreaterThan(0);
    expect(stats.reversion.orders).toBeGreaterThan(0);
    expect(stats.institution.filled).toBeGreaterThan(0);
  }
});
test("the block schedule tracks actual fills across many slices, never assumes liquidity", async () => {
  const { frames } = await sample("block");
  const empty = await sample("block", { enabled: ["institution"] });
  for (const s of symbols) {
    expect(frames[8]![s].block).toBe(0);
    expect(frames[45]![s].block).toBeGreaterThan(0);
    expect(frames[45]![s].block).toBeLessThan(300);
    expect(frames.at(-1)![s].block).toBe(300);
    expect(frames.at(-1)![s].stats.institution.orders).toBeGreaterThan(10);
    expect(empty.frames.at(-1)![s].block).toBe(0);
    expect(empty.frames.at(-1)![s].fills).toBe(0);
  }
});
test("configuration is bounded and disabled strategies cannot submit", async () => {
  for (const args of [
    ["bogus"],
    ["--size", "0"],
    ["--seed", "-3"],
    ["--steps", "481"],
    ["--agents", "maker,maker"],
    ["--agents", "bad"],
    ["--seed", "1", "--seed", "2"],
    ["--url", "https://invalid"],
  ])
    expect(() => options(args)).toThrow();
  expect(() => options(["--interval", "1"], true)).toThrow();
  expect(() => configuration({ enabled: [] })).toThrow();
  const { frames } = await sample("normal", {
    enabled: ["maker", "retail"],
    steps: 24,
  });
  expect(frames.at(-1)!.AXIS.stats.institution.orders).toBe(0);
  expect(frames.at(-1)!.AXIS.stats.reversion.orders).toBe(0);
});
test("ticks are serialized and cannot overlap", async () => {
  const { simulation } = experiment();
  const first = simulation.next();
  await expect(simulation.next()).rejects.toThrow("already running");
  await first;
  expect(simulation.step).toBe(1);
});

test("transport failure halts the run without silently replaying a partial tick", async () => {
  let requests = 0;
  const simulation = new Simulation({
    advance() {},
    book: async () => ({ bids: [], asks: [], lastTradedPrice: 0 }),
    quotes: async () => [],
    cancel: async () => {},
    place: async () => {
      requests++;
      throw Error("transport unavailable");
    },
  });
  await expect(simulation.next()).rejects.toThrow("transport unavailable");
  await expect(simulation.next()).rejects.toThrow("Reset");
  expect(requests).toBe(1);
});
test("a complete run at the duration limit retains solvent two-sided quotes", async () => {
  const { market, frames } = await sample("volatile", { size: 40, steps: 480 });
  for (const asset of symbols) {
    const last = frames.at(-1)![asset];
    expect(last.stats.maker.rejected).toBe(0);
    expect(last.bids).toBeGreaterThan(0);
    expect(last.asks).toBeGreaterThan(0);
  }
  expect((await run(market, "verify")).rows.every((row) => row.matched)).toBe(
    true,
  );
});
