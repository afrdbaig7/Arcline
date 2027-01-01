import { compareStrategies } from "../packages/terminal/backtest";
import { instrument } from "../packages/terminal";
import { options } from "./sim-options";
const args = process.argv.slice(2);
if (args.includes("--help")) {
  console.log(
    "bun run backtest [AXIS|TATA] [scenario] [--seed N] [--steps N] [--size N] [--agents LIST] [--json] [--trace]",
  );
} else
  try {
    const asset = /^(axis|tata)$/i.test(args[0] ?? "")
      ? instrument(args.shift()!)
      : "AXIS";
    const { settings, json, trace } = options(args);
    const report = await compareStrategies(settings, asset);
    const rows = report.results.map(({ rule, summary, filled, requested }) => ({
      rule,
      profit: summary.profit,
      returnPct: summary.returnPct,
      maxDrawdown: summary.maxDrawdown,
      turnover: summary.turnover,
      sweepCost: summary.sweepCost,
      filled,
      requested,
    }));
    if (json)
      console.log(
        JSON.stringify(
          trace ? report : { asset, settings, results: rows },
          null,
          2,
        ),
      );
    else {
      console.log(
        "Synthetic paper comparison ·",
        asset,
        "·",
        settings.scenario,
        "· seed",
        settings.seed,
        "·",
        settings.steps,
        "ticks",
      );
      console.table(rows);
      if (trace)
        for (const result of report.results) {
          console.log(result.rule);
          console.table(result.attempts);
        }
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
