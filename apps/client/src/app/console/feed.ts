import { useEffect, useState } from "react";
import type { Candle, ClientOrderBook, Trade } from "@repo/common/common";
import {
  symbols,
  type Market,
  type Account,
  type Period,
  type Symbol,
} from "@repo/terminal";
import { WS_URL } from "@/utils";

export type Snapshot = { book: ClientOrderBook; bars: Candle[] };
type Frame = {
  AXIS: Snapshot;
  TATA: Snapshot;
  tape: Trade[];
  account?: Account;
  period: Period;
  asset: Symbol;
  time: Date;
  warnings: string[];
};
export function useFeed(
  market: Market,
  local: boolean,
  privateData: boolean,
  asset: Symbol,
  period: Period,
  revision: number,
) {
  const [frame, update] = useState<Frame>();
  const [error, warn] = useState("");
  useEffect(() => {
    let stopped = false,
      running = false,
      again = false,
      socket: WebSocket | undefined;
    let scheduled: ReturnType<typeof setTimeout> | undefined;
    function refresh() {
      if (!scheduled && !stopped)
        scheduled = setTimeout(() => {
          scheduled = undefined;
          void read();
        }, 240);
    }
    async function read() {
      if (stopped) return;
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const warnings: string[] = [];
        async function snapshot(s: Symbol) {
          const [book, bars] = await Promise.all([
            market.book(s),
            market.candles(s, period).catch(() => {
              warnings.push(s + " chart unavailable");
              return [];
            }),
          ]);
          return { book, bars };
        }
        const [AXIS, TATA, tape, account] = await Promise.all([
          snapshot("AXIS"),
          snapshot("TATA"),
          market.trades(asset),
          privateData
            ? market.account().catch((e) => {
                warnings.push(e.message);
                return undefined;
              })
            : undefined,
        ]);
        if (!stopped) {
          update({
            AXIS,
            TATA,
            tape,
            account,
            asset,
            period,
            time: new Date(),
            warnings,
          });
          warn("");
        }
      } catch {
        if (!stopped) warn("Exchange unavailable. Retrying automatically.");
      } finally {
        running = false;
        if (again) {
          again = false;
          refresh();
        }
      }
    }
    void read();
    if (local)
      return () => {
        stopped = true;
      };
    let retry: ReturnType<typeof setTimeout>;
    function subscribe() {
      if (stopped) return;
      try {
        const client = new WebSocket(WS_URL);
        socket = client;
        client.onopen = () => {
          for (const s of symbols)
            client.send(
              JSON.stringify({
                type: "SUBSCRIBE",
                payload: { symbol: "INR-" + s },
              }),
            );
        };
        client.onmessage = refresh;
        client.onclose = () => {
          if (!stopped) retry = setTimeout(subscribe, 4500);
        };
      } catch {
        /* HTTP polling remains available. */
      }
    }
    subscribe();
    const polling = setInterval(refresh, 6000);
    return () => {
      stopped = true;
      clearInterval(polling);
      clearTimeout(retry);
      clearTimeout(scheduled);
      socket?.close();
    };
  }, [market, local, privateData, asset, period, revision]);
  return { frame, warning: error || frame?.warnings.join(" · ") };
}
