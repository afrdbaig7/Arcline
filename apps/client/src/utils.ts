export const HTTP_URL =
  process.env.NEXT_PUBLIC_NODE_ENV === "production"
    ? "https://cex-http.amitesh.work"
    : "http://localhost:4000";
export const WS_URL =
  process.env.NEXT_PUBLIC_NODE_ENV === "production"
    ? "wss://cex-ws.amitesh.work"
    : "ws://localhost:8080";

export const tradePath = "/trade/INR-AXIS";

export function decimal(value: number) {
  return value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
