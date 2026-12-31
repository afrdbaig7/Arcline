import { WebSocket } from "ws";
import type { ClientOrderBook, OrderBookKey } from "@repo/common/common";

type Subscription = {
  market: OrderBookKey;
  accountHints: boolean;
  sending: boolean;
  next?: string;
};
export class WsUserManager {
  private readonly users = new Map<WebSocket, Subscription>();
  private readonly listeners: Record<OrderBookKey, Set<WebSocket>> = {
    AXIS: new Set(),
    TATA: new Set(),
  };
  private readonly hints: Record<OrderBookKey, Set<WebSocket>> = {
    AXIS: new Set(),
    TATA: new Set(),
  };
  private readonly timers = new Map<
    OrderBookKey,
    ReturnType<typeof setTimeout>
  >();

  add(user: WebSocket, symbol: string, accountHints = false) {
    if (symbol !== "INR-AXIS" && symbol !== "INR-TATA") {
      user.close(1008, "Unknown market");
      return;
    }
    this.remove(user);
    const market = symbol === "INR-AXIS" ? "AXIS" : "TATA";
    this.users.set(user, { market, accountHints, sending: false });
    this.listeners[market].add(user);
    if (accountHints) this.hints[market].add(user);
  }
  remove(user: WebSocket) {
    const prior = this.users.get(user);
    if (!prior) return;
    this.listeners[prior.market].delete(user);
    this.hints[prior.market].delete(user);
    this.users.delete(user);
  }

  // Depth frames contain the full book. A slow socket needs only the latest
  // pending snapshot. Never apply this policy to order receipts or fills.
  private send(user: WebSocket, frame: string) {
    const sub = this.users.get(user);
    if (!sub || user.readyState !== WebSocket.OPEN) return;
    if (sub.sending) {
      sub.next = frame;
      return;
    }
    sub.sending = true;
    user.send(frame, (error) => {
      if (this.users.get(user) !== sub) return;
      if (error) {
        this.remove(user);
        user.terminate();
        return;
      }
      sub.sending = false;
      if (sub.next) {
        const next = sub.next;
        sub.next = undefined;
        this.send(user, next);
      }
    });
  }

  broadcastOrderBook(books: Partial<Record<OrderBookKey, ClientOrderBook>>) {
    for (const market of ["AXIS", "TATA"] as const) {
      if (!books[market]) continue;
      if (this.listeners[market].size) {
        const frame = JSON.stringify({
          type: "order_book",
          data: books[market],
        });
        for (const user of this.listeners[market]) this.send(user, frame);
      }
      // INR is shared between markets. A signed-in desk may request a small
      // refresh hint when another market moves. It contains no account data.
      const other = market === "AXIS" ? "TATA" : "AXIS";
      if (this.hints[other].size && !this.timers.has(other)) {
        this.timers.set(
          other,
          setTimeout(() => {
            this.timers.delete(other);
            for (const user of this.hints[other]) {
              if (!this.users.get(user)?.sending)
                this.send(user, '{"type":"refresh_account"}');
            }
          }, 500),
        );
      }
    }
  }
}
export const wsUserManager = new WsUserManager();
