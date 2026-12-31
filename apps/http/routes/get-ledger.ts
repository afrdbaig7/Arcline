import type { Request, Response } from "express";
import { prisma } from "@repo/db/db";
import type { LedgerPage } from "@repo/common/common";

export async function getLedger(req: Request, res: Response) {
  const cursor = req.query.before;
  const match =
    typeof cursor === "string" && /^(\d{1,19})\.(\d{1,10})$/.exec(cursor);
  if (
    cursor !== undefined &&
    (!match ||
      BigInt(match[1]!) > 9223372036854775807n ||
      Number(match[2]) > 2147483647)
  )
    return res.status(400).json({ message: "Invalid ledger cursor" });
  const available = req.userId + ":available",
    reserved = req.userId + ":reserved";
  const accounts = [available, reserved];
  const sequence = match ? BigInt(match[1]!) : 0n;
  const before = match
    ? {
        OR: [
          { sequence: { lt: sequence } },
          { sequence, line: { lt: Number(match[2]) } },
        ],
      }
    : {};
  const rows = await prisma.ledgerTransfer.findMany({
    where: {
      AND: [
        {
          OR: [{ source: { in: accounts } }, { destination: { in: accounts } }],
        },
        before,
      ],
    },
    include: { event: { select: { recordedAt: true } } },
    orderBy: [{ sequence: "desc" }, { line: "desc" }],
    take: 31,
  });
  const entries = rows.slice(0, 30).map((row) => {
    const change = (account: string) =>
      row.destination === account
        ? Number(row.amount)
        : row.source === account
          ? -Number(row.amount)
          : 0;
    return {
      id: row.sequence + "." + row.line,
      time: row.event.recordedAt.toISOString(),
      asset: row.asset,
      reason: row.reason,
      available: change(available),
      reserved: change(reserved),
      reference: ["TRADE", "RESERVE", "RELEASE"].includes(row.reason)
        ? row.reference
        : null,
    };
  });
  const result: LedgerPage = {
    entries,
    next: rows.length > 30 ? entries.at(-1)!.id : null,
  };
  res.set("Cache-Control", "private, no-store");
  return res.json(result);
}
