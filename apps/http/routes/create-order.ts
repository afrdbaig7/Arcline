import { createOrderSchema, zodErrorMessage } from "@repo/common/common";
import type { Request, Response } from "express";
import { dispatch } from "../dispatch";

export async function createOrder(req: Request, res: Response) {
  const { data, error, success } = createOrderSchema.safeParse({
    ...req.body,
    userId: req.userId,
    orderId: crypto.randomUUID(),
    way: "MANUAL",
    market: req.body?.market ?? "SPOT",
    replaceOrderId: req.params.orderId,
    clientOrderId: req.get("Idempotency-Key") ?? req.body?.clientOrderId,
  });
  if (!success)
    return res.status(400).json({ message: zodErrorMessage({ error }) });
  return dispatch(res, { type: "create_order", data });
}
