import {
  getSymbolDepthSchema,
  HTTP_BACKEND_STREAM_CONFIGS,
  ORDER_ENGINE_STREAM_CONFIGS,
  zodErrorMessage,
  publicOrderBook,
  type UserBasedOrderBook,
  type OrderBookKey,
  type EngineResponse,
} from "@repo/common/common";
import { redisManager } from "@repo/redis/redis";
import type { Request, Response } from "express";

export async function getSymbolDepth(req: Request, res: Response) {
  const { success, data, error } = getSymbolDepthSchema.safeParse(req.params);

  if (!success) {
    res
      .status(411)
      .json({ message: "invalid inputs", error: zodErrorMessage({ error }) });
    return;
  }

  const clientId = crypto.randomUUID();
  const response = await redisManager.waitForData(
    HTTP_BACKEND_STREAM_CONFIGS.group_name,
    HTTP_BACKEND_STREAM_CONFIGS.consumer_grp,
    HTTP_BACKEND_STREAM_CONFIGS.stream,

    ORDER_ENGINE_STREAM_CONFIGS.stream,
    {
      type: "http-to-engine",
      data: {
        type: "get_depth",
        data,
        clientId,
        responseStream: HTTP_BACKEND_STREAM_CONFIGS.stream,
        responseGroup: HTTP_BACKEND_STREAM_CONFIGS.group_name,
      },
    },
  );

  const finalData = JSON.parse(
    response.messages[0]?.message.data ?? "{}",
  ) as EngineResponse<UserBasedOrderBook[OrderBookKey]>;

  if (finalData.clientId !== clientId) {
    return res.status(503).json({ message: "Depth is unavailable" });
  }
  if (!finalData.ok || !finalData.data) {
    return res.status(400).json(finalData.error);
  }
  return res.status(201).json({
    message: finalData.data.message,
    orderbookToSend: publicOrderBook(finalData.data.data),
  });
}
