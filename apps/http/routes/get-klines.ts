import {
  getKlinesSchema,
  zodErrorMessage,
  type Candle,
} from "@repo/common/common";
import { prisma } from "@repo/db/db";
import type { Request, Response } from "express";

const INTERVALS = {
  "1m": 60 * 1000,
  "1h": 60 * 60 * 1000,
  "1d": 24 * 60 * 60 * 1000,
  "1w": 7 * 24 * 60 * 60 * 1000,
};

export async function generateCandles(
  market: "AXIS" | "TATA",
  interval: keyof typeof INTERVALS,
) {
  const seconds = INTERVALS[interval] / 1000;
  // Aggregate at the database, retaining the same epoch-aligned week boundary
  // and stable tie-breaking used for multiple fills at one timestamp.
  return prisma.$queryRaw<Candle[]>`
    WITH trades AS (
      SELECT "price", "filledQty", "sequence", "createdAt",
             COALESCE("chartTime","createdAt") AS at_time
      FROM "Fill" WHERE "asset" = ${market}::"orderMarket"
    )
    SELECT (floor(extract(epoch FROM at_time) / ${seconds}::integer) * ${seconds}::integer)::float8 AS "timestamp",
           (array_agg("price" ORDER BY at_time, "createdAt", "sequence"))[1]::float8 AS "open",
           max("price")::float8 AS high, min("price")::float8 AS low,
           (array_agg("price" ORDER BY at_time DESC, "createdAt" DESC, "sequence" DESC))[1]::float8 AS "close",
           sum("filledQty")::float8 AS volume
    FROM trades GROUP BY 1 ORDER BY 1
  `;
}

export async function getKlines(req: Request, res: Response) {
  const { success, data, error } = getKlinesSchema.safeParse(req.query);

  if (!success) {
    res.json({ message: "invalid inputs", data: zodErrorMessage({ error }) });
    return;
  }

  const { market, interval } = data;

  const candles = await generateCandles(market, interval);

  res.json({ candles });
}
