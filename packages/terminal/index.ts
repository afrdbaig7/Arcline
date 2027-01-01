import { indicators } from "./indicators";
export { indicators, type StudyBar } from "./indicators";
import type { PerformanceReport } from "@repo/engine/engine";
export type { PerformanceReport };
import type {
  AccountFill,
  Balance,
  ClientOrderBook,
  CreateOrder,
  Order,
  Preview,
  OrderBookKey,
  Trade,
  Candle,
  LedgerPage,
  Health,
  TimelinePage,
} from "@repo/common/common";
export const symbols = ["AXIS", "TATA"] as const;
export const periods = ["1m", "1h", "1d", "1w"] as const;
export type Period = (typeof periods)[number];
export type Symbol = OrderBookKey;
export type Account = {
  balances: Balance[string];
  orders: Order[];
  fills: AccountFill[];
};
export type Ticket = Omit<
  CreateOrder,
  "userId" | "orderId" | "way" | "clientOrderId"
>;
export type Receipt = {
  orderId: string;
  status: string;
  filledQty: number;
  averagePrice: number | null;
  total: number;
  fills: AccountFill[];
};
export interface Market {
  book: (s: Symbol) => Promise<ClientOrderBook>;
  trades: (s: Symbol) => Promise<Trade[]>;
  candles: (s: Symbol, period: Period) => Promise<Candle[]>;
  account: () => Promise<Account>;
  performance: () => Promise<PerformanceReport>;
  ledger: (before?: string) => Promise<LedgerPage>;
  timeline: (id: string, before?: string) => Promise<TimelinePage>;
  status: () => Promise<Health>;
  preview: (order: Ticket) => Promise<Preview>;
  submit: (order: Ticket, key: string) => Promise<Receipt>;
  cancel: (id: string, key: string) => Promise<Order>;
}

export function connect(
  base: string,
  token?: string,
): Market & { working: () => Promise<Order[]> } {
  async function call<T>(
    path: string,
    auth = false,
    method = "GET",
    body?: unknown,
    key?: string,
  ): Promise<T> {
    if (auth && !token) throw Error("Sign in to the exchange or use Sandbox.");
    const res = await fetch(base.replace(/\/$/, "") + path, {
      method,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(7500),
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(auth ? { Authorization: "Bearer " + token } : {}),
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = (await res.json()) as T & { message?: string };
    if (!res.ok)
      throw Error(payload.message ?? "Exchange rejected the request");
    return payload;
  }
  async function data<T>(...args: Parameters<typeof call>) {
    return (await call<{ data: T }>(...args)).data;
  }
  return {
    working: () => data<Order[]>("/orders?open=true", true),
    book: async (s) =>
      (await call<{ orderbookToSend: ClientOrderBook }>("/depth/INR-" + s))
        .orderbookToSend,
    trades: (s) => data<Trade[]>("/trades?market=" + s + "&limit=80"),
    candles: async (s, p) =>
      (
        await call<{ candles: Candle[] }>(
          "/klines?market=" + s + "&interval=" + p,
        )
      ).candles,
    performance: () => data<PerformanceReport>("/performance", true),
    account: () => data<Account>("/account", true),
    ledger: (before) =>
      call(
        "/ledger" + (before ? "?before=" + encodeURIComponent(before) : ""),
        true,
      ),
    timeline: (id, before) =>
      call(
        "/order/" +
          encodeURIComponent(id) +
          "/timeline" +
          (before ? "?before=" + encodeURIComponent(before) : ""),
        true,
      ),
    status: () => call("/status"),
    preview: (t) => data<Preview>("/order/preview", true, "POST", t),
    submit: (t, key) =>
      data<Receipt>(
        t.replaceOrderId
          ? "/order/" + encodeURIComponent(t.replaceOrderId)
          : "/order",
        true,
        t.replaceOrderId ? "PATCH" : "POST",
        t,
        key,
      ),
    cancel: (id, key) =>
      data<Order>(
        "/order/" + encodeURIComponent(id),
        true,
        "DELETE",
        undefined,
        key,
      ),
  };
}
export function instrument(s?: string): Symbol {
  const value = s?.toUpperCase();
  if (value !== "AXIS" && value !== "TATA") throw Error("Use AXIS or TATA.");
  return value;
}
export function quote(symbol: Symbol, book: ClientOrderBook) {
  const bid = book.bids.at(-1)?.price ?? null,
    ask = book.asks[0]?.price ?? null;
  const sum = (levels: ClientOrderBook["bids"]) =>
    levels.reduce((s, l) => s + l.qty, 0);
  const bids = sum(book.bids),
    asks = sum(book.asks);
  return {
    symbol,
    last: book.lastTradedPrice || null,
    bid,
    ask,
    spread: ask && bid ? Math.round((ask - bid) * 100) / 100 : null,
    bids,
    asks,
    bidShare: bids + asks ? Math.round((bids / (bids + asks)) * 100) : null,
  };
}
type Edit = { kind: "order"; ticket: Ticket } | { kind: "cancel"; id: string };
const idPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function orderId(id?: string) {
  if (!id || !idPattern.test(id))
    throw Error("Supply the full order ID from orders.");
  return id;
}
function number(text: string | undefined, cash = false) {
  if (
    !text ||
    !(cash ? /^\d+(\.\d{1,2})?$/ : /^\d+$/).test(text) ||
    +text <= 0 ||
    +text > (cash ? 90_000_000_000 : 2147483647)
  )
    throw Error(
      cash
        ? "Use a positive INR price with up to two decimals."
        : "Enter a positive whole quantity.",
    );
  return +text;
}
export function mutation(line: string): Edit | null {
  const words = line.trim().split(/\s+/);
  let verb = words.shift()?.toLowerCase();
  if (verb === "cancel") {
    if (words.length !== 1) throw Error("Use cancel ORDER_ID");
    return { kind: "cancel", id: orderId(words[0]) };
  }
  const replacing = verb === "replace";
  const replaceOrderId = replacing ? orderId(words.shift()) : undefined;
  if (replacing) verb = words.shift()?.toLowerCase();
  if (verb !== "buy" && verb !== "sell") {
    if (replacing)
      throw Error("Use replace ORDER_ID buy|sell SYMBOL QTY PRICE");
    return null;
  }
  const symbol = instrument(words.shift()),
    qty = number(words.shift()),
    price = words.shift()?.toLowerCase();
  const market = price === "market";
  if (replacing && market) throw Error("Use a limit price when replacing.");
  const ticket: Ticket = {
    market: "SPOT",
    symbol: ("INR/" + symbol) as Ticket["symbol"],
    qty,
    price: market ? 0 : number(price?.replace(/^@/, ""), true),
    type: market ? "MARKET" : "LIMIT",
    side: verb === "buy" ? "BUY" : "SELL",
    ...(replaceOrderId ? { replaceOrderId } : {}),
  };
  while (words.length) {
    const option = words.shift()!.toLowerCase();
    if (option === "stop" && !ticket.triggerPrice)
      ticket.triggerPrice = number(words.shift(), true);
    else if (option === "show" && !ticket.displayQty)
      ticket.displayQty = number(words.shift());
    else if (
      !ticket.timeInForce &&
      ["ioc", "fok", "post", "gtc"].includes(option)
    )
      ticket.timeInForce =
        option === "post"
          ? "POST_ONLY"
          : (option.toUpperCase() as Ticket["timeInForce"]);
    else
      throw Error(
        "Unknown or repeated option. Use ioc, fok, post, stop PRICE or show QTY.",
      );
  }
  return { kind: "order", ticket };
}
export type Row = Record<string, unknown>;
export type Output = {
  title: string;
  rows: Row[];
  preview?: Preview;
  edit?: Edit;
};
export const commands = [
  ["markets", "Both books and visible liquidity"],
  ["quote AXIS", "Best prices, spread and imbalance"],
  ["depth TATA", "Bids and asks, best price first"],
  ["tape AXIS", "Most recent 80 trades"],
  ["chart AXIS 1h", "OHLCV, SMA, VWAP, RSI, MACD and Bollinger Bands"],
  ["funds", "Cash and inventory holds"],
  ["performance", "Equity, profit, drawdown and execution statistics"],
  ["positions", "Marked holdings and weighted average costs"],
  ["journal", "Private fill journal and realized profit"],
  ["equity", "Equity curve and deposit-adjusted returns"],
  ["portfolio", "Inventory marked to the last trade"],
  ["orders open", "Working orders. Omit open for all"],
  ["fills", "Private executions and roles"],
  ["verify", "Reconcile cash and inventory against all ledger pages"],
  ["ledger", "Wallet entries. Optional page cursor"],
  ["timeline ID", "Order events. Optional page cursor"],
  ["status", "Exchange and reconciliation checks"],
  ["buy AXIS 2 market", "Preview immediate execution"],
  ["sell TATA 5 84 post", "Rest without taking liquidity"],
  ["buy AXIS 5 190 stop 188", "Trigger a stop-limit"],
  ["sell AXIS 20 205 show 4", "Display in smaller slices"],
  ["replace ID buy AXIS 3 175", "Change an open limit"],
  ["cancel ID", "Release the remaining reservation"],
] as const;
export function depthRows(book: ClientOrderBook) {
  const bids = [...book.bids].reverse();
  return Array.from(
    { length: Math.max(bids.length, book.asks.length) },
    (_, i) => ({
      bidQty: bids[i]?.qty ?? null,
      bid: bids[i]?.price ?? null,
      ask: book.asks[i]?.price ?? null,
      askQty: book.asks[i]?.qty ?? null,
    }),
  );
}
export function accountRows(
  account: Account,
  view: string,
  open = false,
): Row[] {
  if (view === "orders")
    return account.orders
      .filter((o) => !open || ["OPEN", "PARTIAL_FILLED"].includes(o.status))
      .map(
        ({
          id,
          market,
          side,
          type,
          qty,
          price,
          status,
          filledQty,
          averagePrice,
          triggerPrice,
          displayQty,
        }) => ({
          id,
          market,
          side,
          type,
          qty,
          price,
          status,
          filledQty,
          averagePrice,
          triggerPrice,
          displayQty,
        }),
      );
  if (view === "fills")
    return account.fills.map(
      ({ id, asset, orderId, side, role, price, filledQty, createdAt }) => ({
        id,
        asset,
        side,
        role,
        price,
        filledQty,
        orderId,
        createdAt,
      }),
    );
  return Object.entries(account.balances).map(([asset, b]) => ({
    asset,
    available: +(b.total - b.locked).toFixed(2),
    reserved: b.locked,
    total: b.total,
  }));
}
export async function run(
  m: Market,
  line: string,
  key?: string,
): Promise<Output> {
  const edit = mutation(line);
  if (key && (!edit || !/^[-a-zA-Z0-9_.:]{1,128}$/.test(key)))
    throw Error("Use a unique request key with an order or cancellation.");
  if (edit?.kind === "order") {
    const t = edit.ticket;
    if (key) {
      const { fills, ...receipt } = await m.submit(t, key);
      return {
        title: "Order receipt",
        rows: [{ ...receipt, executions: fills.length }],
      };
    }
    const preview = await m.preview(t);
    const { levels, ...cost } = preview;
    return {
      title: "Order preview",
      edit,
      preview,
      rows: [
        {
          ...t,
          ...cost,
          levels: levels.map((l) => l.qty + " × " + l.price).join(", "),
        },
      ],
    };
  }
  if (edit?.kind === "cancel") {
    if (key) {
      const o = await m.cancel(edit.id, key);
      return {
        title: "Cancellation receipt",
        rows: [{ id: o.id, status: o.status, filledQty: o.filledQty }],
      };
    }
    const order = (await m.account()).orders.find((o) => o.id === edit.id);
    if (!order || !["OPEN", "PARTIAL_FILLED"].includes(order.status))
      throw Error("No matching open order.");
    return {
      title: "Cancel preview",
      edit,
      rows: [
        {
          id: order.id,
          side: order.side,
          market: order.market,
          remaining: order.qty - order.filledQty,
          price: order.price,
        },
      ],
    };
  }
  const [cmd = "", arg, extra, tail] = line.trim().split(/\s+/);
  const title = cmd.toLowerCase();
  if (tail) throw Error("Too many arguments.");
  if (["quote", "depth", "tape", "chart"].includes(title)) {
    const s = instrument(arg ?? "AXIS");
    if (extra && title !== "chart") throw Error("Use one symbol.");
    if (title === "quote") return { title, rows: [quote(s, await m.book(s))] };
    if (title === "depth") return { title, rows: depthRows(await m.book(s)) };
    if (title === "tape")
      return { title, rows: (await m.trades(s)).slice().reverse() };
    const period = (extra ?? "1h") as Period;
    if (!periods.includes(period))
      throw Error("Intervals are 1m, 1h, 1d and 1w.");
    return { title, rows: indicators(await m.candles(s, period)).slice(-80) };
  }
  if (title === "timeline" || title === "ledger") {
    if (title === "ledger" && extra) throw Error("Use ledger [cursor].");
    const page =
      title === "ledger"
        ? await m.ledger(arg)
        : await m.timeline(orderId(arg), extra);
    return {
      title: page.next ? title + " · next " + page.next : title,
      rows:
        "events" in page
          ? page.events
          : page.entries.map((entry) => {
              const unit = entry.asset === "INR" ? 100 : 1;
              return {
                ...entry,
                available: entry.available / unit,
                reserved: entry.reserved / unit,
              };
            }),
    };
  }
  if (extra || (arg && !(title === "orders" && arg === "open")))
    throw Error("Unexpected argument. Type help.");
  if (["performance", "positions", "journal", "equity"].includes(title)) {
    const r = await m.performance();
    return {
      title,
      rows:
        title === "performance"
          ? [r.summary]
          : title === "journal"
            ? r.journal
            : title === "equity"
              ? r.curve
              : r.holdings,
    };
  }
  if (title === "verify") return verifyWallet(m);
  if (title === "markets")
    return {
      title,
      rows: await Promise.all(
        symbols.map(async (s) => quote(s, await m.book(s))),
      ),
    };
  if (title === "status") {
    const h = await m.status();
    return {
      title,
      rows: Object.entries(h.services).map(([service, up]) => ({
        service,
        up,
        sequence: h.sequence,
        queue: h.queue,
      })),
    };
  }
  if (["orders", "fills", "funds", "portfolio"].includes(title)) {
    const acc = await m.account();
    const rows = accountRows(acc, title, !!arg);
    if (title === "portfolio")
      for (const row of rows) {
        const last =
          row.asset === "INR"
            ? 1
            : (await m.book(instrument(String(row.asset)))).lastTradedPrice;
        row.mark = last || null;
        row.value = last ? +(Number(row.total) * last).toFixed(2) : null;
      }
    return { title, rows };
  }
  if (title === "help" || title === "?")
    return {
      title: "Commands",
      rows: commands.map(([command, description]) => ({
        command,
        description,
      })),
    };
  throw Error("Unknown command. Type help.");
}
export function csv(rows: Row[]) {
  const fields = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
  const cell = (v: unknown) => {
    const raw = v instanceof Date ? v.toISOString() : String(v ?? "");
    const safe =
      typeof v === "string" && /^[\s]*[=+@-]/.test(raw) ? "'" + raw : raw;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return [
    fields.map(cell).join(","),
    ...rows.map((r) => fields.map((k) => cell(r[k])).join(",")),
  ].join("\r\n");
}

// Ledger movements are integer paise or units. Compare in those units before
// formatting and fence the read with the newest append-only entry.
async function verifyWallet(m: Market): Promise<Output> {
  await m.account(); // Initialize an unopened paper wallet before reading its journal.
  let page = await m.ledger();
  const newest = page.entries[0]?.id,
    seen = new Set<string>();
  const totals = new Map<string, { available: bigint; reserved: bigint }>();
  while (true) {
    for (const entry of page.entries) {
      if (seen.has(entry.id)) throw Error("Duplicate ledger entry.");
      if (
        !Number.isSafeInteger(entry.available) ||
        !Number.isSafeInteger(entry.reserved)
      )
        throw Error("Invalid movement amount.");
      seen.add(entry.id);
      const current = totals.get(entry.asset) ?? {
        available: 0n,
        reserved: 0n,
      };
      current.available += BigInt(entry.available);
      current.reserved += BigInt(entry.reserved);
      totals.set(entry.asset, current);
    }
    if (!page.next) break;
    if (!page.entries.length || page.next !== page.entries.at(-1)?.id)
      throw Error("Invalid ledger cursor.");
    page = await m.ledger(page.next);
  }
  const { balances } = await m.account();
  if ((await m.ledger()).entries[0]?.id !== newest)
    throw Error("Wallet changed during verification. Run verify again.");
  if ([...totals.keys()].some((asset) => !Object.hasOwn(balances, asset)))
    throw Error("Unrecognized asset in ledger.");
  return {
    title: "Wallet verification",
    rows: Object.entries(balances).map(([asset, w]) => {
      const scale = asset === "INR" ? 100 : 1;
      const { available, reserved } = totals.get(asset) ?? {
        available: 0n,
        reserved: 0n,
      };
      const total = Math.round(w.total * scale),
        held = Math.round(w.locked * scale);
      if (!Number.isSafeInteger(total) || !Number.isSafeInteger(held))
        throw Error("Balance outside supported range.");
      const matched =
        BigInt(total - held) === available && BigInt(held) === reserved;
      return {
        asset,
        matched,
        walletTotal: w.total,
        ledgerTotal: Number(available + reserved) / scale,
        walletHeld: w.locked,
        ledgerHeld: Number(reserved) / scale,
      };
    }),
  };
}
