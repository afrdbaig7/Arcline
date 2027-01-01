import { createOrderSchema, zodErrorMessage } from "@repo/common/common";
import type { Request, Response } from "express";
import { dispatch } from "../dispatch";

export const createOrder = (req: Request, res: Response) =>
  processOrder(req, res, false);
export const previewOrder = (req: Request, res: Response) =>
  processOrder(req, res, true);
async function processOrder(req: Request, res: Response, preview: boolean) {
  const { data, error, success } = createOrderSchema.safeParse({
    ...req.body,
    userId: req.userId,
    orderId: crypto.randomUUID(),
    way: "MANUAL",
    market: req.body?.market ?? "SPOT",
    replaceOrderId: preview ? req.body?.replaceOrderId : req.params.orderId,
    clientOrderId: req.get("Idempotency-Key") ?? req.body?.clientOrderId,
  });
  if (!success)
    return res.status(400).json({ message: zodErrorMessage({ error }) });
  if (preview) {
    res.set("Cache-Control", "private, no-store");
    return dispatch(res, { type: "preview_order", data });
  }
  return dispatch(res, { type: "create_order", data });
}
