import { analyze, type Opening } from "./performance";
export type { PerformanceReport } from "./performance";
import { OrderBook, StopBook } from "./book";
import { reservation, settlement, type Transfer } from "./ledger";
import type {
  Balance,
  CreateOrder,
  Preview,
  Order,
  OrderBookKey,
  Fill,
  AccountFill,
  ClientOrderBook,
  Trade,
  RedisDbQueueData,
} from "@repo/common/common";

type Asset = OrderBookKey;
type Wallet = Balance[string];
type Receipt = {
  orderId: string;
  status: Order["status"];
  filledQty: number;
  averagePrice: number | null;
  total: number;
  fills: AccountFill[];
};
type Retry = { fingerprint: string; receipt: Receipt };
export type Snapshot = {
  orders: Order[];
  fills: Fill[];
  balances: Balance;
  retries?: [string, Retry][];
  restingIds?: string[];
  last?: Partial<Record<Asset, number>>;
};
type Options = {
  initialCash?: number;
  now?: () => Date;
  id?: () => string;
  snapshot?: Snapshot;
  transfer?: (entry: Transfer) => void;
  publish?: (event: RedisDbQueueData) => void;
};
export class OrderError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
function check(ok: unknown, message: string, status = 400): asserts ok {
  if (!ok) throw new OrderError(message, status);
}
function exact(n: number) {
  check(
    Number.isSafeInteger(n) && Math.abs(n) <= 9_000_000_000_000,
    "Amount exceeds the supported range",
  );
  return n;
}
// Prices cross the API in rupees. Do arithmetic only in whole paise.
export function paise(price: number) {
  const n = exact(Math.round(price * 100));
  check(n >= 0 && n / 100 === price, "Use at most two decimal places for INR");
  return n;
}
const left = (o: Order) => o.qty - o.filledQty;
const active = (o: Order) =>
  o.status === "OPEN" || o.status === "PARTIAL_FILLED";
function append<T>(index: Map<string, T[]>, key: string, value: T) {
  const list = index.get(key);
  if (list) list.push(value);
  else index.set(key, [value]);
}
const waiting = (o: Order) => o.triggerPrice !== undefined && !o.triggeredAt;
function triggered(order: Order, price: number) {
  return (
    price > 0 &&
    (order.side === "BUY"
      ? price >= order.triggerPrice!
      : price <= order.triggerPrice!)
  );
}
function view(fill: Fill, order: Order): AccountFill {
  return {
    id: fill.id,
    asset: fill.asset,
    price: fill.price,
    createdAt: fill.createdAt,
    filledQty: fill.filledQty,
    askedQty: order.qty,
    orderId: order.id,
    side: order.side,
    role: fill.makerOrderId === order.id ? "MAKER" : "TAKER",
  };
}

export class SpotEngine {
  private readonly all = new Map<string, Order>();
  private readonly executions: Fill[] = [];
  private readonly value = new Map<string, number>();
  private readonly openings = new Map<string, Opening>();
  private readonly wallets = new Map<string, Wallet>();
  private readonly retries = new Map<string, Retry>();
  private readonly books = { AXIS: new OrderBook(), TATA: new OrderBook() };
  private readonly stops = { AXIS: new StopBook(), TATA: new StopBook() };
  private readonly orderIdsByUser = new Map<string, string[]>();
  private readonly fillsByUser = new Map<string, Fill[]>();
  private readonly fillsByAsset: Record<Asset, Fill[]> = { AXIS: [], TATA: [] };
  private readonly last = { AXIS: 0, TATA: 0 };
  constructor(private readonly options: Options = {}) {
    const snap = options.snapshot && structuredClone(options.snapshot);
    if (!snap) return;
    for (const [user, balances] of Object.entries(snap.balances)) {
      const wallet = this.wallet(user);
      wallet.INR.total = paise(balances.INR.total);
      wallet.AXIS.total = balances.AXIS.total;
      wallet.TATA.total = balances.TATA?.total ?? 1000;
    }
    for (const order of snap.orders) {
      this.trackOrder(order);
      if (active(order) && waiting(order)) this.stops[order.market].add(order);
    }
    for (const id of snap.restingIds ?? this.all.keys()) {
      const o = this.all.get(id)!;
      if (active(o) && !waiting(o)) this.books[o.market].add(o);
    }
    for (const f of snap.fills) {
      this.trackFill(f);
      this.last[f.asset] = f.price;
      for (const id of [f.makerOrderId, f.takerOrderId])
        this.value.set(
          id,
          exact((this.value.get(id) ?? 0) + paise(f.price) * f.filledQty),
        );
    }
    Object.assign(this.last, snap.last);
    // The durable journal replays from its genesis balances. Earlier inventory
    // from an imported snapshot becomes a new performance baseline.
    for (const [user, w] of this.wallets) this.recordOpening(user, w, true);

    for (const [key, entry] of snap.retries ?? []) this.retries.set(key, entry);
    for (const o of this.all.values())
      if (active(o)) this.reserve(o, left(o), false);
  }
  private trackOrder(order: Order) {
    // Activating a stop replaces the object while preserving its original slot.
    if (!this.all.has(order.id))
      append(this.orderIdsByUser, order.userId, order.id);
    this.all.set(order.id, order);
  }
  private trackFill(fill: Fill) {
    this.executions.push(fill);
    this.fillsByAsset[fill.asset].push(fill);
    append(this.fillsByUser, fill.makerId, fill);
    append(this.fillsByUser, fill.takerId, fill);
  }
  hasWallet(user: string) {
    return this.wallets.has(user);
  }
  private wallet(user: string, readOnly = false) {
    let w = this.wallets.get(user);
    if (!w) {
      w = {
        INR: { total: paise(this.options.initialCash ?? 10000), locked: 0 },
        AXIS: { total: 1000, locked: 0 },
        TATA: { total: 1000, locked: 0 },
      };
      if (!readOnly) {
        this.wallets.set(user, w);
        this.recordOpening(user, w, false);
      }
    }
    return w;
  }
  private recordOpening(user: string, w: Wallet, imported: boolean) {
    const time =
      (imported ? this.executions.at(-1)?.createdAt : undefined) ??
      this.options.now?.() ??
      new Date();
    this.openings.set(user, {
      offset: this.executions.length,
      time: time.toISOString(),
      prices: { ...this.last },
      cash: w.INR.total,
      quantities: { AXIS: w.AXIS.total, TATA: w.TATA.total },
      deposits: [],
      imported,
    });
  }
  performance(user: string) {
    const wallet = this.balance(user);
    return analyze(user, this.openings.get(user)!, wallet, this.executions);
  }
  balance(user: string): Wallet {
    const w = this.wallet(user);
    return {
      INR: { total: w.INR.total / 100, locked: w.INR.locked / 100 },
      AXIS: { ...w.AXIS },
      TATA: { ...w.TATA },
    };
  }
  deposit(user: string, amount: number) {
    const w = this.wallet(user);
    const change = paise(amount);
    w.INR.total = exact(w.INR.total + change);
    this.openings
      .get(user)!
      .deposits.push({
        offset: this.executions.length,
        time: (this.options.now?.() ?? new Date()).toISOString(),
        amount: change,
      });
  }
  snapshot(): Snapshot {
    return {
      restingIds: [...this.books.AXIS.ids, ...this.books.TATA.ids],
      orders: [...this.all.values()].map((o) => ({ ...o })),
      fills: [...this.executions],
      balances: Object.fromEntries(
        [...this.wallets.keys()].map((u) => [u, this.balance(u)]),
      ),
      retries: [...this.retries],
      last: { ...this.last },
    };
  }
  orders(user: string, open = false) {
    const orders: Order[] = [];
    for (const id of this.orderIdsByUser.get(user) ?? []) {
      const o = this.all.get(id)!;
      if (!open || active(o)) orders.push(o);
    }
    return orders;
  }
  order(user: string, id: string) {
    const o = this.all.get(id);
    check(o?.userId === user, "Order not found", 404);
    return o;
  }
  fills(user: string) {
    return (this.fillsByUser.get(user) ?? []).map((f) =>
      view(
        f,
        this.order(user, f.takerId === user ? f.takerOrderId : f.makerOrderId),
      ),
    );
  }
  trades(asset: Asset, limit?: number): Trade[] {
    const trades = this.fillsByAsset[asset];
    return (limit === undefined ? trades : trades.slice(-limit)).map(
      ({ id, price, createdAt, side, asset, filledQty }) => ({
        id,
        price,
        createdAt,
        side,
        asset,
        qty: filledQty,
      }),
    );
  }
  depth(asset: Asset): ClientOrderBook {
    return this.books[asset].depth(this.last[asset]);
  }
  private reserve(order: Order, qty: number, record = true) {
    const w = this.wallet(order.userId);
    const delta = order.side === "BUY" ? paise(order.price) * qty : qty;
    w[order.side === "BUY" ? "INR" : order.market].locked += delta;
    if (record && delta) this.options.transfer?.(reservation(order, delta));
  }
  private remove(order: Order, at: Date) {
    this.reserve(order, -left(order));
    if (waiting(order)) this.stops[order.market].remove(order);
    else this.books[order.market].remove(order);
    order.status = "CANCELLED";
    order.updatedAt = at;
  }
  cancel(userId: string, orderId: string) {
    const order = this.order(userId, orderId);
    check(active(order), "Order is no longer open", 409);
    this.remove(order, this.options.now?.() ?? new Date());
    this.options.publish?.({ type: "cancel_order", data: { orderId, userId } });
    return order;
  }
  private settle(order: Order, qty: number, cost: number, at: Date) {
    const w = this.wallet(order.userId);
    const sign = order.side === "BUY" ? 1 : -1;
    w.INR.total -= sign * cost;
    w[order.market].total += sign * qty;
    const total = (this.value.get(order.id) ?? 0) + cost;
    this.value.set(order.id, total);
    order.filledQty += qty;
    order.averagePrice = total / order.filledQty / 100;
    order.status = left(order) === 0 ? "FILLED" : "PARTIAL_FILLED";
    order.updatedAt = at;
  }
  submit(input: CreateOrder): Receipt {
    const { orderId, userId, symbol, side, type, replaceOrderId } = input;
    const key = JSON.stringify([userId, input.clientOrderId ?? orderId]);
    const fingerprint = JSON.stringify([
      symbol,
      side,
      type,
      input.price,
      input.qty,
      input.timeInForce,
      replaceOrderId,
      ...(input.triggerPrice !== undefined || input.displayQty !== undefined
        ? [input.triggerPrice, input.displayQty]
        : []),
    ]);
    const prior = this.retries.get(key);
    if (prior) {
      check(
        prior.fingerprint === fingerprint,
        "Idempotency key already used for another order",
        409,
      );
      return prior.receipt;
    }
    const receipt = this.place(input);
    this.retries.set(key, { fingerprint, receipt });
    if (receipt.fills.length) this.activateStops(receipt.fills);
    return receipt;
  }

  // A sweep can cross several triggers. Drain cascades in trade order without recursion.
  private activateStops(fills: AccountFill[]) {
    const trades = [...fills];
    for (const trade of trades) {
      for (const { order: o } of this.stops[trade.asset].take(trade.price)) {
        this.reserve(o, -left(o));
        try {
          const result = this.place(
            {
              orderId: o.id,
              userId: o.userId,
              side: o.side,
              type: o.type,
              price: o.price,
              qty: o.qty,
              market: "SPOT",
              symbol: o.market === "AXIS" ? "INR/AXIS" : "INR/TATA",
              way: "MANUAL",
            },
            o,
          );
          for (const f of result.fills) trades.push(f);
        } catch (error) {
          if (!(error instanceof OrderError)) throw error;
          // A stop-market can lack liquidity or funds when triggered.
          o.status = "CANCELLED";
          o.triggeredAt = o.updatedAt = this.options.now?.() ?? new Date();
          this.options.publish?.({
            type: "create_order_fills_position",
            data: { order: o, fills: [], positions: [] },
          });
        }
      }
    }
  }
  preview(input: CreateOrder): Preview {
    return this.place(input, undefined, true);
  }
  private place(
    input: CreateOrder,
    activated: undefined,
    preview: true,
  ): Preview;
  private place(input: CreateOrder, activated?: Order): Receipt;
  private place(
    input: CreateOrder,
    activated?: Order,
    preview = false,
  ): Receipt | Preview {
    const {
      orderId,
      userId,
      symbol,
      side,
      type,
      replaceOrderId,
      displayQty,
      triggerPrice,
    } = input;
    if (!activated) check(!this.all.has(orderId), "Duplicate order ID", 409);
    check(
      symbol === "INR/AXIS" || symbol === "INR/TATA",
      "Unsupported instrument",
    );
    const market: Asset = symbol === "INR/AXIS" ? "AXIS" : "TATA";
    const buy = side === "BUY";
    const limit = type === "LIMIT";
    const tif = input.timeInForce ?? (limit ? "GTC" : "FOK");
    const amount = paise(input.price);
    const byCash = !limit && amount > 0;
    check(
      Number.isSafeInteger(input.qty) &&
        input.qty >= 0 &&
        input.qty <= 2147483647,
      "Invalid whole-unit quantity",
    );
    if (limit)
      check(
        input.qty > 0 && amount > 0,
        "Enter a positive limit price and quantity",
      );
    else {
      check(tif === "FOK" || tif === "IOC", "Invalid market time in force");
      check(
        byCash ? input.qty === 0 : input.qty > 0,
        "Enter either a quantity or a cash amount",
      );
    }
    if (displayQty !== undefined) {
      check(
        limit &&
          Number.isSafeInteger(displayQty) &&
          displayQty > 0 &&
          displayQty < input.qty,
        "Iceberg display size must be smaller than the limit quantity",
      );
      check(
        Math.ceil(input.qty / displayQty) <= 1000,
        "Maximum 1000 iceberg clips per order",
      );
      check(
        tif === "GTC" || tif === "POST_ONLY",
        "Icebergs require GTC or post-only",
      );
    }
    if (triggerPrice !== undefined) {
      check(
        paise(triggerPrice) > 0 &&
          input.qty > 0 &&
          !displayQty &&
          !replaceOrderId,
        "A stop needs a trigger price and quantity",
      );
      check(
        tif === (limit ? "GTC" : "FOK"),
        "Use GTC for stop-limit and FOK for stop-market",
      );
      const now = this.options.now?.() ?? new Date();
      const stop: Order = {
        id: orderId,
        userId,
        side,
        type,
        market,
        price: input.price,
        qty: input.qty,
        triggerPrice,
        filledQty: 0,
        status: "OPEN",
        createdAt: now,
        updatedAt: now,
      };
      check(
        !triggered(stop, this.last[market]),
        "Trigger already reached. Move the stop beyond the last price.",
      );
      const wallet = this.wallet(userId, preview);
      const funds = buy ? wallet.INR : wallet[market];
      check(
        funds.total - funds.locked >=
          (buy ? exact(amount * input.qty) : input.qty),
        "Insufficient available balance",
      );
      if (preview)
        return {
          filledQty: 0,
          restingQty: input.qty,
          cancelledQty: 0,
          total: 0,
          averagePrice: null,
          reserve: buy ? (amount * input.qty) / 100 : input.qty,
          reserveAsset: buy ? "INR" : market,
          released: 0,
          levels: [],
          conditional: true,
        };
      this.trackOrder(stop);
      this.stops[market].add(stop);
      this.reserve(stop, stop.qty);
      this.options.publish?.({
        type: "create_order_fills_position",
        data: { order: { ...stop }, positions: [], fills: [] },
      });
      return {
        orderId,
        status: "OPEN",
        filledQty: 0,
        total: 0,
        averagePrice: null,
        fills: [],
      };
    }
    const old = replaceOrderId ? this.order(userId, replaceOrderId) : undefined;
    if (old)
      check(
        !old.triggerPrice &&
          !old.displayQty &&
          active(old) &&
          old.market === market &&
          old.side === side &&
          limit,
        "Replace an open limit on the same side and market",
        409,
      );

    // Price priority followed by stable FIFO. Plan every match before touching a reservation.
    const makers = this.books[market].makers(
      buy,
      limit ? input.price : undefined,
    );
    const plan: { maker: Order; qty: number; cost: number }[] = [];
    let filled = 0,
      spent = 0;
    const makerValues = new Map<string, number>();
    for (const { maker, units } of makers) {
      const price = paise(maker.price);

      const wanted = byCash
        ? buy
          ? Math.floor((amount - spent) / price)
          : Math.ceil((amount - spent) / price)
        : input.qty - filled;
      if (wanted <= 0) break;
      check(tif !== "POST_ONLY", "Post-only order would trade");
      check(maker.userId !== userId, "Self-trade prevented");
      const qty = Math.min(wanted, units);
      const cost = exact(qty * price);
      makerValues.set(
        maker.id,
        exact(
          (makerValues.get(maker.id) ?? this.value.get(maker.id) ?? 0) + cost,
        ),
      );
      spent = exact(spent + cost);
      filled += qty;
      plan.push({ maker, qty, cost });
      if (byCash ? spent >= amount : filled === input.qty) break;
    }
    // Cash buys spend up to a cap. Cash sells target at least the requested proceeds.
    const qty = byCash ? filled : input.qty;
    check(qty > 0 && qty <= 2147483647, "No executable quantity");
    if (tif === "FOK")
      check(
        filled === qty && (!byCash || buy || spent >= amount),
        "Insufficient liquidity",
      );
    const rest =
      limit && (tif === "GTC" || tif === "POST_ONLY") ? qty - filled : 0;
    const w = this.wallet(userId, preview);
    const available = buy
      ? w.INR.total - w.INR.locked
      : w[market].total - w[market].locked;
    const released = old ? left(old) * (buy ? paise(old.price) : 1) : 0;
    check(
      available + released >=
        (buy ? exact(spent + amount * rest) : filled + rest),
      "Insufficient available balance",
    );
    const credits = new Map<string, number>();
    for (const { maker, cost } of plan) {
      const seller = buy ? maker.userId : userId;
      credits.set(
        seller,
        exact(
          (credits.get(seller) ?? this.wallet(seller, preview).INR.total) +
            cost,
        ),
      );
    }

    // A quote ends before any ID allocation, state mutation, posting or publication.
    if (preview) {
      const byPrice = new Map<number, number>();
      for (const { maker, qty } of plan)
        byPrice.set(maker.price, (byPrice.get(maker.price) ?? 0) + qty);
      return {
        filledQty: filled,
        restingQty: rest,
        cancelledQty: qty - filled - rest,
        total: spent / 100,
        averagePrice: filled ? spent / filled / 100 : null,
        reserve: buy ? (amount * rest) / 100 : rest,
        reserveAsset: buy ? "INR" : market,
        released: buy ? released / 100 : released,
        levels: [...byPrice].map(([price, qty]) => ({ price, qty })),
        conditional: false,
      };
    }
    const at = this.options.now?.() ?? new Date();
    const order: Order = {
      id: orderId,
      userId,
      side,
      type,
      market,
      price: limit ? input.price : 0,
      qty,
      filledQty: 0,
      status: "OPEN",
      createdAt: activated?.createdAt ?? at,
      updatedAt: at,
      ...(displayQty ? { displayQty } : {}),
      ...(activated
        ? { triggerPrice: activated.triggerPrice, triggeredAt: at }
        : {}),
    };
    const fills: Fill[] = plan.map(({ maker, qty: units }) => ({
      id: this.options.id?.() ?? crypto.randomUUID(),
      takerId: userId,
      takerOrderId: orderId,
      makerId: maker.userId,
      makerOrderId: maker.id,
      price: maker.price,
      filledQty: units,
      askedQty: qty,
      side,
      asset: market,
      type: "TAKER",
      createdAt: at,
    }));
    if (old) this.remove(old, at);
    this.trackOrder(order);
    for (const [index, { maker, qty: units, cost }] of plan.entries()) {
      this.reserve(maker, -units);
      if (this.options.transfer)
        for (const leg of settlement(fills[index]!, cost))
          this.options.transfer(leg);
      this.settle(maker, units, cost, at);
      this.settle(order, units, cost, at);
      this.books[market].filled(maker, units);
      this.last[market] = maker.price;
    }
    if (rest) {
      this.books[market].add(order);
      this.reserve(order, rest);
    } else if (left(order)) order.status = "CANCELLED";
    for (const fill of fills) this.trackFill(fill);
    const receipt = {
      orderId,
      status: order.status,
      filledQty: filled,
      averagePrice: order.averagePrice ?? null,
      total: spent / 100,
      fills: fills.map((f) => view(f, order)),
    };
    const makerOrders = [...makerValues.keys()].map((id) => ({
      ...this.all.get(id)!,
    }));
    this.options.publish?.({
      type: "create_order_fills_position",
      data: {
        order: { ...order },
        makerOrders,
        fills,
        positions: [],
        replaced: old,
      },
    });
    return receipt;
  }
}
