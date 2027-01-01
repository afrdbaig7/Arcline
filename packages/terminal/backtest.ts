import { symbols, type Symbol } from "./index";
import { configuration, type Settings } from "./simulation";
import { experiment } from "./sandbox";

const rules = ["Hold", "Momentum", "Mean reversion"] as const;
type Rule = (typeof rules)[number];
type Signal = { signalTick: number; side: "BUY" | "SELL"; reference: number };
type Attempt = Signal & {
  tick: number;
  requested: number;
  filled: number;
  averagePrice: number | null;
  status: string;
};

// Recreate the whole venue for each rule. A strategy can move its own book,
// but cannot affect any other run or use an authenticated account.
async function trial(
  rule: Rule,
  settings: Settings,
  asset: Symbol,
  checkpoint?: () => Promise<void>,
) {
  const { market, simulation } = experiment(settings, Date.UTC(2026, 0, 1));
  const attempts: Attempt[] = [];
  const closes: number[] = [];
  let pending: Signal | undefined;
  const qty = 20;
  for (let tick = 1; tick <= settings.steps; tick++) {
    if (checkpoint && tick % 16 === 1) await checkpoint();
    const frame = await simulation.next();
    // Only the previous tick may supply an instruction. Submit it to actual
    // next-tick liquidity, including partial fills and IOC cancellations.
    if (pending) {
      const order = { ...pending, tick, requested: qty };
      try {
        const result = await market.submit(
          {
            market: "SPOT",
            symbol: asset === "AXIS" ? "INR/AXIS" : "INR/TATA",
            type: "MARKET",
            timeInForce: "IOC",
            price: 0,
            qty,
            side: pending.side,
          },
          "test-" + tick,
        );
        attempts.push({
          ...order,
          filled: result.filledQty,
          averagePrice: result.averagePrice,
          status: result.status,
        });
      } catch (e) {
        if (
          !(e instanceof Error) ||
          ![
            "Insufficient available balance",
            "No executable quantity",
            "Insufficient liquidity",
          ].includes(e.message)
        )
          throw e;
        attempts.push({
          ...order,
          filled: 0,
          averagePrice: null,
          status: e.message,
        });
      }
      pending = undefined;
    }
    // Observe the tape after the order, including the rule's own price impact.
    const last =
      attempts.at(-1)?.tick === tick
        ? (await market.book(asset)).lastTradedPrice
        : frame[asset].last;
    if (!last) continue;
    closes.push(Math.round(last * 100));
    if (
      rule === "Hold" ||
      tick % 5 ||
      closes.length < 10 ||
      tick === settings.steps
    )
      continue;
    const drift =
      closes.at(-1)! * 10 - closes.slice(-10).reduce((a, b) => a + b, 0);
    if (!drift) continue;
    const buy = rule === "Momentum" ? drift > 0 : drift < 0;
    pending = { signalTick: tick, side: buy ? "BUY" : "SELL", reference: last };
  }
  const { summary, holdings, curve, journal } = await market.performance();
  const requested = attempts.length * qty,
    filled = attempts.reduce((n, a) => n + a.filled, 0);
  return {
    rule,
    summary,
    holdings,
    curve,
    requested,
    filled,
    attempts,
    // An order ID is session-specific. Simulated timestamps and execution
    // order identify each fill within this deterministic report.
    executions: journal.map(
      ({ time, asset, side, qty, price, realized, sweepCost }) => ({
        time,
        asset,
        side,
        qty,
        price,
        realized,
        sweepCost,
      }),
    ),
  };
}
export async function compareStrategies(
  options: Partial<Settings> = {},
  asset: Symbol = "AXIS",
  checkpoint?: () => Promise<void>,
) {
  if (!symbols.includes(asset)) throw Error("Choose AXIS or TATA.");
  const settings = configuration(options);
  const results = [];
  for (const rule of rules)
    results.push(await trial(rule, settings, asset, checkpoint));
  return { asset, settings, results };
}
export type Comparison = Awaited<ReturnType<typeof compareStrategies>>;
