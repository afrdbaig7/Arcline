import type { Request, Response } from "express";
import { dispatch } from "../dispatch";
import { addBalanceSchema, zodErrorMessage } from "@repo/common/common";
export async function addBalance(req: Request, res: Response) {
  const { success, data, error } = addBalanceSchema.safeParse(req.body);
  if (!success)
    return res.status(400).json({ message: zodErrorMessage({ error }) });
  return dispatch(res, {
    type: "add_user_balance",
    data: { userId: req.userId, amount: data.amount },
  });
}
