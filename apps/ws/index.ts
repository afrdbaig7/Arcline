import { monitor } from "@repo/redis/monitor";
import { WebSocketServer } from "ws";
import { subscribe } from "@repo/redis/redis";
import { wsUserManager } from "./wsUserManager";

const subscriber = await subscribe("arcline:depth", (message) =>
  wsUserManager.broadcastOrderBook(JSON.parse(message)),
);
const wss = new WebSocketServer({
  port: Number(process.env.WS_PORT ?? 8080),
  host: process.env.ARCLINE_BIND_HOST,
});
monitor("feed", () => (subscriber.isReady ? wss.clients.size : null));
wss.on("connection", (ws) => {
  ws.on("close", () => wsUserManager.remove(ws));
  ws.on("message", (data) => {
    try {
      const { type, payload } = JSON.parse(data.toString());
      if (type === "SUBSCRIBE")
        wsUserManager.add(
          ws,
          payload?.symbol ?? "INR-AXIS",
          payload?.accountHints === true,
        );
    } catch {
      ws.close(1007, "Invalid JSON");
    }
  });
});
