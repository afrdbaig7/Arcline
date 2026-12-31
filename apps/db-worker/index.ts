import { recover, report } from "@repo/engine/audit";
import { setTimeout as wait } from "node:timers/promises";
import { monitor, publishAudit } from "@repo/redis/monitor";
import { AuditAlerts } from "./alerts";

const interval = Number(process.env.ARCLINE_AUDIT_MS ?? 60000);
if (!Number.isSafeInteger(interval) || interval < 1000)
  throw new Error("Invalid ARCLINE_AUDIT_MS");
monitor("audit");
const alerts = new AuditAlerts();
// Allow the engine to create the opening journal before the first pass.
await wait(2000);
for (;;) {
  const start = performance.now();
  let sequence: string | null = null;
  try {
    const verified = report(await recover());
    sequence = verified.sequence;
    console.log("Reconciliation passed", verified);
  } catch (error) {
    console.error("RECONCILIATION FAILED", error);
  }
  const ok = sequence !== null;
  void publishAudit(
    {
      at: Date.now(),
      ok,
      sequence,
      durationMs: Math.round(performance.now() - start),
    },
    interval,
  );
  void alerts.update(ok);
  await wait(interval);
}
