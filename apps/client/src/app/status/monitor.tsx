"use client";
import { useEffect, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  CircleCheck,
  CircleAlert,
  Clock3,
  Database,
  Radio,
  Server,
  ShieldCheck,
  Workflow,
} from "lucide-react";
import type { Health } from "@repo/common/common";
import { HTTP_URL, tradePath } from "@/utils";
import Link from "next/link";
import s from "./monitor.module.css";

const services = [
  ["api", "HTTP API", Server],
  ["engine", "Matching engine", Workflow],
  ["database", "PostgreSQL", Database],
  ["redis", "Redis stream", Activity],
  ["feed", "WebSocket feed", Radio],
  ["reconciliation", "Reconciliation", ShieldCheck],
] as const;
const fmt = (n?: number | null) =>
  n == null ? "—" : n.toLocaleString("en-IN");
const time = (at: number) => new Date(at).toLocaleTimeString("en-GB");
const latency = (n?: number | null) =>
  n == null ? "—" : n < 0 ? "> 30 s" : "≤ " + fmt(n) + " ms";

function Plot({
  samples,
  bounds,
}: {
  samples: Health["recent"];
  bounds?: Health["latency"];
}) {
  const [mode, setMode] = useState<"orders" | "fills" | "latencyMs">("orders");
  const [hover, setHover] = useState<number | null>(null);
  const values = samples.map((r) => r[mode]);
  const max = Math.max(1, ...values.map((n) => n ?? 0));
  const cap = Math.ceil(max);
  const unit = mode === "latencyMs" ? "ms" : mode + "/s";
  const current = hover == null ? null : samples[hover];
  const active = values.some((v) => v != null && v > 0);
  return (
    <section className={s.chart}>
      <div className={s.heading}>
        <h2>Order flow</h2>
        <div className={s.switches}>
          {(
            [
              ["orders", "Orders"],
              ["fills", "Fills"],
              ["latencyMs", "Latency"],
            ] as const
          ).map(([key, title]) => (
            <button
              key={key}
              aria-pressed={mode === key}
              onClick={() => setMode(key)}
            >
              {title}
            </button>
          ))}
        </div>
      </div>
      <div className={s.caption}>
        {mode === "latencyMs"
          ? "Mean dispatch to receipt"
          : "Committed " + mode + " per second"}
      </div>
      <div className={s.plot} onPointerLeave={() => setHover(null)}>
        <span className={s.scale}>{cap}</span>
        <div
          className={s.bars}
          role="img"
          aria-label={
            active
              ? "Peak " + max.toFixed(2) + " " + unit
              : "No recent activity"
          }
        >
          {values.map((n, i) => (
            <div key={samples[i]!.second} onPointerMove={() => setHover(i)}>
              <i style={{ height: ((n ?? 0) / cap) * 100 + "%" }} />
            </div>
          ))}
          {current && hover !== null && (
            <div
              className={s.tooltip}
              style={{
                left:
                  Math.max(14, Math.min(86, ((hover + 0.5) * 100) / 60)) + "%",
              }}
            >
              {time(current.second * 1000)} · {fmt(current[mode])} {unit}
            </div>
          )}
        </div>
        {!active && (
          <span className={s.quiet}>
            {samples.length
              ? "No orders in this window"
              : "Waiting for samples"}
          </span>
        )}
      </div>
      <div className={s.axis}>
        <span>−60s</span>
        <span>−45s</span>
        <span>−30s</span>
        <span>−15s</span>
        <span>Now</span>
      </div>
      <div className={s.percentiles}>
        <span>Latency bounds</span>
        {(["p50", "p95", "p99"] as const).map((k) => (
          <span key={k}>
            {k} <b>{latency(bounds?.[k])}</b>
          </span>
        ))}
      </div>
    </section>
  );
}

export default function HealthMonitor() {
  const [health, setHealth] = useState<Health | null>(null);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer = 0;
    async function poll() {
      try {
        const response = await fetch(HTTP_URL + "/status", {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(4500),
          ]),
        });
        if (!response.ok) throw Error();
        const result = (await response.json()) as Health;
        if (!controller.signal.aborted) {
          setHealth(result);
          setOffline(false);
        }
      } catch {
        if (!controller.signal.aborted) setOffline(true);
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(poll, 2000);
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);
  const samples = health?.recent ?? [];
  const total = (key: "orders" | "fills" | "failures") =>
    samples.length ? samples.reduce((sum, row) => sum + row[key], 0) : null;
  const bad = offline || health?.ready === false;
  const audit = health?.audit;
  const cards = [
    ["Committed orders", fmt(total("orders")), "Last 60 seconds"],
    ["Fills", fmt(total("fills")), "Last 60 seconds"],
    ["Queue depth", fmt(health?.queue), "Waiting or in progress"],
    ["Feed clients", fmt(health?.clients), "Connected now"],
  ];
  return (
    <main className={"wrap " + s.page}>
      <div className={s.intro}>
        <div>
          <div className={s.eyebrow}>
            <Activity size={16} /> Exchange monitor
          </div>
          <h1>System health</h1>
        </div>
        <div className={s.summary}>
          <div
            className={s.signal}
            data-state={bad ? "bad" : health ? "ok" : "loading"}
            role="status"
          >
            <i />
            {offline
              ? "Connection lost"
              : !health
                ? "Connecting"
                : health.ready
                  ? "All systems operational"
                  : "Service degraded"}
          </div>
          <small>
            {health
              ? (offline ? "Last seen " : "Updated ") + time(health.at)
              : "Checking services"}
          </small>
        </div>
      </div>
      {bad && (
        <div role="alert" className={s.alert}>
          <CircleAlert size={18} />
          {offline
            ? "Live updates stopped. Showing the last available snapshot."
            : audit?.ok === false
              ? "Reconciliation failed. Review the worker log and verify the ledger before resuming order entry."
              : "One or more checks are missing or stale. Waiting for fresh service data."}
        </div>
      )}
      <div className={s.cards}>
        {cards.map(([label, value, detail]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
            <small>{detail}</small>
          </div>
        ))}
      </div>
      <div className={s.columns}>
        <Plot samples={samples} bounds={health?.latency} />
        <section className={s.services}>
          <div className={s.heading}>
            <h2>Services</h2>
            <span>
              {offline
                ? "Stale"
                : health
                  ? Object.values(health.services).filter(Boolean).length +
                    " / 6"
                  : "—"}
            </span>
          </div>
          {services.map(([key, label, Icon]) => {
            const state = offline || !health ? null : health.services[key];
            return (
              <div className={s.service} key={key}>
                <Icon size={17} />
                {label}
                <span className={state == null ? s.idle : state ? s.ok : s.bad}>
                  {state == null
                    ? "Unknown"
                    : state
                      ? "Healthy"
                      : key === "reconciliation" && audit?.ok === false
                        ? "Failed"
                        : "Unavailable"}
                </span>
              </div>
            );
          })}
        </section>
      </div>
      <section className={s.audit}>
        <div>
          <div className={s.heading}>
            <h2>Ledger verification</h2>
            {!offline && audit?.ok && (
              <CircleCheck className={s.ok} size={18} />
            )}
          </div>
          <small>
            <Clock3 size={13} />
            {audit ? "Checked " + time(audit.at) : "Awaiting audit"}
          </small>
        </div>
        <div>
          <small>Journal head</small>
          <b>{health?.sequence ?? "—"}</b>
        </div>
        <div>
          <small>Verified through</small>
          <b>{audit?.sequence ?? "—"}</b>
        </div>
        <div>
          <small>Audit duration</small>
          <b>{audit ? fmt(audit.durationMs) + " ms" : "—"}</b>
        </div>
        <div>
          <small>Failed requests · 60s</small>
          <b>{fmt(total("failures"))}</b>
        </div>
      </section>
      <footer>
        Refreshes every 2 seconds{" "}
        <Link href={tradePath}>
          Trading desk <ArrowUpRight size={15} />
        </Link>
      </footer>
    </main>
  );
}
