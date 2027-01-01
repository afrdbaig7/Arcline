import {
  configuration,
  agents,
  presets,
  type Settings,
  type Scenario,
  type Agent,
} from "../packages/terminal/simulation";

export const usage = `Arcline • synthetic paper markets
  bun run simulate [scenario] [--json] [--trace]
  bun run local:sim [scenario] [--interval MS]
  Scenarios   ${presets.join("  ")}
  --seed N    integer 1–2147483647
  --steps N   24–480 ticks
  --size N    5–40 units at the first level
  --agents    comma-separated subset of ${agents.join(",")}
  --interval  500–30000 milliseconds between shared exchange ticks`;
export function options(args: string[], shared = false) {
  const partial: Partial<Settings> = {};
  const flags = new Set<string>();
  let interval = 2000;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]!;
    if (!flag.startsWith("--") && i === 0) {
      partial.scenario = flag as Scenario;
      continue;
    }
    if (flags.has(flag)) throw Error("Repeated option " + flag);
    flags.add(flag);
    if (!shared && (flag === "--json" || flag === "--trace")) continue;
    const value = args[++i];
    if (!value || value.startsWith("--"))
      throw Error("Expected a value for " + flag);
    if (flag === "--agents") partial.enabled = value.split(",") as Agent[];
    else if (!/^\d+$/.test(value))
      throw Error("Expected an integer after " + flag);
    else if (flag === "--steps") partial.steps = Number(value);
    else if (flag === "--size") partial.size = Number(value);
    else if (flag === "--seed") partial.seed = Number(value);
    else if (shared && flag === "--interval") interval = Number(value);
    else throw Error("Unknown option " + flag);
  }
  if (interval < 500 || interval > 30000)
    throw Error("Interval must be 500–30000 ms.");
  return {
    settings: configuration(partial),
    interval,
    json: flags.has("--json"),
    trace: flags.has("--trace"),
  };
}
