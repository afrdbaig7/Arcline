"use client";
import { sharedSimulation } from "@/utils";
import { useHydrated } from "./use-hydrated";

export default function SimulationNotice() {
  const mounted = useHydrated();
  if (!mounted || !sharedSimulation) return null;
  return (
    <div
      role="status"
      style={{
        background: "#2d2641",
        color: "#e4dcff",
        fontSize: 13,
        textAlign: "center",
        padding: "8px 14px",
      }}
    >
      <strong>Simulated exchange</strong> · Synthetic orders and virtual funds.
      This session is erased on shutdown.
    </div>
  );
}
