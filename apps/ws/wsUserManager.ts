import { WebSocket } from "ws";
import type { ClientOrderBook, OrderBookKey } from "@repo/common/common";

class WsUserManager {
  private users = new Map<WebSocket, OrderBookKey>();
  add(user: WebSocket, symbol: string) {
    if (symbol !== "INR-AXIS" && symbol !== "INR-TATA") {
      user.close(1008, "Unknown market");
      return;
    }
    this.users.set(user, symbol === "INR-AXIS" ? "AXIS" : "TATA");
  }
  remove(user: WebSocket) {
    this.users.delete(user);
  }
  broadcastOrderBook(books: Record<OrderBookKey, ClientOrderBook>) {
    const payload = (key: OrderBookKey) =>
      JSON.stringify({ type: "order_book", data: books[key] });
    const messages = { AXIS: payload("AXIS"), TATA: payload("TATA") };
    for (const [user, key] of this.users)
      if (user.readyState === WebSocket.OPEN) user.send(messages[key]);
  }
}
export const wsUserManager = new WsUserManager();
