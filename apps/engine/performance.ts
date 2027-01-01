import type { Balance, Fill, OrderBookKey } from "@repo/common/common";
type Asset = OrderBookKey;
const assets = ["AXIS", "TATA"] as const;
type CashFlow = { offset: number; time: string; amount: number };
export type Opening = {
  offset: number;
  time: string;
  prices: Record<Asset, number>;
  cash: number;
  quantities: Record<Asset, number>;
  deposits: CashFlow[];
  imported: boolean;
};
type Point = {
  time: string;
  equity: number;
  profit: number;
  drawdown: number;
  returnPct: number;
};
type Execution = {
  id: string;
  orderId: string;
  asset: Asset;
  side: "BUY" | "SELL";
  role: "MAKER" | "TAKER";
  time: string;
  price: number;
  qty: number;
  value: number;
  realized: number | null;
  sweepCost: number | null;
};
const paise = (n: number) => Math.round(n * 100);
const pct = (n: number) => Number(n.toFixed(4));
function position(price: number, quantity: number) {
  return {
    qty: quantity,
    cost: quantity * paise(price),
    mark: paise(price),
    basis: price,
    realized: 0,
  };
}
// Weighted average with integer-paise allocation. The last sale consumes every
// remaining paise, including any rounding left by previous partial exits.
function release(cost: number, sold: number, held: number) {
  if (sold === held) return cost;
  return Number(
    (BigInt(cost) * BigInt(sold) + BigInt(Math.floor(held / 2))) / BigInt(held),
  );
}

// Bound the chart payload independently of the number of matching events.
// Preserve the local highs and lows of the return series in chronological order.
function chart(points: Point[]) {
  if (points.length <= 502) return points;
  const samples = [points[0]!],
    stride = Math.ceil((points.length - 2) / 250);
  for (let start = 1; start < points.length - 1; start += stride) {
    let low = start,
      high = start;
    for (
      let i = start + 1;
      i < Math.min(start + stride, points.length - 1);
      i++
    ) {
      if (points[i]!.returnPct < points[low]!.returnPct) low = i;
      if (points[i]!.returnPct > points[high]!.returnPct) high = i;
    }
    samples.push(points[Math.min(low, high)]!);
    if (low !== high) samples.push(points[Math.max(low, high)]!);
  }
  samples.push(points.at(-1)!);
  return samples;
}

export function analyze(
  user: string,
  opening: Opening,
  wallet: Balance[string],
  fills: readonly Fill[],
) {
  const positions = {
    AXIS: position(opening.prices.AXIS, opening.quantities.AXIS),
    TATA: position(opening.prices.TATA, opening.quantities.TATA),
  };
  const journal: Execution[] = [],
    curve: Point[] = [];
  const exits = new Map<string, number>(),
    firstPrice = new Map<string, number>();
  let cash = opening.cash,
    deposit = 0,
    added = 0,
    turnover = 0,
    sweepCost = 0,
    takerValue = 0,
    makerValue = 0;
  let peak = 1,
    worst = 0,
    previousEquity = 0,
    index = 1;
  function sample(time: string, flow = 0) {
    let total = cash,
      profit = 0;
    for (const asset of assets) {
      const p = positions[asset];
      if (p.qty && !p.mark) return;
      total += p.qty * p.mark;
      profit += p.realized + p.qty * p.mark - p.cost;
    }
    if (previousEquity > 0) index *= (total - flow) / previousEquity;
    else if (total > profit) index = total / (total - profit);
    previousEquity = total;
    peak = Math.max(peak, index);
    const drawdown = 100 * (1 - index / peak);
    worst = Math.max(worst, drawdown);
    curve.push({
      time,
      equity: total / 100,
      profit: profit / 100,
      drawdown: pct(drawdown),
      returnPct: pct((index - 1) * 100),
    });
  }
  sample(opening.time);
  // Offsets order external cash flows relative to fills even when timestamps
  // collide. Deposits change equity, never trading profit or the return index.
  for (let i = opening.offset; i <= fills.length; i++) {
    while (
      deposit < opening.deposits.length &&
      opening.deposits[deposit]!.offset === i
    ) {
      const d = opening.deposits[deposit++]!;
      cash += d.amount;
      added += d.amount;
      sample(d.time, d.amount);
    }
    if (i === fills.length) break;
    const f = fills[i]!,
      p = positions[f.asset],
      price = paise(f.price),
      qty = f.filledQty;
    const time = f.createdAt.toISOString();
    if (!p.basis) {
      p.basis = f.price;
      p.cost = p.qty * price;
    }
    p.mark = price;
    const maker = f.makerId === user;
    if (maker || f.takerId === user) {
      const buy = maker ? f.side === "SELL" : f.side === "BUY";
      const id = maker ? f.makerOrderId : f.takerOrderId,
        value = price * qty;
      turnover += value;
      let realized: number | null = null,
        impact: number | null = null;
      if (buy) {
        p.qty += qty;
        p.cost += value;
        cash -= value;
      } else {
        if (qty > p.qty) throw Error("Sale exceeds recorded inventory.");
        const basis = release(p.cost, qty, p.qty);
        realized = value - basis;
        p.realized += realized;
        p.cost -= basis;
        p.qty -= qty;
        cash += value;
        exits.set(id, (exits.get(id) ?? 0) + realized);
      }
      if (maker) makerValue += value;
      else {
        const first = firstPrice.get(id) ?? price;
        firstPrice.set(id, first);
        impact = (buy ? price - first : first - price) * qty;
        sweepCost += impact;
        takerValue += value;
      }
      journal.push({
        id: f.id,
        orderId: id,
        asset: f.asset,
        side: buy ? "BUY" : "SELL",
        role: maker ? "MAKER" : "TAKER",
        time,
        price: f.price,
        qty,
        value: value / 100,
        realized: realized === null ? null : realized / 100,
        sweepCost: impact === null ? null : impact / 100,
      });
    }
    sample(time);
  }
  if (
    cash !== paise(wallet.INR.total) ||
    assets.some((a) => wallet[a].total !== positions[a].qty)
  )
    throw Error(
      "Portfolio history does not reconcile with the current wallet.",
    );
  const current = curve.at(-1);
  const equity = current?.equity ?? null;
  const holdings = assets.map((asset) => {
    const p = positions[asset];
    const value = p.mark || !p.qty ? (p.mark * p.qty) / 100 : null;
    return {
      asset,
      qty: p.qty,
      reserved: wallet[asset].locked,
      openingMark: p.basis || null,
      mark: p.mark / 100 || null,
      average: p.qty && p.mark ? +(p.cost / p.qty / 100).toFixed(4) : null,
      cost: p.mark || !p.qty ? p.cost / 100 : null,
      value,
      realized: p.realized / 100,
      unrealized: value === null ? null : (p.qty * p.mark - p.cost) / 100,
      weightPct: equity && value !== null ? pct((value / equity) * 100) : null,
    };
  });
  const realized = (positions.AXIS.realized + positions.TATA.realized) / 100;
  const unrealized = current
    ? (paise(current.profit) - paise(realized)) / 100
    : null;
  const wins = [...exits.values()].filter((n) => n > 0).length;
  const gross = equity === null ? null : (paise(equity) - cash) / 100;
  const summary = {
    equity,
    cash: cash / 100,
    availableCash: (cash - paise(wallet.INR.locked)) / 100,
    reservedCash: wallet.INR.locked,
    realized,
    unrealized,
    profit: current?.profit ?? null,
    returnPct: current?.returnPct ?? null,
    drawdown: current?.drawdown ?? null,
    maxDrawdown: current ? pct(worst) : null,
    exposurePct: equity && gross !== null ? pct((100 * gross) / equity) : null,
    largestWeightPct: equity
      ? Math.max(...holdings.map((h) => h.weightPct ?? 0))
      : null,
    wins,
    sellOrders: exits.size,
    winRate: exits.size ? pct((100 * wins) / exits.size) : null,
    turnover: turnover / 100,
    fees: 0,
    sweepCost: sweepCost / 100,
    sweepBps: takerValue ? pct((sweepCost / takerValue) * 10000) : null,
    makerShare: turnover ? pct((100 * makerValue) / turnover) : null,
    fillCount: journal.length,
    deposits: added / 100,
  };
  return {
    summary,
    holdings,
    curve: chart(curve),
    journal: journal.reverse(),
    imported: opening.imported,
    openedAt: opening.time,
  };
}
export type PerformanceReport = ReturnType<typeof analyze>;
