import type { Request, Response } from "express";
import type { Health } from "@repo/common/common";
import { prisma } from "@repo/db/db";
import { readMonitor } from "@repo/redis/monitor";
import { prometheus, windowStats } from "@repo/redis/metrics";

async function probe<T>(request: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 1200);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
async function collect() {
  const at = Date.now();
  const [monitor, head] = await Promise.all([
    probe(readMonitor(at)),
    probe(prisma.exchangeHead.findUnique({ where: { id: 1 } })),
  ]);
  const audit = monitor?.audit ?? null;
  const services = {
    api: true,
    database: !!head,
    redis: !!monitor,
    engine: !!monitor?.engine,
    feed: monitor?.clients != null,
    reconciliation: audit?.ok === true,
  };
  const health: Health = {
    at,
    services,
    ready: Object.values(services).every(Boolean),
    audit,
    sequence: head ? String(head.sequence) : null,
    queue: monitor?.queue ?? null,
    clients: monitor?.clients ?? null,
    recent: monitor?.recent ?? [],
    latency: monitor?.latency ?? windowStats([]).latency,
  };
  return { health, data: monitor?.data ?? {} };
}
// Coalesce scrapes, browser refreshes and readiness checks per API process.
let cached: ReturnType<typeof collect> | undefined;
let expires = 0;
function snapshot(res: Response) {
  res.set("Cache-Control", "no-store");
  if (!cached || Date.now() >= expires) {
    expires = Date.now() + 1500;
    cached = collect();
  }
  return cached;
}
export async function status(_req: Request, res: Response) {
  return res.json((await snapshot(res)).health);
}
export async function readiness(_req: Request, res: Response) {
  const {
    health: { ready },
  } = await snapshot(res);
  return res.status(ready ? 200 : 503).json({ ready });
}
export async function metrics(_req: Request, res: Response) {
  const { health, data } = await snapshot(res);
  return res
    .set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
    .send(prometheus(health, data));
}
