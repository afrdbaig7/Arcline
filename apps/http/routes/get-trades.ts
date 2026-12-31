import type { Request, Response } from "express";
import { dispatch } from "../dispatch";
export async function getTrades(req: Request, res: Response) {
  const market = req.query.market ?? "AXIS";
  if (market !== "AXIS" && market !== "TATA")
    return res.status(400).json({ message: "Unknown instrument" });
  const { limit } = req.query;
  if (
    limit !== undefined &&
    (typeof limit !== "string" ||
      !/^[1-9][0-9]{0,3}$/.test(limit) ||
      Number(limit) > 1000)
  )
    return res.status(400).json({ message: "Limit must be 1 to 1000" });
  return dispatch(res, {
    type: "get_trades",
    data: { market, limit: limit === undefined ? undefined : Number(limit) },
  });
}
