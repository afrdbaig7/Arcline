import type { Request, Response } from "express";
import { dispatch } from "../dispatch";

export async function getBalance(req: Request, res: Response) {
  return dispatch(res, {
    type: "get_user_balance",
    data: { userId: req.userId },
  });
}
