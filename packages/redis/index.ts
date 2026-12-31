import { createClient } from "redis";
import {
  ORDER_ENGINE_STREAM_CONFIGS,
  COMMON_STREAM_CONFIGS,
  HTTP_BACKEND_STREAM_CONFIGS,
  type EngineResponse,
  type RedisQueueData,
  type RedisDbQueueData,
} from "@repo/common/common";

const url = process.env.REDIS_URL;
const client = createClient({ url, disableOfflineQueue: true });
client.on("error", (error) => console.error("Redis command error", error));
await client.connect();

export async function subscribe(
  channel: string,
  receive: (message: string) => void,
) {
  const subscriber = client.duplicate();
  subscriber.on("error", (error) =>
    console.error("Redis subscription error", error),
  );
  await subscriber.connect();
  await subscriber.subscribe(channel, receive);
  return subscriber;
}

export async function publish(channel: string, event: unknown) {
  await client.publish(channel, JSON.stringify(event));
}

// A single subscription per HTTP process. Match the request before resolving it.
const pending = new Map<string, (r: EngineResponse) => void>();
let ready: ReturnType<typeof subscribe> | undefined;
export function request(
  command: RedisQueueData,
  timeout = 5000,
): Promise<EngineResponse> {
  const { clientId } = command;
  return new Promise((resolve) => {
    const finish = (response: EngineResponse) => {
      clearTimeout(timer);
      pending.delete(clientId);
      resolve(response);
    };
    const timer = setTimeout(
      () =>
        finish({
          clientId,
          ok: false,
          status: 504,
          error: "Exchange timeout. Retry with the same order key.",
        }),
      timeout,
    );
    pending.set(clientId, finish);
    ready ??= subscribe(HTTP_BACKEND_STREAM_CONFIGS.stream, (message) => {
      const r: EngineResponse = JSON.parse(message);
      pending.get(r.clientId)?.(r);
    }).catch((error) => {
      ready = undefined;
      throw error;
    });
    void ready
      .then(async () => {
        if (pending.has(clientId))
          await client.xAdd(ORDER_ENGINE_STREAM_CONFIGS.stream, "*", {
            data: JSON.stringify(command),
          });
      })
      .catch(() =>
        finish({
          clientId,
          ok: false,
          status: 503,
          error: "Exchange unavailable",
        }),
      );
  });
}

export async function persist(event: RedisDbQueueData) {
  await client.xAdd(COMMON_STREAM_CONFIGS.stream, "*", {
    data: JSON.stringify(event),
  });
}

type Stream = typeof ORDER_ENGINE_STREAM_CONFIGS;
// One ordered consumer for each service. Retry pending work before reading new entries.
export async function consume<T>(
  stream: Stream,
  handle: (data: T) => Promise<void>,
) {
  const { group_name: group, stream: key } = stream;
  const reader = client.duplicate();
  reader.on("error", (error) => console.error("Redis reader error", error));
  await reader.connect();
  try {
    await client.xGroupCreate(key, group, "0", { MKSTREAM: true });
  } catch (error) {
    if (!String(error).includes("BUSYGROUP")) throw error;
  }
  let recovering = true;
  let handled: string | undefined;
  for (;;) {
    try {
      const reply = await reader.xReadGroup(
        group,
        "primary",
        { key, id: recovering ? "0" : ">" },
        { COUNT: 1, BLOCK: 2000 },
      );
      const entry = Array.isArray(reply)
        ? (
            reply[0] as
              | { messages: { id: string; message: { data: string } }[] }
              | undefined
          )?.messages[0]
        : undefined;
      if (!entry) {
        recovering = false;
        continue;
      }
      // If only the acknowledgement failed, retry it without executing the command again.
      if (handled !== entry.id) {
        await handle(JSON.parse(entry.message.data));
        handled = entry.id;
      }
      // These are single-consumer-group work queues. Retire only acknowledged work.
      await client
        .multi()
        .xAck(key, group, entry.id)
        .xDel(key, entry.id)
        .exec();
      handled = undefined;
    } catch (error) {
      console.error("Retrying stream", key, error);
      recovering = true;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}
