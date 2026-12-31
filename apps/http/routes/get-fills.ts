import type { Request, Response } from "express";
import { dispatch } from "../dispatch";

export async function getFills(req: Request, res: Response) {
  return dispatch(res, { type: "get_fills", data: { userId: req.userId } });
}
