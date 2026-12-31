import type { Request, Response } from "express";
import { dispatch } from "../dispatch";
import { getOrdersSchema, zodErrorMessage } from "@repo/common/common";
export async function getOrders(req: Request, res: Response) {
  const { success, data, error } = getOrdersSchema.safeParse({
    open: req.query.open,
    userId: req.userId,
  });
  if (!success)
    return res.status(400).json({ message: zodErrorMessage({ error }) });
  return dispatch(res, { type: "get_orders", data });
}
