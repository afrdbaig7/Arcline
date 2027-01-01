import {
  quote,
  symbols,
  type Receipt,
  type Symbol,
  type Ticket,
} from "./index";
import type { ClientOrderBook, Order } from "@repo/common/common";

// The simulation sets reservation prices. Only actual matches determine the tape.
export const scenarios = {
  normal: {
    name: "Normal day",
    detail: "Two-sided quotes and small trades around a drifting reference.",
  },
  volatile: {
    name: "High volatility",
    detail: "Larger price moves, wider spreads and heavier retail flow.",
  },
  crash: {
    name: "Flash crash",
    detail: "A sell wave hits thinning bids one third of the way through.",
  },
  shortage: {
    name: "Liquidity shortage",
    detail: "The maker withdraws most depth, then restores the book.",
  },
  block: {
    name: "Large order",
    detail: "An institution works a 300-unit buy in smaller slices.",
  },
  recovery: {
    name: "Sudden recovery",
    detail:
      "The market opens under pressure and rebounds on a burst of buying.",
  },
} as const;
export const participants = {
  maker: "Market maker",
  retail: "Retail",
  institution: "Institution",
  momentum: "Momentum",
  reversion: "Mean reversion",
} as const;
export type Scenario = keyof typeof scenarios;
export type Agent = keyof typeof participants;
export const agents = Object.keys(participants) as Agent[];
export const presets = Object.keys(scenarios) as Scenario[];
export type Settings = {
  scenario: Scenario;
  seed: number;
  steps: number;
  size: number;
  enabled: Agent[];
};
export const defaults: Settings = {
  scenario: "normal",
  seed: 42,
  steps: 90,
  size: 20,
  enabled: [...agents],
};
export function configuration(options: Partial<Settings> = {}): Settings {
  const c = { ...defaults, ...options };
  if (!presets.includes(c.scenario))
    throw Error("Choose a scenario from " + presets.join(", ") + ".");
  for (const [field, min, max] of [
    ["seed", 1, 2147483647],
    ["steps", 24, 480],
    ["size", 5, 40],
  ] as const) {
    if (!Number.isInteger(c[field]) || c[field] < min || c[field] > max)
      throw Error(
        field + " must be a whole number from " + min + " to " + max + ".",
      );
  }
  if (
    !Array.isArray(c.enabled) ||
    !c.enabled.length ||
    !c.enabled.every((a) => agents.includes(a)) ||
    new Set(c.enabled).size !== c.enabled.length
  )
    throw Error("Choose distinct simulation agents.");
  return { ...c, enabled: [...c.enabled] };
}

export interface Venue {
  advance(step: number): void;
  book(asset: Symbol): Promise<ClientOrderBook>;
  quotes(asset: Symbol): Promise<Order[]>;
  cancel(asset: Symbol, id: string): Promise<void>;
  place(asset: Symbol, agent: Agent, ticket: Ticket): Promise<Receipt>;
}
type Activity = {
  orders: number;
  filled: number;
  rejected: number;
  last: string;
};
function activity(): Record<Agent, Activity> {
  const init = () => ({ orders: 0, filled: 0, rejected: 0, last: "Watching" });
  return {
    maker: init(),
    retail: init(),
    institution: init(),
    momentum: init(),
    reversion: init(),
  };
}
function initial() {
  return {
    origin: 0,
    fair: 0,
    closes: [] as number[],
    stats: activity(),
    block: 0,
    units: 0,
    fills: 0,
    withdrawals: 0,
  };
}
export type Report = {
  asset: Symbol;
  phase: string;
  step: number;
  start: number;
  reference: number;
  last: number | null;
  move: number | null;
  spread: number | null;
  bids: number;
  asks: number;
  units: number;
  fills: number;
  withdrawals: number;
  block: number;
  stats: Record<Agent, Activity>;
};
export type Frame = Record<Symbol, Report>;
const asPaise = (rupees: number) => Math.round(rupees * 100);
const clamp = (n: number, lower: number, upper: number) =>
  Math.min(upper, Math.max(lower, n));

// Fixed integer PRNG. IDs and wall-clock times never influence strategy decisions.
function stream(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
function regime(scenario: Scenario, p: number) {
  const crash = scenario === "crash",
    recovery = scenario === "recovery";
  const thin = scenario === "shortage" && p >= 0.25 && p < 0.78;
  const panic = crash && p >= 0.33 && p < 0.49;
  const rebound = recovery && p >= 0.43 && p < 0.61;
  const volatile = scenario === "volatile";
  const offset = crash
    ? -0.18 * clamp((p - 0.33) / 0.1, 0, 1) +
      0.07 * clamp((p - 0.5) / 0.5, 0, 1)
    : recovery
      ? -0.13 * clamp(p / 0.22, 0, 1) + 0.14 * clamp((p - 0.43) / 0.12, 0, 1)
      : 0;
  const phase = thin
    ? "Depth withdrawn"
    : panic
      ? "Sell wave"
      : rebound
        ? "Buying surge"
        : volatile
          ? "Wide swings"
          : recovery && p < 0.43
            ? "Under pressure"
            : crash && p >= 0.49
              ? "Stabilizing"
              : scenario === "block" && p >= 0.15 && p < 0.85
                ? "Slicing order"
                : p < 0.15
                  ? "Opening"
                  : "Two-sided flow";
  return { phase, offset, thin, panic, rebound, volatile };
}

export class Simulation {
  readonly settings: Settings;
  private states = { AXIS: initial(), TATA: initial() };
  private random: Record<Symbol, () => number>;
  private busy = false;
  private failed = false;
  private index = 0;
  constructor(
    private venue: Venue,
    settings: Partial<Settings> = {},
  ) {
    this.settings = configuration(settings);
    this.random = {
      AXIS: stream(this.settings.seed),
      TATA: stream(this.settings.seed ^ 0x6db4f19c),
    };
  }
  get done() {
    return this.index >= this.settings.steps;
  }
  get step() {
    return this.index;
  }
  async next(): Promise<Frame> {
    if (this.busy) throw Error("A tick is already running.");
    if (this.failed)
      throw Error("The run stopped after a venue error. Reset to continue.");
    if (this.done) throw Error("Simulation completed.");
    this.busy = true;
    try {
      this.index++;
      this.venue.advance(this.index);
      const AXIS = await this.trade(symbols[0]);
      const TATA = await this.trade(symbols[1]);
      return { AXIS, TATA };
    } catch (error) {
      this.failed = true;
      throw error;
    } finally {
      this.busy = false;
    }
  }
  private async trade(asset: Symbol): Promise<Report> {
    const { steps, scenario, size, enabled } = this.settings;
    const state = this.states[asset],
      stats = state.stats,
      random = this.random[asset],
      step = this.index;
    const p = (step - 1) / (steps - 1);
    const env = regime(scenario, p);
    const before = await this.venue.book(asset);
    if (!state.origin) {
      state.origin =
        asPaise(before.lastTradedPrice) || (asset === "AXIS" ? 18145 : 8055);
      state.fair = state.origin;
    }
    const { origin, closes } = state;
    const previous = asPaise(before.lastTradedPrice) || origin;
    const shock = env.volatile ? 0.024 : 0.0024;
    // A mean-reverting random reference, plus temporary scenario shocks.
    state.fair = Math.round(
      state.fair +
        0.1 * (origin - state.fair) +
        (random() * 2 - 1) * origin * shock,
    );
    const pressure =
      scenario === "block" ? (state.block / 300) * 0.018 * origin : 0;
    const fair = Math.round(state.fair + origin * env.offset + pressure);
    const gap = Math.max(
      2,
      Math.round(
        origin *
          (env.thin ? 0.007 : env.volatile || env.panic ? 0.0015 : 0.00035),
      ),
    );
    const depth = env.thin ? 1 : env.panic ? 2 : 4;
    const scale = env.thin ? 0.12 : env.panic ? 0.4 : env.volatile ? 0.72 : 1;
    const symbol = asset === "AXIS" ? "INR/AXIS" : "INR/TATA";
    const venue = this.venue;
    const submit = async (
      agent: Agent,
      side: "BUY" | "SELL",
      qty: number,
      limit?: number,
    ) => {
      const a = stats[agent];
      a.orders++;
      const ticket: Ticket = {
        market: "SPOT",
        symbol,
        qty,
        side,
        price: (limit ?? 0) / 100,
        type: limit ? "LIMIT" : "MARKET",
        timeInForce: limit ? "POST_ONLY" : "IOC",
      };
      try {
        const result = await venue.place(asset, agent, ticket);
        if (agent !== "maker") {
          state.units += result.filledQty;
          state.fills += result.fills.length;
          a.filled += result.filledQty;
          a.last =
            (side === "BUY" ? "Buy " : "Sell ") + result.filledQty + "/" + qty;
        }
        return result.filledQty;
      } catch (e) {
        // Only expected business rejections are recoverable. Transport and
        // integrity failures halt the run instead of retrying an unknown fill.
        if (
          !(e instanceof Error) ||
          ![
            "Post-only order would trade",
            "Insufficient available balance",
            "No executable quantity",
            "Insufficient liquidity",
          ].includes(e.message)
        )
          throw e;
        a.rejected++;
        a.last = e.message;
        return 0;
      }
    };

    // Own quotes only. A user order at the same price keeps its place in the FIFO.
    const targets = new Map<
      string,
      { side: "BUY" | "SELL"; price: number; qty: number }
    >();
    if (enabled.includes("maker")) {
      for (const sign of [-1, 1]) {
        const side = sign < 0 ? "BUY" : "SELL";
        for (let i = 0; i < depth; i++) {
          const price = fair + sign * gap * (1 + 2 * i);
          const qty = Math.max(1, Math.round(size * scale * (1 + i * 0.35)));
          targets.set(side + price, { side, price, qty });
        }
      }
    }
    const orders = await venue.quotes(asset);
    for (const o of orders) {
      const key = o.side + asPaise(o.price),
        target = targets.get(key);
      if (
        target &&
        o.qty - o.filledQty >= target.qty * 0.7 &&
        o.qty <= target.qty
      ) {
        targets.delete(key);
        continue;
      }
      await venue.cancel(asset, o.id);
      state.withdrawals++;
    }
    for (const { side, qty, price } of targets.values())
      await submit("maker", side, qty, price);
    stats.maker.last = enabled.includes("maker")
      ? depth + " levels / side"
      : "Off";

    const sweep = (agent: Agent, direction: number, qty: number) =>
      submit(agent, direction > 0 ? "BUY" : "SELL", qty);
    const flow = random(),
      amount = random();
    if (enabled.includes("retail")) {
      const bias = env.panic ? 0.06 : env.rebound ? 0.95 : 0.5;
      await sweep(
        "retail",
        flow < bias ? 1 : -1,
        1 + Math.floor(amount * (env.volatile ? 9 : 5)),
      );
    }
    if (enabled.includes("institution")) {
      if (scenario === "block") {
        // Track the cumulative schedule using executed units, carrying unfilled
        // quantities forward. A final slice cannot exceed the parent quantity.
        const due =
          Math.floor(300 * clamp((p - 0.15) / 0.68, 0, 1)) - state.block;
        if (due > 0)
          state.block += await sweep("institution", 1, Math.min(36, due));
        else
          stats.institution.last =
            state.block === 300 ? "Completed" : "Scheduled";
      } else if (env.panic || env.rebound || step % 6 === 0) {
        const side = env.panic
          ? -1
          : env.rebound
            ? 1
            : Math.floor((step - 1) / 24) % 2
              ? -1
              : 1;
        await sweep(
          "institution",
          side,
          env.panic || env.rebound
            ? Math.max(2, Math.ceil(180 / (steps * 0.16)))
            : 6,
        );
      }
    }
    const trend = previous - (closes.at(-4) ?? origin);
    if (enabled.includes("momentum")) {
      if (closes.length >= 4 && Math.abs(trend) >= origin * 0.002)
        await sweep("momentum", Math.sign(trend), 2);
      else stats.momentum.last = "Waiting for trend";
    }
    if (enabled.includes("reversion")) {
      const deviation = previous - origin;
      if (Math.abs(deviation) >= origin * 0.004)
        await sweep("reversion", -Math.sign(deviation), 2);
      else stats.reversion.last = "Near reference";
    }
    const book = await venue.book(asset);
    const { last, bids, asks, spread } = quote(asset, book);
    closes.push(last ? asPaise(last) : previous);
    return {
      asset,
      phase: env.phase,
      step,
      start: origin / 100,
      reference: fair / 100,
      last,
      spread,
      bids,
      asks,
      move: last
        ? +(((asPaise(last) - origin) / origin) * 100).toFixed(2)
        : null,
      units: state.units,
      fills: state.fills,
      withdrawals: state.withdrawals,
      block: state.block,
      stats: structuredClone(stats),
    };
  }
}
