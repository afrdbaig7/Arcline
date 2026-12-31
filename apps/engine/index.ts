import {
  ORDER_ENGINE_STREAM_CONFIGS,
  type RedisQueueData,
  type EngineResponse,
} from "@repo/common/common";
import { consume, publish } from "@repo/redis/redis";
import { Exchange } from "./journal";

const exchange = new Exchange();
console.log("Exchange recovered", await exchange.start());
await consume<RedisQueueData>(ORDER_ENGINE_STREAM_CONFIGS, async (command) => {
  let result: EngineResponse;
  try {
    result = await exchange.handle(command);
  } catch (error) {
    console.error("Exchange transaction unavailable", error);
    result = {
      clientId: command.clientId,
      ok: false,
      status: 503,
      error: "Unable to confirm. Retry with the same idempotency key.",
    };
  }
  // Redis delivery may repeat after a crash. A committed command returns its
  // saved receipt, including when the crash happened before the initial reply.
  if (
    result.ok &&
    (command.type === "create_order" || command.type === "cancel_order")
  ) {
    await publish("arcline:depth", exchange.depth());
  }
  await publish(command.responseStream, result);
});
