import { requestKeySchema } from "@repo/common/common";
import type { Request, Response } from "express";
import { dispatch } from "../dispatch";
import { addBalanceSchema, zodErrorMessage } from "@repo/common/common";
export async function addBalance(req: Request, res: Response) {
  const { success, data, error } = addBalanceSchema.safeParse(req.body);
  if (!success)
    return res.status(400).json({ message: zodErrorMessage({ error }) });
  const key = requestKeySchema.safeParse(req.get("Idempotency-Key"));
  if (!key.success)
    return res.status(400).json({ message: "Invalid idempotency key" });
  return dispatch(res, {
    type: "add_user_balance",
    data: { clientOrderId: key.data, userId: req.userId, amount: data.amount },
  });
}
