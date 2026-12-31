export const HTTP_URL =
  process.env.NEXT_PUBLIC_HTTP_URL || "http://localhost:4000";
export const WS_URL = process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:8080";

export const tradePath = "/trade/INR-AXIS";

export function decimal(value: number) {
  return value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
