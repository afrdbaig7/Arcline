"use client";
import { useEffect, useState, useId } from "react";
import type { ClientOrderBook, Candle } from "@repo/common/common";
import { HTTP_URL } from "@/utils";

export function topPrices(book: ClientOrderBook) {
  const bid = book.bids.at(-1)?.price;
  const ask = book.asks[0]?.price;
  return {
    bid,
    ask,
    spread:
      bid !== undefined && ask !== undefined
        ? (Math.round(ask * 100) - Math.round(bid * 100)) / 100
        : undefined,
  };
}

export function useSnapshot() {
  const [data, setData] = useState<{
    book: ClientOrderBook;
    candles: Candle[];
  } | null>(null);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    let next: number;
    async function fetchMarket(path: string) {
      const result = await fetch(HTTP_URL + path, {
        signal: controller.signal,
        cache: "no-store",
      });
      if (!result.ok) throw Error("Exchange unavailable");
      return result.json();
    }
    async function update() {
      try {
        if (!document.hidden) {
          const [depth, history] = await Promise.all([
            fetchMarket("/depth/INR-AXIS"),
            fetchMarket("/klines?market=AXIS&interval=1h"),
          ]);
          if (active)
            setData({
              book: depth.orderbookToSend,
              candles: history.candles.slice(-24),
            });
        }
      } catch {
        if (active) setData(null);
      }
      if (active) next = window.setTimeout(update, 10000);
    }
    void update();
    return () => {
      active = false;
      window.clearTimeout(next);
      controller.abort();
    };
  }, []);
  return data;
}
export type Snapshot = ReturnType<typeof useSnapshot>;

export function Spark({ values }: { values: number[] }) {
  const id = useId();
  if (values.length < 2) return null;
  const low = Math.min(...values),
    high = Math.max(...values);
  const points = values.map((n, i) => [
    (i * 124) / (values.length - 1),
    high === low ? 22 : 39 - (34 * (n - low)) / (high - low),
  ]);
  const path = "M" + points.map((p) => p.join(",")).join(" L");
  return (
    <svg aria-hidden="true" viewBox="-3 0 134 46" className="spark" fill="none">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".36" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={path + " V46 H0Z"} fill={`url(#${id})`} />
      <path
        className="spark-line"
        d={path}
        pathLength="1"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="2"
      />
      <circle
        className="spark-point"
        cx="124"
        cy={points.at(-1)?.[1]}
        r="3"
        fill="currentColor"
      />
    </svg>
  );
}
