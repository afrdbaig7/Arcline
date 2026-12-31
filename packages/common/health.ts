export type Health = {
  at: number;
  ready: boolean;
  services: Record<
    "api" | "database" | "redis" | "engine" | "feed" | "reconciliation",
    boolean
  >;
  queue: number | null;
  sequence: string | null;
  clients: number | null;
  audit: {
    at: number;
    ok: boolean;
    sequence: string | null;
    durationMs: number;
  } | null;
  recent: {
    second: number;
    orders: number;
    fills: number;
    failures: number;
    attempts: number;
    latencyMs: number | null;
  }[];
  latency: { p50: number | null; p95: number | null; p99: number | null };
};
export type TimelinePage = {
  events: {
    sequence: string;
    time: string;
    status: string;
    filled: number;
    qty: number;
    action: string;
    executions: number;
    units: number;
    value: number;
    triggered: boolean;
  }[];
  next: string | null;
};
