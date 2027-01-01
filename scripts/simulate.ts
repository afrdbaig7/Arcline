import { experiment } from "../packages/terminal/sandbox";
import { symbols } from "../packages/terminal";
import { type Frame, scenarios } from "../packages/terminal/simulation";
import { options, usage } from "./sim-options";

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help")) {
    console.log(usage);
    return;
  }
  const { settings, json, trace } = options(args);
  const { simulation } = experiment(settings, Date.UTC(2026, 0, 1));
  const frames: Frame[] = [];
  while (!simulation.done) frames.push(await simulation.next());
  const summary = symbols.map((asset) => {
    const data = frames.map((f) => f[asset]);
    const last = data.at(-1)!;
    const prices = data.flatMap((f) => (f.last === null ? [] : [f.last]));
    const depths = data.map((f) => f.bids + f.asks);
    const spreads = data.flatMap((f) => (f.spread === null ? [] : [f.spread]));
    return {
      asset,
      start: last.start,
      last: last.last,
      low: prices.length ? Math.min(...prices) : null,
      high: prices.length ? Math.max(...prices) : null,
      move: last.move,
      units: last.units,
      fills: last.fills,
      minDepth: Math.min(...depths),
      widestSpread: spreads.length ? Math.max(...spreads) : null,
      block: last.block,
      rejections: Object.values(last.stats).reduce((n, a) => n + a.rejected, 0),
    };
  });
  if (json || trace)
    console.log(
      JSON.stringify({ settings, summary, ...(trace ? { frames } : {}) }),
    );
  else {
    console.log(
      "Arcline  /  SIMULATION ONLY  ·  " +
        scenarios[settings.scenario].name +
        "  ·  " +
        settings.steps +
        " ticks  ·  seed " +
        settings.seed,
    );
    console.table(summary);
    console.log("Agents   " + settings.enabled.join(" / "));
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
