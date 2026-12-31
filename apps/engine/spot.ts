import { reservation, settlement, type Transfer } from "./ledger";
import type {
  Balance,
  CreateOrder,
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
const opposite = (side: Order["side"]) => (side === "BUY" ? "SELL" : "BUY");
function visible(o: Order) {
  return o.displayQty
    ? Math.min(left(o), o.displayQty - (o.filledQty % o.displayQty))
    : left(o);
}
// Plan replenishments on a temporary queue. Each new clip joins the back
// of its price level, before any liquidity at a worse price.
function* makerSlices(orders: Order[]) {
  let i = 0;
  while (i < orders.length) {
    const price = orders[i]!.price;
    const queue: { maker: Order; units: number; remaining: number }[] = [];
    while (i < orders.length && orders[i]!.price === price) {
      const maker = orders[i++]!;
      queue.push({ maker, units: visible(maker), remaining: left(maker) });
    }
    for (const slice of queue) {
      yield slice;
      const { maker, units, remaining } = slice;
      if (remaining > units)
        queue.push({
          maker,
          units: Math.min(maker.displayQty!, remaining - units),
          remaining: remaining - units,
        });
    }
  }
}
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
  private readonly wallets = new Map<string, Wallet>();
  private readonly retries = new Map<string, Retry>();
  // FIFO within each price is Map insertion order. Replacements join the tail.
  private readonly resting: Record<Asset, Map<string, Order>> = {
    AXIS: new Map(),
    TATA: new Map(),
  };
  private readonly stops = new Map<string, Order>();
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
      this.all.set(order.id, order);
      if (active(order) && order.triggerPrice && !order.triggeredAt)
        this.stops.set(order.id, order);
    }
    for (const id of snap.restingIds ?? this.all.keys()) {
      const o = this.all.get(id)!;
      if (active(o) && !this.stops.has(id)) this.resting[o.market].set(id, o);
    }
    for (const f of snap.fills) {
      this.executions.push(f);
      this.last[f.asset] = f.price;
      for (const id of [f.makerOrderId, f.takerOrderId])
        this.value.set(
          id,
          exact((this.value.get(id) ?? 0) + paise(f.price) * f.filledQty),
        );
    }
    Object.assign(this.last, snap.last);
    for (const [key, entry] of snap.retries ?? []) this.retries.set(key, entry);
    for (const o of this.all.values())
      if (active(o)) this.reserve(o, left(o), false);
  }
  hasWallet(user: string) {
    return this.wallets.has(user);
  }
  private wallet(user: string) {
    let w = this.wallets.get(user);
    if (!w) {
      w = {
        INR: { total: paise(this.options.initialCash ?? 10000), locked: 0 },
        AXIS: { total: 1000, locked: 0 },
        TATA: { total: 1000, locked: 0 },
      };
      this.wallets.set(user, w);
    }
    return w;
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
    w.INR.total = exact(w.INR.total + paise(amount));
  }
  snapshot(): Snapshot {
    return {
      restingIds: [...this.resting.AXIS.keys(), ...this.resting.TATA.keys()],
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
    return [...this.all.values()].filter(
      (o) => o.userId === user && (!open || active(o)),
    );
  }
  order(user: string, id: string) {
    const o = this.all.get(id);
    check(o?.userId === user, "Order not found", 404);
    return o;
  }
  fills(user: string) {
    return this.executions
      .filter((f) => f.makerId === user || f.takerId === user)
      .map((f) =>
        view(
          f,
          this.order(
            user,
            f.takerId === user ? f.takerOrderId : f.makerOrderId,
          ),
        ),
      );
  }
  trades(asset: Asset): Trade[] {
    return this.executions
      .filter((f) => f.asset === asset)
      .map(({ id, price, createdAt, side, asset, filledQty }) => ({
        id,
        price,
        createdAt,
        side,
        asset,
        qty: filledQty,
      }));
  }
  depth(asset: Asset): ClientOrderBook {
    const totals = {
      BUY: new Map<number, number>(),
      SELL: new Map<number, number>(),
    };
    for (const o of this.resting[asset].values()) {
      const side = totals[o.side];
      side.set(o.price, (side.get(o.price) ?? 0) + visible(o));
    }
    const levels = (side: Map<number, number>) =>
      [...side]
        .sort(([a], [b]) => a - b)
        .map(([price, qty]) => ({ price, qty }));
    return {
      bids: levels(totals.BUY),
      asks: levels(totals.SELL),
      lastTradedPrice: this.last[asset],
    };
  }
  private reserve(order: Order, qty: number, record = true) {
    const w = this.wallet(order.userId);
    const delta = order.side === "BUY" ? paise(order.price) * qty : qty;
    w[order.side === "BUY" ? "INR" : order.market].locked += delta;
    if (record && delta) this.options.transfer?.(reservation(order, delta));
  }
  private remove(order: Order, at: Date) {
    this.reserve(order, -left(order));
    this.stops.delete(order.id);
    this.resting[order.market].delete(order.id);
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
      if (!this.stops.size) break;
      for (const o of this.stops.values()) {
        if (o.market !== trade.asset || !triggered(o, trade.price)) continue;
        this.stops.delete(o.id);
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
  private place(input: CreateOrder, activated?: Order): Receipt {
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
      const wallet = this.wallet(userId);
      const funds = buy ? wallet.INR : wallet[market];
      check(
        funds.total - funds.locked >=
          (buy ? exact(amount * input.qty) : input.qty),
        "Insufficient available balance",
      );
      this.all.set(orderId, stop);
      this.stops.set(orderId, stop);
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
    const makers = [...this.resting[market].values()]
      .filter((o) => o.side === opposite(side))
      .sort((a, b) => (buy ? a.price - b.price : b.price - a.price));
    const plan: { maker: Order; qty: number; cost: number }[] = [];
    let filled = 0,
      spent = 0;
    const makerValues = new Map<string, number>();
    for (const { maker, units } of makerSlices(makers)) {
      const price = paise(maker.price);
      if (limit && (buy ? price > amount : price < amount)) break;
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
    const w = this.wallet(userId);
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
        exact((credits.get(seller) ?? this.wallet(seller).INR.total) + cost),
      );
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
    this.all.set(order.id, order);
    for (const [index, { maker, qty: units, cost }] of plan.entries()) {
      this.reserve(maker, -units);
      if (this.options.transfer)
        for (const leg of settlement(fills[index]!, cost))
          this.options.transfer(leg);
      this.settle(maker, units, cost, at);
      this.settle(order, units, cost, at);
      if (!left(maker)) this.resting[market].delete(maker.id);
      else if (maker.displayQty && maker.filledQty % maker.displayQty === 0) {
        this.resting[market].delete(maker.id);
        this.resting[market].set(maker.id, maker);
      }
      this.last[market] = maker.price;
    }
    if (rest) {
      this.resting[market].set(order.id, order);
      this.reserve(order, rest);
    } else if (left(order)) order.status = "CANCELLED";
    for (const fill of fills) this.executions.push(fill);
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
