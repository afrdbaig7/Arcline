import type { Request, Response } from "express";
import { dispatch } from "../dispatch";
import { getSymbolDepthSchema, zodErrorMessage } from "@repo/common/common";
export async function getSymbolDepth(req: Request, res: Response) {
  const { success, data, error } = getSymbolDepthSchema.safeParse(req.params);
  if (!success)
    return res.status(400).json({ message: zodErrorMessage({ error }) });
  return dispatch(res, { type: "get_depth", data });
}
