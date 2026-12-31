import { counters } from "@repo/redis/metrics";
import { begin, end, SpanKind, traceparent } from "@repo/redis/trace";
import { request } from "@repo/redis/redis";
import {
  HTTP_BACKEND_STREAM_CONFIGS as replies,
  type RedisQueueData,
} from "@repo/common/common";
import type { Response } from "express";
type Payload<T> = T extends RedisQueueData ? Pick<T, "type" | "data"> : never;
export async function dispatch(res: Response, cmd: Payload<RedisQueueData>) {
  const start = performance.now();
  const order = cmd.type === "create_order";
  const span =
    order || cmd.type === "cancel_order"
      ? begin("http." + cmd.type, SpanKind.SERVER)
      : undefined;
  if (span) res.set("X-Trace-Id", span.spanContext().traceId);
  const queued = span
    ? begin("redis.request", SpanKind.PRODUCER, span)
    : undefined;
  const response = await request(
    {
      ...cmd,
      clientId: crypto.randomUUID(),
      responseStream: replies.stream,
      responseGroup: replies.group_name,
    },
    5000,
    traceparent(queued),
  );
  const failed = !response.ok && (response.status ?? 400) >= 500;
  if (order) {
    counters.observe("order", performance.now() - start);
    counters.add(response.ok ? "accepted" : failed ? "failed" : "rejected");
  }
  span?.setAttribute(
    "http.response.status_code",
    response.ok ? (order ? 201 : 200) : (response.status ?? 400),
  );
  end(queued, failed);
  end(span, failed);
  if (!response.ok)
    return res.status(response.status ?? 400).json({ message: response.error });
  if (cmd.type === "get_depth")
    return res.json({
      message: "Depth snapshot",
      orderbookToSend: response.data?.data,
    });
  return res
    .status(cmd.type === "create_order" ? 201 : 200)
    .json(response.data);
}
