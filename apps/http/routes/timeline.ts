import type { Request, Response } from "express";
import type { TimelinePage } from "@repo/common/common";
import { prisma } from "@repo/db/db";

// A single command can change several accounts. Never send the raw receipt,
// command, counterparties, or unrelated fills to a browser.
export async function timeline(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  const id = req.params.orderId;
  const before = req.query.before;
  if (
    typeof id !== "string" ||
    !id ||
    id.length > 128 ||
    (before !== undefined &&
      (typeof before !== "string" ||
        !/^\d{1,19}$/.test(before) ||
        BigInt(before) > 9223372036854775807n))
  )
    return res.status(400).json({ message: "Invalid timeline request" });
  const owner = await prisma.order.findFirst({
    where: { id, userId: req.userId },
    select: { id: true },
  });
  if (!owner) return res.status(404).json({ message: "Order not found" });
  const bound = before === undefined ? null : BigInt(String(before));
  const filter = JSON.stringify([{ id }]);
  type Row = TimelinePage["events"][number];
  const rows = await prisma.$queryRaw<Row[]>`
    WITH history AS (
      SELECT sequence, "recordedAt", command, effects->'orders' AS orders, effects->'fills' AS fills
      FROM "ExchangeEvent" WHERE effects->'orders' @> ${filter}::jsonb
      UNION ALL
      SELECT sequence, "recordedAt", command, command#>'{snapshot,orders}',command#>'{snapshot,fills}'
      FROM "ExchangeEvent" WHERE sequence=0 AND command#>'{snapshot,orders}' @> ${filter}::jsonb
    ), page AS (
      SELECT * FROM history WHERE (${bound}::bigint IS NULL OR sequence < ${bound}::bigint)
      ORDER BY sequence DESC LIMIT 31
    )
    SELECT p.sequence::text AS sequence,
      to_char(p."recordedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS time,
      o->>'status' AS status, (o->>'filledQty')::int AS filled,(o->>'qty')::int AS qty,
      CASE WHEN p.sequence=0 THEN 'Imported'
           WHEN command->>'type'='cancel_order' THEN 'Cancelled'
           WHEN command#>>'{data,replaceOrderId}'=${id} THEN 'Replaced'
           WHEN command#>>'{data,orderId}'=${id} THEN 'Submitted'
           WHEN o->>'status'='CANCELLED' THEN 'Cancelled'
           ELSE 'Execution' END AS action,
      coalesce((o->>'triggeredAt')::timestamp=p."recordedAt",false) AS triggered,
      f.executions,f.units,f.value
    FROM page p CROSS JOIN LATERAL jsonb_array_elements(p.orders) o
    CROSS JOIN LATERAL (
       SELECT count(*)::int AS executions,
         coalesce(sum((item->>'filledQty')::int),0)::float8 AS units,
         coalesce(sum((item->>'filledQty')::numeric*(item->>'price')::numeric),0)::float8 AS value
       FROM jsonb_array_elements(p.fills) item
       WHERE item->>'makerOrderId'=${id} OR item->>'takerOrderId'=${id}
    ) f
    WHERE o->>'id'=${id} AND o->>'userId'=${req.userId}
    ORDER BY p.sequence DESC`;
  const events = rows.slice(0, 30);
  const page: TimelinePage = {
    events,
    next: rows.length > 30 ? events.at(-1)!.sequence : null,
  };
  return res.json(page);
}
