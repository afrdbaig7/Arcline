import { setTimeout as sleep } from "node:timers/promises";
import { connect, symbols, type Symbol } from "../packages/terminal";
import {
  Simulation,
  type Agent,
  scenarios,
} from "../packages/terminal/simulation";
import { options, usage } from "./sim-options";
import ports from "../packages/terminal/ports.json";

// Only the disposable local launcher starts this worker. Never use a user's
// environment token, configured service URL or persistent paper account.
const base = "http://127.0.0.1:" + ports.api;
async function post(path: string, body: unknown, token?: string) {
  const res = await fetch(base + path, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok)
    throw Error("Simulation setup failed at " + path + " (" + res.status + ")");
  return (await res.json()) as { token?: string };
}
async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help")) {
    console.log(usage);
    return;
  }
  const { settings, interval } = options(args, true);
  if (
    process.env.ARCLINE_SIM_WORKER !== "1" ||
    process.env.HTTP_PORT !== String(ports.api)
  )
    throw Error("Use bun run local:sim to start an isolated exchange.");
  const accounts = new Map<string, ReturnType<typeof connect>>();
  for (const asset of symbols) {
    for (const agent of settings.enabled) {
      const credentials = {
        email: "sim-" + agent + "-" + crypto.randomUUID() + "@example.invalid",
        password: crypto.randomUUID(),
      };
      await post("/signup", credentials);
      const { token } = await post("/signin", credentials);
      if (!token) throw Error("Simulation account missing.");
      await post("/balance", { amount: 500000 }, token);
      accounts.set(asset + agent, connect(base, token));
    }
  }
  const account = (s: Symbol, agent: Agent) => accounts.get(s + agent)!;
  const stream = new Simulation(
    {
      advance() {
        /* Exchange time comes from the journal. */
      },
      book: connect(base).book,
      quotes: (s) =>
        settings.enabled.includes("maker")
          ? account(s, "maker").working()
          : Promise.resolve([]),
      cancel: async (s, id) => {
        try {
          await account(s, "maker").cancel(id, crypto.randomUUID());
        } catch (e) {
          // A manual trade may have completed the quote after our open-orders read.
          if (!(e instanceof Error) || e.message !== "Order is no longer open")
            throw e;
        }
      },
      place: (s, a, t) => account(s, a).submit(t, crypto.randomUUID()),
    },
    settings,
  );
  console.log(
    "SIMULATED EXCHANGE • " +
      scenarios[settings.scenario].name +
      " • seed " +
      settings.seed,
  );
  while (!stream.done) {
    const frame = await stream.next();
    console.log(
      "Simulation tick " +
        stream.step +
        "/" +
        settings.steps +
        " · " +
        frame.AXIS.phase +
        " · " +
        symbols
          .map(
            (s) =>
              s +
              " " +
              (frame[s].last ?? "—") +
              " / " +
              frame[s].units +
              " units",
          )
          .join(" · "),
    );
    if (!stream.done) await sleep(interval);
  }
  console.log(
    "Simulation complete. Final book available until local:sim:stop.",
  );
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
