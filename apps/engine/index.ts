import { monitor } from "@repo/redis/monitor";
import { counters } from "@repo/redis/metrics";
import { startTracing, begin, end, SpanKind } from "@repo/redis/trace";
import {
  ORDER_ENGINE_STREAM_CONFIGS,
  type RedisQueueData,
  type EngineResponse,
  type Order,
} from "@repo/common/common";
import { consume, type Publication } from "@repo/redis/redis";
import { Exchange } from "./journal";

monitor("engine");
startTracing("engine");
const exchange = new Exchange();
console.log("Exchange recovered", await exchange.start());
await consume<RedisQueueData>(
  ORDER_ENGINE_STREAM_CONFIGS,
  async (command, enqueuedAt, parent) => {
    const start = performance.now();
    counters.observe("queue", Date.now() - enqueuedAt);
    const span = parent
      ? begin("engine.command", SpanKind.CONSUMER, parent)
      : undefined;
    let result: EngineResponse;
    try {
      result = await exchange.handle(command, span);
    } catch (error) {
      console.error("Exchange transaction unavailable", error);
      result = {
        clientId: command.clientId,
        ok: false,
        status: 503,
        error: "Unable to confirm. Retry with the same idempotency key.",
      };
    }
    counters.observe("engine", performance.now() - start);
    span?.setAttribute("arcline.accepted", result.ok);
    end(span, !result.ok && (result.status ?? 400) >= 500);
    // Redis delivery may repeat after a crash. A committed command returns its
    // saved receipt, including when the crash happened before the initial reply.
    const publications: Publication[] = [];
    if (
      result.ok &&
      (command.type === "create_order" || command.type === "cancel_order")
    ) {
      const market =
        command.type === "create_order"
          ? command.data.symbol === "INR/AXIS"
            ? "AXIS"
            : "TATA"
          : (result.data!.data as Order).market;
      publications.push({
        channel: "arcline:depth",
        payload: { [market]: exchange.depth(market) },
      });
    }
    publications.push({ channel: command.responseStream, payload: result });
    return publications;
  },
);
