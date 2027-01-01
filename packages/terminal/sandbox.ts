import { Simulation, type Settings } from "./simulation";
import { SpotEngine } from "@repo/engine/engine";
import type {
  Candle,
  CreateOrder,
  LedgerPage,
  Order,
  TimelinePage,
} from "@repo/common/common";
import { symbols, type Market, type Ticket } from "./index";

// Sandbox sessions never open a network connection. Every price and execution
// below goes through the same matching code used by the exchange.
export function sandbox(start = Date.now()): Market {
  return session(start, false).market;
}

export function experiment(
  settings: Partial<Settings> = {},
  start = Date.now(),
) {
  const { market, venue } = session(start, true);
  return { market, simulation: new Simulation(venue, settings) };
}

function session(start: number, simulated: boolean) {
  const user = "visitor";
  let now = start,
    sequence = 0;
  const history = new Map<string, TimelinePage["events"]>();
  const lines: LedgerPage["entries"] = [];
  const engine = new SpotEngine({
    initialCash: 100000,
    now: () => new Date(now),
    transfer: (leg) => {
      const delta = (name: string) =>
        leg.destination === name
          ? leg.amount
          : leg.source === name
            ? -leg.amount
            : 0;
      const available = delta(user + ":available"),
        reserved = delta(user + ":reserved");
      if (!available && !reserved) return;
      lines.unshift({
        id: String(lines.length + 1),
        asset: leg.asset,
        reason: leg.reason,
        time: new Date(now).toISOString(),
        available,
        reserved,
        reference: leg.reference,
      });
    },
    publish: (event) => {
      if (event.type !== "create_order_fills_position") return;
      const { order, makerOrders = [], replaced, fills } = event.data;
      for (const o of [order, ...makerOrders, replaced]) {
        if (!o || o.userId !== user) continue;
        const executions = fills.filter(
          (f) => f.makerOrderId === o.id || f.takerOrderId === o.id,
        );
        const previous = history.get(o.id) ?? [];
        const triggered =
          Boolean(o.triggeredAt) && !previous.some((e) => e.triggered);
        previous.unshift({
          sequence: String(sequence),
          time: new Date(now).toISOString(),
          status: o.status,
          qty: o.qty,
          filled: o.filledQty,
          action:
            o === replaced
              ? "Replaced"
              : previous.length
                ? "Execution"
                : "Submitted",
          executions: executions.length,
          triggered,
          units: executions.reduce((s, f) => s + f.filledQty, 0),
          value:
            executions.reduce(
              (s, f) => s + Math.round(f.price * 100) * f.filledQty,
              0,
            ) / 100,
        });
        history.set(o.id, previous);
      }
    },
  });
  const make = (ticket: Ticket, id = user): CreateOrder => ({
    ...ticket,
    userId: id,
    orderId: crypto.randomUUID(),
    way: "MANUAL",
  });
  for (const s of symbols) {
    const axis = s === "AXIS",
      base = axis ? 18120 : 8030;
    const symbol = axis ? "INR/AXIS" : "INR/TATA";
    function seed(buy: boolean, price: number, qty: number, index: number) {
      engine.submit(
        make(
          {
            symbol,
            market: "SPOT",
            type: "LIMIT",
            side: buy ? "BUY" : "SELL",
            price: price / 100,
            qty,
          },
          (buy ? "bid" : "ask") + s + index,
        ),
      );
    }
    for (let i = 0; i < 80; i++) {
      now = start - (79 - i) * (simulated ? 60_000 : 3_600_000);
      const trend = (axis ? 1 : -1) * (i - 79) * 5;
      const offset = Math.round(
        94 * Math.sin(i * 0.4) + 44 * Math.sin(i * 1.9) + trend,
      );
      for (let k = 0; k < 3; k++) {
        const price = base + offset + Math.round(37 * Math.sin(i + k * 2));
        const qty = simulated
          ? 1 + ((i * 17 + k * 7) % 5)
          : 3 + ((i * 17 + k * 7) % 35);
        const first = (i + k) % 3 === 0;
        seed(first, price, qty, i);
        seed(!first, price, qty, i);
      }
    }
    now = start;
    if (simulated) continue;
    const mid = Math.round(engine.depth(s).lastTradedPrice * 100);
    for (let i = 0; i < 12; i++) {
      seed(true, mid - 5 - i * 10, 15 + ((i * 47) % 130), 200 + i);
      seed(false, mid + 5 + i * 10, 10 + ((i * 29) % 97), 200 + i);
    }
  }
  for (const [asset, balance] of Object.entries(engine.balance(user))) {
    lines.unshift({
      id: String(lines.length + 1),
      asset,
      reason: "OPENING",
      time: new Date(start).toISOString(),
      available: balance.total * (asset === "INR" ? 100 : 1),
      reserved: 0,
      reference: null,
    });
  }
  const submitted = new Set<string>();
  const cancelled = new Map<string, Order>();
  const market: Market = {
    book: async (s) => engine.depth(s),
    trades: async (s) => engine.trades(s, 80),
    candles: async (s, period) => {
      const seconds = { "1m": 60, "1h": 3600, "1d": 86400, "1w": 604800 }[
        period
      ];
      const bars = new Map<number, Candle>();
      for (const trade of engine.trades(s)) {
        const timestamp = (Math.floor(
          new Date(trade.createdAt).getTime() / 1000 / seconds,
        ) * seconds) as Candle["timestamp"];
        const { price, qty } = trade;
        const bar = bars.get(timestamp) ?? {
          timestamp,
          open: price,
          high: price,
          low: price,
          close: price,
          volume: 0,
        };
        bar.high = Math.max(price, bar.high);
        bar.low = Math.min(price, bar.low);
        bar.close = price;
        bar.volume += qty;
        bars.set(timestamp, bar);
      }
      return [...bars.values()];
    },
    performance: async () => engine.performance(user),
    account: async () => ({
      balances: engine.balance(user),
      orders: engine.orders(user).map((o) => ({ ...o })),
      fills: engine.fills(user),
    }),
    preview: async (t) => engine.preview(make(t)),
    submit: async (t, key) => {
      if (!simulated) now = Date.now();
      sequence++;
      if (cancelled.has(key)) throw Error("Key already used.");
      const receipt = engine.submit({ ...make(t), clientOrderId: key });
      submitted.add(key);
      return receipt;
    },
    cancel: async (id, key) => {
      if (submitted.has(key)) throw Error("Key already used.");
      const prior = cancelled.get(key);
      if (prior) {
        if (prior.id !== id) throw Error("Key already used.");
        return prior;
      }
      if (!simulated) now = Date.now();
      sequence++;
      const o = engine.cancel(user, id);
      cancelled.set(key, o);
      history.get(id)?.unshift({
        sequence: String(sequence),
        time: new Date(now).toISOString(),
        action: "Cancelled",
        qty: o.qty,
        filled: o.filledQty,
        status: o.status,
        units: 0,
        value: 0,
        executions: 0,
        triggered: false,
      });
      return o;
    },
    ledger: async (before) => {
      const offset = before ? lines.findIndex((l) => l.id === before) + 1 : 0;
      if (before && !offset) throw Error("Invalid ledger cursor.");
      const entries = lines.slice(offset, offset + 30);
      return {
        entries,
        next: offset + 30 < lines.length ? entries.at(-1)!.id : null,
      };
    },
    timeline: async (id) => {
      const events = history.get(id);
      if (!events) throw Error("Order not found.");
      return { events: [...events], next: null };
    },
    status: async () => {
      throw Error("Sandbox is offline. Switch to Exchange for service checks.");
    },
  };
  const active = { AXIS: new Set<string>(), TATA: new Set<string>() };
  const venue: import("./simulation").Venue = {
    advance(step) {
      now = start + step * 60_000;
      sequence++;
    },
    book: market.book,
    quotes: async (asset) => {
      const orders = [];
      for (const id of active[asset]) {
        const order = engine.order("maker-" + asset, id);
        if (["OPEN", "PARTIAL_FILLED"].includes(order.status))
          orders.push(order);
        else active[asset].delete(id);
      }
      return orders;
    },
    cancel: async (asset, id) => {
      engine.cancel("maker-" + asset, id);
      active[asset].delete(id);
    },
    place: async (asset, agent, ticket) => {
      const name = agent + "-" + asset;
      if (!engine.hasWallet(name)) engine.deposit(name, 500000);
      const receipt = engine.submit(make(ticket, name));
      if (agent === "maker") active[asset].add(receipt.orderId);
      return receipt;
    },
  };
  return { market, venue };
}
