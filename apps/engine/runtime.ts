import { isDeepStrictEqual } from "node:util";
import type {
  EngineResponse,
  RedisQueueData,
  Order,
  Fill,
  RedisDbQueueData,
} from "@repo/common/common";
import { SpotEngine, paise, type Snapshot } from "./spot";
import { execute } from "./lib";
import { Ledger, opening, funding, type Transfer } from "./ledger";

export type Mutation = Extract<
  RedisQueueData,
  { type: "create_order" | "cancel_order" | "add_user_balance" }
>;
type Payload<T> = T extends Mutation ? Pick<T, "type" | "data"> : never;
export type Command =
  | Payload<Mutation>
  | { type: "open_wallet"; data: { userId: string } };
export type Effects = { orders: Order[]; fills: Fill[] };
export type Receipt = Omit<EngineResponse, "clientId">;
export type Genesis = { initialCash: number; snapshot: Snapshot };
export type Entry = {
  sequence: bigint;
  recordedAt: Date;
  userId: string;
  requestKey: string;
  command: Command;
  receipt: Receipt;
  effects: Effects;
  transfers: Transfer[];
};

export function matches(a: unknown, b: unknown) {
  // Compare transport values, including ISO timestamps, without depending on jsonb field order.
  return isDeepStrictEqual(
    JSON.parse(JSON.stringify(a)),
    JSON.parse(JSON.stringify(b)),
  );
}
export function sameRequest(a: Command, b: Command) {
  const normalize = (cmd: Command) =>
    cmd.type === "create_order"
      ? { ...cmd, data: { ...cmd.data, orderId: undefined } }
      : cmd;
  return matches(normalize(a), normalize(b));
}

export function parseGenesis(value: unknown): Genesis {
  return JSON.parse(JSON.stringify(value), (key, v) =>
    (key === "createdAt" || key === "updatedAt" || key === "triggeredAt") &&
    typeof v === "string"
      ? new Date(v)
      : v,
  );
}

// Only the live path supplies new timestamps and IDs. Replay consumes the recorded
// values and rejects any divergence in side effects, receipts or postings.
export class Runtime {
  readonly engine: SpotEngine;
  readonly ledger = new Ledger();
  readonly initialTransfers: Transfer[];
  private at = new Date(0);
  private ids?: string[];
  private nextId = 0;
  private entries: Transfer[] = [];
  private events: RedisDbQueueData[] = [];
  sequence = 0n;
  transferCount = 0;
  constructor(genesis: Genesis) {
    this.engine = new SpotEngine({
      ...genesis,
      now: () => this.at,
      id: () => {
        if (!this.ids) return crypto.randomUUID();
        const id = this.ids[this.nextId++];
        if (!id) throw new Error("Replay requested an unrecorded fill");
        return id;
      },
      transfer: (e) => this.entries.push(e),
      publish: (e) => this.events.push(e),
    });
    this.initialTransfers = Object.entries(genesis.snapshot.balances)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .flatMap(([user, w]) => opening(user, w));
    this.ledger.apply(this.initialTransfers);
    this.transferCount = this.initialTransfers.length;
    this.ledger.verify(this.engine.snapshot());
  }

  apply(
    command: Command,
    requestKey: string,
    recordedAt: Date,
    ids?: string[],
  ): Entry {
    this.at = recordedAt;
    this.ids = ids;
    this.nextId = 0;
    this.events = [];
    this.entries = [];
    const userId = command.data.userId;
    let receipt: Receipt;
    const orders = new Map<string, Order>();
    const fills: Fill[] = [];
    if (command.type === "open_wallet") {
      if (this.engine.hasWallet(userId))
        throw new Error("Repeated wallet opening");
      const wallet = this.engine.balance(userId);
      this.entries.push(...opening(userId, wallet));
      receipt = { ok: true, data: { data: wallet, message: "Wallet opened" } };
    } else {
      if (!this.engine.hasWallet(userId))
        throw new Error("Missing wallet opening");
      const { clientId: _, ...result } = execute(this.engine, {
        ...command,
        clientId: "",
        responseStream: "",
        responseGroup: "",
      });
      receipt = result;
      if (receipt.ok && command.type === "add_user_balance")
        this.entries.push(
          funding(userId, paise(command.data.amount), requestKey),
        );
      if (receipt.ok && command.type === "cancel_order")
        orders.set(
          command.data.orderId,
          this.engine.order(userId, command.data.orderId),
        );
      for (const event of this.events) {
        if (event.type !== "create_order_fills_position") continue;
        const { order, makerOrders, replaced } = event.data;
        for (const row of [order, ...(makerOrders ?? []), replaced])
          if (row) orders.set(row.id, row);
        for (const fill of event.data.fills) fills.push(fill);
      }
    }
    if (!receipt.ok && (orders.size || fills.length || this.entries.length))
      throw new Error("Rejected command changed state");
    const affected = this.ledger.apply(this.entries);
    for (const user of affected)
      this.ledger.verifyWallet(user, this.engine.balance(user));
    this.transferCount += this.entries.length;
    return {
      sequence: this.sequence + 1n,
      recordedAt,
      userId,
      requestKey,
      command,
      receipt,
      effects: { orders: [...orders.values()], fills },
      transfers: this.entries,
    };
  }
  replay(entry: Entry) {
    if (
      entry.sequence !== this.sequence + 1n ||
      entry.userId !== entry.command.data.userId
    )
      throw new Error("Invalid journal sequence or owner at " + entry.sequence);
    const result = this.apply(
      entry.command,
      entry.requestKey,
      entry.recordedAt,
      entry.effects.fills.map((f) => f.id),
    );
    for (const field of ["receipt", "effects", "transfers"] as const) {
      if (!result.receipt.ok || !matches(result[field], entry[field]))
        throw new Error(
          "Replay mismatch in " + field + " at sequence " + entry.sequence,
        );
    }
    this.sequence = entry.sequence;
  }
}
