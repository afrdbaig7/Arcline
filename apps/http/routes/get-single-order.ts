import type { Request, Response } from "express";
import { dispatch } from "../dispatch";
import { getSingleOrderSchema, zodErrorMessage } from "@repo/common/common";
export async function getSingleOrder(req: Request, res: Response) {
  const { success, data, error } = getSingleOrderSchema.safeParse({
    ...req.params,
    userId: req.userId,
  });
  if (!success)
    return res.status(400).json({ message: zodErrorMessage({ error }) });
  return dispatch(res, { type: "get_order", data });
}
