import { engineProgress } from "./monitor";
import { createClient } from "redis";
import {
  ORDER_ENGINE_STREAM_CONFIGS,
  HTTP_BACKEND_STREAM_CONFIGS,
  type EngineResponse,
  type RedisQueueData,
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

// A single subscription per HTTP process. Match the request before resolving it.
const pending = new Map<string, (r: EngineResponse) => void>();
let ready: ReturnType<typeof subscribe> | undefined;
export function request(
  command: RedisQueueData,
  timeout = 5000,
  traceparent?: string,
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
            ...(traceparent ? { traceparent } : {}),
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

export type Publication = { channel: string; payload: unknown };
type Stream = typeof ORDER_ENGINE_STREAM_CONFIGS;
// One ordered consumer for each service. Retry pending work before reading new entries.
export async function consume<T>(
  stream: Stream,
  handle: (
    data: T,
    enqueuedAt: number,
    traceparent?: string,
  ) => Promise<Publication[]>,
) {
  const { group_name: group, stream: key } = stream;
  const reader = client.duplicate();
  reader.on("error", (error) => console.error("Redis reader error", error));
  await reader.connect();
  let needsGroup = true;
  let recovering = true;
  let prepared: { id: string; publications: Publication[] } | undefined;
  for (;;) {
    try {
      if (needsGroup) {
        try {
          await client.xGroupCreate(key, group, "0", { MKSTREAM: true });
        } catch (error) {
          if (!String(error).includes("BUSYGROUP")) throw error;
        }
        needsGroup = false;
      }
      const reply = await reader.xReadGroup(
        group,
        "primary",
        { key, id: recovering ? "0" : ">" },
        { COUNT: 32, BLOCK: 2000 },
      );
      engineProgress();
      const entries = Array.isArray(reply)
        ? (
            reply[0] as
              | {
                  messages: {
                    id: string;
                    message: { data: string; traceparent?: string };
                  }[];
                }
              | undefined
          )?.messages
        : undefined;
      if (!entries?.length) {
        recovering = false;
        prepared = undefined;
        continue;
      }
      // Prefetch only already queued work. Keep execution and replies ordered
      // and commit each command independently before retiring its stream entry.
      for (const entry of entries) {
        if (prepared?.id !== entry.id) {
          const publications = await handle(
            JSON.parse(entry.message.data),
            Number(entry.id.split("-")[0]),
            entry.message.traceparent,
          );
          prepared = { id: entry.id, publications };
        }
        const batch = client.multi();
        for (const { channel, payload } of prepared.publications)
          batch.publish(channel, JSON.stringify(payload));
        await batch.xAck(key, group, entry.id).xDel(key, entry.id).exec();
        prepared = undefined;
      }
    } catch (error) {
      console.error("Retrying stream", key, error);
      if (String(error).includes("NOGROUP")) {
        needsGroup = true;
        prepared = undefined;
      }
      recovering = true;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}
