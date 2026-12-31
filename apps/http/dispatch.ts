import { request } from "@repo/redis/redis";
import {
  HTTP_BACKEND_STREAM_CONFIGS as replies,
  type RedisQueueData,
} from "@repo/common/common";
import type { Response } from "express";
type Payload<T> = T extends RedisQueueData ? Pick<T, "type" | "data"> : never;
export async function dispatch(res: Response, cmd: Payload<RedisQueueData>) {
  const response = await request({
    ...cmd,
    clientId: crypto.randomUUID(),
    responseStream: replies.stream,
    responseGroup: replies.group_name,
  });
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
