import type { Balance, BalanceKey, Fill, Order } from "@repo/common/common";
import type { Snapshot } from "./spot";

export type Transfer = {
  asset: BalanceKey;
  source: string;
  destination: string;
  amount: number;
  reason: "OPENING" | "DEPOSIT" | "RESERVE" | "RELEASE" | "TRADE";
  reference: string;
};

const assets = ["INR", "AXIS", "TATA"] as const;
const funds = (user: string) => user + ":available";
const held = (user: string) => user + ":reserved";
const issuer = "practice:issuer";

export function funding(
  user: string,
  amount: number,
  reference: string,
): Transfer {
  return {
    asset: "INR",
    source: issuer,
    destination: funds(user),
    amount,
    reason: "DEPOSIT",
    reference,
  };
}

export function opening(user: string, wallet: Balance[string]): Transfer[] {
  const transfers: Transfer[] = [];
  for (const asset of assets) {
    const { total, locked } = wallet[asset];
    const scale = asset === "INR" ? 100 : 1;
    const available = Math.round(total * scale) - Math.round(locked * scale);
    for (const [destination, amount] of [
      [funds(user), available],
      [held(user), Math.round(locked * scale)],
    ] as const) {
      if (amount)
        transfers.push({
          source: issuer,
          destination,
          asset,
          amount,
          reason: "OPENING",
          reference: user,
        });
    }
  }
  return transfers;
}

export function reservation(order: Order, delta: number): Transfer {
  const available = funds(order.userId),
    reserved = held(order.userId);
  return {
    asset: order.side === "BUY" ? "INR" : order.market,
    source: delta > 0 ? available : reserved,
    destination: delta > 0 ? reserved : available,
    amount: Math.abs(delta),
    reason: delta > 0 ? "RESERVE" : "RELEASE",
    reference: order.id,
  };
}

export function settlement(fill: Fill, cost: number): Transfer[] {
  const buy = funds(fill.side === "BUY" ? fill.takerId : fill.makerId);
  const sell = funds(fill.side === "BUY" ? fill.makerId : fill.takerId);
  return [
    {
      asset: "INR",
      source: buy,
      destination: sell,
      amount: cost,
      reason: "TRADE",
      reference: fill.id,
    },
    {
      asset: fill.asset,
      source: sell,
      destination: buy,
      amount: fill.filledQty,
      reason: "TRADE",
      reference: fill.id,
    },
  ];
}

function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error("Reconciliation failed: " + message);
}

// A transfer contains both legs, so there is no independent credit to omit.
// Reconstruct balances independently of the matching engine's wallet operations.
export class Ledger {
  private accounts = new Map<string, bigint>();
  private change(account: string, asset: BalanceKey, change: bigint) {
    const key = account + ":" + asset;
    const next = (this.accounts.get(key) ?? 0n) + change;
    invariant(account === issuer || next >= 0n, "negative balance in " + key);
    this.accounts.set(key, next);
  }
  apply(entries: Transfer[]) {
    const affected = new Set<string>();
    for (const e of entries) {
      invariant(
        Number.isSafeInteger(e.amount) &&
          e.amount > 0 &&
          e.source !== e.destination,
        "invalid transfer " + e.reference,
      );
      this.change(e.source, e.asset, -BigInt(e.amount));
      this.change(e.destination, e.asset, BigInt(e.amount));
      for (const account of [e.source, e.destination])
        if (account !== issuer) affected.add(account.split(":")[0]!);
    }
    return affected;
  }
  verifyWallet(user: string, w: Balance[string]) {
    for (const asset of assets) {
      const available = this.accounts.get(funds(user) + ":" + asset) ?? 0n;
      const reserved = this.accounts.get(held(user) + ":" + asset) ?? 0n;
      const scale = asset === "INR" ? 100 : 1;
      invariant(
        Number(available + reserved) / scale === w[asset].total &&
          Number(reserved) / scale === w[asset].locked,
        "wallet mismatch for " + user + " in " + asset,
      );
    }
  }
  verify(snapshot: Snapshot) {
    const executed = new Map<string, number>(),
      reservations = new Map<string, number>();
    const orders = new Map(snapshot.orders.map((o) => [o.id, o]));
    for (const fill of snapshot.fills) {
      const maker = orders.get(fill.makerOrderId),
        taker = orders.get(fill.takerOrderId);
      invariant(
        maker &&
          taker &&
          maker.userId === fill.makerId &&
          taker.userId === fill.takerId &&
          maker.userId !== taker.userId &&
          maker.side !== taker.side &&
          taker.side === fill.side &&
          maker.market === fill.asset &&
          taker.market === fill.asset &&
          maker.price === fill.price &&
          fill.filledQty > 0,
        "invalid fill " + fill.id,
      );
      for (const o of [maker, taker])
        executed.set(o.id, (executed.get(o.id) ?? 0) + fill.filledQty);
    }
    for (const o of snapshot.orders) {
      invariant(
        snapshot.balances[o.userId] &&
          o.filledQty === (executed.get(o.id) ?? 0) &&
          o.qty >= o.filledQty &&
          (o.status === "FILLED") === (o.filledQty === o.qty),
        "filled units for " + o.id,
      );
      if (o.status !== "OPEN" && o.status !== "PARTIAL_FILLED") continue;
      const key = o.userId + ":" + (o.side === "BUY" ? "INR" : o.market);
      const amount =
        (o.qty - o.filledQty) *
        (o.side === "BUY" ? Math.round(o.price * 100) : 1);
      reservations.set(key, (reservations.get(key) ?? 0) + amount);
    }
    for (const [user, wallet] of Object.entries(snapshot.balances)) {
      this.verifyWallet(user, wallet);
      for (const asset of assets) {
        const locked = reservations.get(user + ":" + asset) ?? 0;
        invariant(
          wallet[asset].locked === locked / (asset === "INR" ? 100 : 1),
          "reservation mismatch for " + user + " in " + asset,
        );
      }
    }
  }
}
