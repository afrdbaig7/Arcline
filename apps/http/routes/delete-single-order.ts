import type { Request, Response } from "express";
import { dispatch } from "../dispatch";
import { deleteSingleOrderSchema, zodErrorMessage } from "@repo/common/common";
export async function deleteSingleOrder(req: Request, res: Response) {
  const { success, data, error } = deleteSingleOrderSchema.safeParse(
    req.params,
  );
  if (!success)
    return res.status(400).json({ message: zodErrorMessage({ error }) });
  return dispatch(res, {
    type: "cancel_order",
    data: { orderId: data.orderId, userId: req.userId },
  });
}
