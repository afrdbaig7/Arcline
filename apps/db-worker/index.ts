import { recover, report } from "@repo/engine/audit";
import { setTimeout as wait } from "node:timers/promises";

// The matching process commits all writes. Independently replay and compare
// the projections at a consistent cut, without taking a lock on the live book.
const interval = Number(process.env.ARCLINE_AUDIT_MS ?? 60000);
if (!Number.isSafeInteger(interval) || interval < 1000)
  throw new Error("Invalid ARCLINE_AUDIT_MS");
for (;;) {
  await wait(interval);
  try {
    console.log("Reconciliation passed", report(await recover()));
  } catch (error) {
    console.error("RECONCILIATION FAILED", error);
  }
}
