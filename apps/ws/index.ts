import { WebSocketServer, WebSocket } from "ws";
import { redisManager } from "@repo/redis/redis";
import {
  COMMON_STREAM_CONFIGS,
  type RedisDbQueueData,
} from "@repo/common/common";
import { wsUserManager } from "./wsUserManager";

async function main() {
  for (;;) {
    const res = await redisManager.getFromStream(
      COMMON_STREAM_CONFIGS.group_name,
      COMMON_STREAM_CONFIGS.consumer_grp,
      COMMON_STREAM_CONFIGS.stream,
    );

    if (!res) continue;

    const parsedResponse = JSON.parse(
      res.messages[0]!.message.data ?? "{}",
    ) as RedisDbQueueData;

    if (parsedResponse.type === "order_book") {
      redisManager.publishData2("AXIS", parsedResponse);
    }
  }
}

await redisManager.subscribe("AXIS", (message) => {
  if (message.type === "order_book") {
    wsUserManager.broadcastOrderBook(message.data.orderBook);
  }
});

const wss = new WebSocketServer({
  port: 8080,
  host: process.env.CEX_BIND_HOST,
});

wss.on("connection", (ws: WebSocket) => {
  ws.on("close", () => wsUserManager.remove(ws));

  ws.on("message", (data) => {
    try {
      if (JSON.parse(data.toString())?.type === "SUBSCRIBE")
        wsUserManager.add(ws);
    } catch {
      ws.close(1007, "Invalid JSON");
    }
  });
});

main();
