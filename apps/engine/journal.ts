import { counters } from "@repo/redis/metrics";
import { begin, end, SpanKind, type Span } from "@repo/redis/trace";
import { prisma, type Prisma } from "@repo/db/db";
import type {
  EngineResponse,
  RedisQueueData,
  OrderBookKey,
} from "@repo/common/common";
import { restore } from "./engine-store";
import { SpotEngine, type Snapshot } from "./spot";
import { execute } from "./lib";
import {
  Runtime,
  matches,
  parseGenesis,
  sameRequest,
  type Genesis,
  type Entry,
  type Command,
  type Effects,
  type Receipt,
} from "./runtime";
import type { Transfer } from "./ledger";

type Tx = Prisma.TransactionClient;
const version = 1;
const json = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value));

async function post(tx: Tx, sequence: bigint, transfers: Transfer[]) {
  if (transfers.length)
    await tx.ledgerTransfer.createMany({
      data: transfers.map((entry, line) => ({
        ...entry,
        sequence,
        line,
        amount: BigInt(entry.amount),
      })),
    });
}
async function checkProjections(tx: Tx, snapshot: Snapshot, legacy?: Snapshot) {
  const orders = await tx.order.findMany();
  const fills = await tx.fill.findMany({ orderBy: { sequence: "asc" } });
  if (
    orders.length !== snapshot.orders.length ||
    fills.length !== snapshot.fills.length
  )
    throw new Error(
      "Journal and PostgreSQL order/fill counts disagree. Check the opening snapshot and database.",
    );
  const expected = new Map(snapshot.orders.map((o) => [o.id, o]));
  const importedOrders = new Set(
    legacy?.orders.filter((o) => o.status === "CANCELLED").map((o) => o.id),
  );
  const importedFills = new Set(legacy?.fills.map((f) => f.id));
  for (const row of orders) {
    const order = expected.get(row.id);
    if (!order) throw new Error("Unexpected database order " + row.id);
    const { averagePrice: _, ...original } = order;
    const persisted = {
      ...row,
      price: Number(row.price),
      displayQty: row.displayQty ?? undefined,
      triggerPrice:
        row.triggerPrice === null ? undefined : Number(row.triggerPrice),
      triggeredAt: row.triggeredAt ?? undefined,
    };
    // The previous worker assigned cancellation times independently.
    if (importedOrders.has(row.id)) persisted.updatedAt = original.updatedAt;
    if (!matches(original, persisted))
      throw new Error("Order reconciliation failed for " + row.id);
  }
  for (const [i, row] of fills.entries()) {
    const {
      sequence: _,
      chartTime: _chart,
      updatedAt: _updated,
      ...rest
    } = row;
    const original = snapshot.fills[i]!;
    // Phase 1 spread synthetic fills over earlier hourly candles in the DB only.
    if (
      importedFills.has(row.id) &&
      rest.createdAt.getTime() !== original.createdAt.getTime()
    ) {
      const demo = await tx.user.count({
        where: {
          id: { in: [row.makerId, row.takerId] },
          email: { startsWith: "practice-", endsWith: "@example.invalid" },
        },
      });
      if (demo === 2) rest.createdAt = original.createdAt;
    }
    if (!matches(original, { ...rest, price: Number(row.price) }))
      throw new Error("Fill reconciliation failed for " + row.id);
  }
}

// Adopt a Phase 1 snapshot only when the journal has never been initialized.
// Refuse an orphaned book or a mismatched database instead of silently resetting it.
async function bootstrap() {
  if (await prisma.exchangeHead.findUnique({ where: { id: 1 } })) return;
  const initialCash = process.env.ARCLINE_PRACTICE === "1" ? 100000 : 10000;
  const imported = restore();
  const snapshot = new SpotEngine({
    initialCash,
    snapshot: imported,
  }).snapshot();
  if (imported)
    for (const [user, wallet] of Object.entries(imported.balances)) {
      const restored = snapshot.balances[user]!;
      if (
        !matches(wallet.INR, restored.INR) ||
        !matches(wallet.AXIS, restored.AXIS) ||
        (wallet.TATA && !matches(wallet.TATA, restored.TATA))
      )
        throw new Error("Opening reservations disagree for " + user);
    }
  const genesis = { initialCash, snapshot };
  const state = new Runtime(genesis);
  await prisma.$transaction(
    async (tx) => {
      await tx.exchangeHead.create({ data: { id: 1, sequence: 0n } });
      await checkProjections(tx, snapshot, snapshot);
      await tx.exchangeEvent.create({
        data: {
          sequence: 0n,
          version,
          recordedAt: new Date(),
          userId: "system",
          requestKey: "opening",
          command: json(genesis),
          receipt: { ok: true },
          effects: {},
        },
      });
      await post(tx, 0n, state.initialTransfers);
    },
    { timeout: 60000 },
  );
}

function transfers(
  rows: {
    line: number;
    amount: bigint;
    asset: string;
    reason: string;
    source: string;
    destination: string;
    reference: string;
  }[],
) {
  return rows.map((row, i) => {
    if (
      row.line !== i ||
      row.amount <= 0n ||
      row.amount > BigInt(Number.MAX_SAFE_INTEGER)
    )
      throw new Error("Invalid ledger line " + row.line);
    return {
      asset: row.asset,
      reason: row.reason,
      source: row.source,
      destination: row.destination,
      reference: row.reference,
      amount: Number(row.amount),
    } as Transfer;
  });
}

// All reads use one consistent database snapshot while live writes continue.
export async function recover(compareDatabase = true) {
  return prisma.$transaction(
    async (tx) => {
      const head = await tx.exchangeHead.findUnique({ where: { id: 1 } });
      if (!head) throw new Error("Journal has not been initialized");
      let runtime: Runtime | undefined;
      let genesis: Genesis | undefined;
      let cursor = -1n;
      for (;;) {
        const batch = await tx.exchangeEvent.findMany({
          where: { sequence: { gt: cursor } },
          orderBy: { sequence: "asc" },
          take: 250,
          include: { transfers: { orderBy: { line: "asc" } } },
        });
        if (!batch.length) break;
        for (const row of batch) {
          if (row.version !== version || row.sequence !== cursor + 1n)
            throw new Error(
              "Invalid journal version or gap at " + row.sequence,
            );
          cursor = row.sequence;
          const legs = transfers(row.transfers);
          if (cursor === 0n) {
            genesis = parseGenesis(row.command);
            runtime = new Runtime(genesis);
            if (!matches(legs, runtime.initialTransfers))
              throw new Error("Opening ledger mismatch");
          } else {
            if (!runtime) throw new Error("Missing opening event");
            runtime.replay({
              sequence: cursor,
              recordedAt: row.recordedAt,
              userId: row.userId,
              requestKey: row.requestKey,
              command: row.command as unknown as Command,
              receipt: row.receipt as unknown as Receipt,
              effects: row.effects as unknown as Effects,
              transfers: legs,
            });
          }
        }
      }
      if (!runtime || !genesis || cursor !== head.sequence)
        throw new Error("Journal tail mismatch");
      const snapshot = runtime.engine.snapshot();
      runtime.ledger.verify(snapshot);
      if (compareDatabase)
        await checkProjections(tx, snapshot, genesis.snapshot);
      return runtime;
    },
    { isolationLevel: "RepeatableRead", timeout: 120000 },
  );
}

export function report(state: Runtime) {
  const snapshot = state.engine.snapshot();
  return {
    sequence: String(state.sequence),
    wallets: Object.keys(snapshot.balances).length,
    orders: snapshot.orders.length,
    fills: snapshot.fills.length,
    transfers: state.transferCount,
  };
}

// The database function fences stale writers and persists all effects in
// one statement. A query error discards the speculative runtime in handle().
async function commit({ sequence, ...entry }: Entry) {
  const payload = JSON.stringify({ version, ...entry });
  await prisma.$queryRaw`SELECT arcline_commit(${sequence}::bigint, ${payload}::jsonb)`;
}

export class Exchange {
  private state?: Runtime;
  async start() {
    await bootstrap();
    this.state = await recover();
    return report(this.state);
  }
  private async write(
    state: Runtime,
    command: Command,
    key: string,
    parent?: Span,
  ) {
    const match = parent
      ? begin("engine.apply", SpanKind.INTERNAL, parent)
      : undefined;
    let entry: Entry;
    try {
      entry = state.apply(command, key, new Date());
    } catch (error) {
      end(match, true);
      throw error;
    }
    end(match);
    if (entry.receipt.ok) {
      const db = parent
        ? begin("postgres.commit", SpanKind.CLIENT, parent)
        : undefined;
      const start = performance.now();
      try {
        await commit(entry);
      } catch (error) {
        end(db, true);
        throw error;
      }
      state.sequence = entry.sequence;
      db?.setAttribute("arcline.sequence", String(entry.sequence));
      end(db);
      counters.observe("commit", performance.now() - start);
      if (command.type === "create_order") counters.add("orders");
      if (entry.effects.fills.length)
        counters.add("fills", entry.effects.fills.length);
    }
    return entry.receipt;
  }

  // The stream consumer invokes exactly one command at a time. Never serve the
  // speculative state after a failed or ambiguous COMMIT, even to read requests.
  async handle(cmd: RedisQueueData, parent?: Span): Promise<EngineResponse> {
    try {
      const state = (this.state ??= await recover());
      const { clientId } = cmd;
      if (
        (cmd.type === "get_user_balance" ||
          cmd.type === "get_account" ||
          cmd.type === "get_performance" ||
          cmd.type === "create_order" ||
          cmd.type === "add_user_balance") &&
        !state.engine.hasWallet(cmd.data.userId)
      ) {
        await this.write(
          state,
          { type: "open_wallet", data: { userId: cmd.data.userId } },
          "wallet",
          parent,
        );
      }
      if (
        cmd.type !== "create_order" &&
        cmd.type !== "cancel_order" &&
        cmd.type !== "add_user_balance"
      )
        return execute(state.engine, cmd);
      const { userId, clientOrderId } = cmd.data;
      const requestKey = clientOrderId
        ? "key:" + clientOrderId
        : "request:" + clientId;
      const command = { type: cmd.type, data: cmd.data } as Command;
      const prior = await prisma.exchangeEvent.findUnique({
        where: { userId_requestKey: { userId, requestKey } },
        select: { receipt: true, command: true },
      });
      if (prior) {
        parent?.setAttribute("arcline.retry", true);
        if (!sameRequest(prior.command as unknown as Command, command))
          return {
            clientId,
            ok: false,
            status: 409,
            error: "Idempotency key already used for a different request",
          };
        return { clientId, ...(prior.receipt as unknown as Receipt) };
      }
      return {
        clientId,
        ...(await this.write(state, command, requestKey, parent)),
      };
    } catch (error) {
      this.state = undefined;
      throw error;
    }
  }
  depth(market: OrderBookKey) {
    if (!this.state) throw new Error("Exchange unavailable");
    return this.state.engine.depth(market);
  }
}
