import ports from "@repo/terminal/ports.json";
// Reserve a separate loopback origin for disposable, multi-user simulations.
export const sharedSimulation =
  typeof window !== "undefined" &&
  ["http://127.0.0.1:" + ports.web, "http://localhost:" + ports.web].includes(
    window.location.origin,
  );
export const HTTP_URL = sharedSimulation
  ? "http://127.0.0.1:" + ports.api
  : process.env.NEXT_PUBLIC_HTTP_URL || "http://localhost:4000";
export const WS_URL = sharedSimulation
  ? "ws://127.0.0.1:" + ports.ws
  : process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:8080";

export const tradePath = "/trade/INR-AXIS";

export function decimal(value: number) {
  return value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
