import { WebSocketServer } from "ws";
import { subscribe } from "@repo/redis/redis";
import { wsUserManager } from "./wsUserManager";

await subscribe("arcline:depth", (message) =>
  wsUserManager.broadcastOrderBook(JSON.parse(message)),
);
const wss = new WebSocketServer({
  port: Number(process.env.WS_PORT ?? 8080),
  host: process.env.CEX_BIND_HOST,
});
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
