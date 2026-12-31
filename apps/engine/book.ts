import type { Order, ClientOrderBook } from "@repo/common/common";

// Only distinct prices are sorted. Joining a price already in the index never
// moves other orders. The ascending array also matches the public depth format.
class PriceLevels<T> {
  private readonly prices: number[] = [];
  private readonly levels = new Map<number, T>();
  private position(price: number) {
    let lo = 0,
      hi = this.prices.length;
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2);
      if (this.prices[mid]! < price) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  get(price: number) {
    return this.levels.get(price);
  }
  ensure(price: number, create: () => T) {
    const existing = this.levels.get(price);
    if (existing !== undefined) return existing;
    const item = create();
    this.levels.set(price, item);
    this.prices.splice(this.position(price), 0, price);
    return item;
  }
  delete(price: number) {
    if (this.levels.delete(price)) this.prices.splice(this.position(price), 1);
  }
  // Callers finish planning before modifying a level.
  *walk(ascending: boolean, limit?: number) {
    const step = ascending ? 1 : -1;
    for (
      let i = ascending ? 0 : this.prices.length - 1;
      i >= 0 && i < this.prices.length;
      i += step
    ) {
      const price = this.prices[i]!;
      if (limit !== undefined && (ascending ? price > limit : price < limit))
        break;
      yield this.levels.get(price)!;
    }
  }
  map<R>(fn: (price: number, value: T) => R) {
    return this.prices.map((price) => fn(price, this.levels.get(price)!));
  }
}

type Level = { queue: Map<string, Order>; visible: number };
const emptyLevel = (): Level => ({ queue: new Map(), visible: 0 });
const remaining = (o: Order) => o.qty - o.filledQty;
function visible(o: Order) {
  return o.displayQty
    ? Math.min(remaining(o), o.displayQty - (o.filledQty % o.displayQty))
    : remaining(o);
}

// Plan iceberg replenishments behind the other orders at this price without
// mutating the live FIFO. A rejected FOK must not change priority or depth.
function* slices(level: Level) {
  const clips: { maker: Order; remaining: number }[] = [];
  for (const maker of level.queue.values()) {
    const units = visible(maker);
    yield { maker, units };
    if (maker.displayQty && remaining(maker) > units)
      clips.push({ maker, remaining: remaining(maker) - units });
  }
  for (const clip of clips) {
    const { maker, remaining } = clip;
    const units = Math.min(maker.displayQty!, remaining);
    yield { maker, units };
    if (remaining > units) clips.push({ maker, remaining: remaining - units });
  }
}

export class OrderBook {
  private readonly sides = {
    BUY: new PriceLevels<Level>(),
    SELL: new PriceLevels<Level>(),
  };
  // Preserve the global insertion order of Phase 1 snapshots as well as
  // per-price FIFO. An iceberg that replenishes rejoins both queues at the tail.
  readonly ids = new Set<string>();
  add(order: Order) {
    const level = this.sides[order.side].ensure(order.price, emptyLevel);
    level.queue.set(order.id, order);
    level.visible += visible(order);
    this.ids.add(order.id);
  }
  remove(order: Order) {
    const side = this.sides[order.side];
    const level = side.get(order.price)!;
    level.visible -= visible(order);
    level.queue.delete(order.id);
    this.ids.delete(order.id);
    if (!level.queue.size) side.delete(order.price);
  }
  // Called after the maker's filled quantity is advanced for one planned fill.
  filled(maker: Order, units: number) {
    const side = this.sides[maker.side];
    const level = side.get(maker.price)!;
    level.visible -= units;
    if (!remaining(maker)) {
      level.queue.delete(maker.id);
      this.ids.delete(maker.id);
      if (!level.queue.size) side.delete(maker.price);
    } else if (maker.displayQty && maker.filledQty % maker.displayQty === 0) {
      level.queue.delete(maker.id);
      this.ids.delete(maker.id);
      this.add(maker);
    }
  }
  *makers(buy: boolean, limit?: number) {
    for (const level of this.sides[buy ? "SELL" : "BUY"].walk(buy, limit))
      yield* slices(level);
  }
  depth(lastTradedPrice: number): ClientOrderBook {
    const quote = (price: number, level: Level) => ({
      price,
      qty: level.visible,
    });
    return {
      bids: this.sides.BUY.map(quote),
      asks: this.sides.SELL.map(quote),
      lastTradedPrice,
    };
  }
}

type Stop = { order: Order; sequence: number };
type Stops = Map<string, Stop>;
export class StopBook {
  private readonly sides = {
    BUY: new PriceLevels<Stops>(),
    SELL: new PriceLevels<Stops>(),
  };
  private sequence = 0;
  private count = 0;
  add(order: Order) {
    this.sides[order.side]
      .ensure(order.triggerPrice!, () => new Map())
      .set(order.id, { order, sequence: ++this.sequence });
    this.count++;
  }
  remove(order: Order) {
    const side = this.sides[order.side],
      price = order.triggerPrice!;
    const stops = side.get(price)!;
    stops.delete(order.id);
    if (!stops.size) side.delete(price);
    this.count--;
  }
  take(price: number) {
    const pending: Stop[] = [];
    if (this.count) {
      for (const side of ["BUY", "SELL"] as const) {
        for (const level of this.sides[side].walk(side === "BUY", price)) {
          for (const entry of level.values()) pending.push(entry);
        }
      }
      // One trade can cross multiple trigger prices. Arrival order, including
      // ties at the same timestamp, must stay identical to journal version 1.
      pending.sort((a, b) => a.sequence - b.sequence);
      for (const { order } of pending) this.remove(order);
    }
    return pending;
  }
}
