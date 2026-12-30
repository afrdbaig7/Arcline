import { publicOrderBook, type UserBasedOrderBook } from "@repo/common/common";
import { WebSocket } from "ws";

class WsUserManager {
  private static instance: WsUserManager;
  private readonly users = new Set<WebSocket>();

  static getInstance(): WsUserManager {
    if (!WsUserManager.instance) WsUserManager.instance = new WsUserManager();
    return WsUserManager.instance;
  }

  add(user: WebSocket) {
    this.users.add(user);
  }

  remove(user: WebSocket) {
    this.users.delete(user);
  }

  broadcastOrderBook(orderbook: UserBasedOrderBook) {
    const message = JSON.stringify({
      type: "order_book",
      data: publicOrderBook(orderbook.AXIS),
    });
    this.users.forEach((user) => {
      if (user.readyState === WebSocket.OPEN) user.send(message);
    });
  }
}

export const wsUserManager = WsUserManager.getInstance();
