import {
  getKlinesSchema,
  zodErrorMessage,
  type Candle,
} from "@repo/common/common";
import { prisma } from "@repo/db/db";
import type { Request, Response } from "express";
import { type UTCTimestamp } from "lightweight-charts";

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
  const bucketSize = INTERVALS[interval];

  const fills = await prisma.fill.findMany({
    where: {
      asset: market,
    },
    orderBy: [{ createdAt: "asc" }, { sequence: "asc" }],
  });

  const candlesMap = new Map<number, Candle>();

  if (fills.length >= 1) {
    const time = (f: (typeof fills)[number]) =>
      (f.chartTime ?? f.createdAt).getTime();
    for (const fill of fills.sort((a, b) => time(a) - time(b))) {
      const timestamp = time(fill);

      const bucket = Math.floor(timestamp / bucketSize) * bucketSize;

      if (!candlesMap.has(bucket)) {
        candlesMap.set(bucket, {
          timestamp: (bucket / 1000) as UTCTimestamp,
          open: Number(fill.price),
          high: Number(fill.price),
          low: Number(fill.price),
          close: Number(fill.price),
          volume: fill.filledQty,
        });

        continue;
      }

      const candle = candlesMap.get(bucket);

      candle!.high = Math.max(candle!.high, Number(fill.price));
      candle!.low = Math.min(candle!.low, Number(fill.price));
      candle!.close = Number(fill.price);
      candle!.volume += fill.filledQty;
    }

    return Array.from(candlesMap.values());
  }

  return [];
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
