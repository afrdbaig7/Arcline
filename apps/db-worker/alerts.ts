type Incident = "firing" | "resolved";
export class AuditAlerts {
  private firing = false;
  private pending: Incident[] = [];
  private delivering = false;
  constructor(private readonly url = process.env.ARCLINE_ALERT_WEBHOOK) {}
  async update(ok: boolean) {
    const failed = !ok;
    if (this.firing !== failed) {
      this.firing = !ok;
      const state = ok ? "resolved" : "firing";
      console[ok ? "info" : "error"]("Arcline reconciliation alert", state);
      // Keep the first undelivered failure and the latest state during outages.
      if (this.url)
        this.pending =
          this.pending[0] === "firing" && ok ? ["firing", "resolved"] : [state];
    }
    if (!this.url || this.delivering) return;
    this.delivering = true;
    try {
      while (this.pending.length) {
        const status = this.pending[0];
        const response = await fetch(this.url, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(3000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            alert: "ArclineReconciliationFailed",
            status,
          }),
        });
        await response.body?.cancel();
        if (!response.ok) throw Error("Delivery failed");
        if (this.pending[0] === status) this.pending.shift();
      }
    } catch {
      console.error(
        "Reconciliation webhook delivery failed, retrying at next check",
      );
    } finally {
      this.delivering = false;
    }
  }
}
