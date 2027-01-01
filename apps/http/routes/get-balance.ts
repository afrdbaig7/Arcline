import type { Request, Response } from "express";
import { dispatch } from "../dispatch";

export async function getBalance(req: Request, res: Response) {
  return dispatch(res, {
    type: "get_user_balance",
    data: { userId: req.userId },
  });
}

export async function getAccount(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  return dispatch(res, { type: "get_account", data: { userId: req.userId } });
}

export function getPerformance(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  return dispatch(res, {
    type: "get_performance",
    data: { userId: req.userId },
  });
}
