import type { Request, Response } from "express";
import { dispatch } from "../dispatch";
export async function getTrades(req: Request, res: Response) {
  const market = req.query.market ?? "AXIS";
  if (market !== "AXIS" && market !== "TATA")
    return res.status(400).json({ message: "Unknown instrument" });
  return dispatch(res, { type: "get_trades", data: { market } });
}
