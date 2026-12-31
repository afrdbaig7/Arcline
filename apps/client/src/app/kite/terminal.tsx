"use client";

import { useEffect, useState, useRef } from "react";
import {
  ArrowUpRight,
  Check,
  Copy,
  RefreshCw,
  Terminal,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import Header from "@/components/header";
import { tradePath } from "@/utils";
import {
  cexViews,
  isCex,
  needsAccount,
  sampleViews,
  views,
  type View,
} from "@/kite/catalog";
import { useAuth } from "@/context/auth";
import styles from "./terminal.module.css";

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("Select the text to copy it manually.");
    }
  }
  return (
    <button
      onClick={copy}
      className={styles.icon}
      aria-label={label}
      title={label}
    >
      {copied ? (
        <Check size={16} className="text-emerald-400" />
      ) : (
        <Copy size={16} />
      )}
    </button>
  );
}

// Decorate the two formatted quote views only when the CLI fields are available.
function QuoteStrip({ text }: { text: string }) {
  const first = text.split("\n")[0].trim().split(/\s+/);
  const parse = (n: string) => Number(n.replaceAll(",", ""));
  const size = text.match(/Buy \/ sell\s+([\d,]+) \/ ([\d,]+)/);
  if (!size || !first[1] || !Number.isFinite(parse(first[1]))) return null;
  const bid = parse(size[1]),
    ask = parse(size[2]),
    pct = bid + ask ? (100 * bid) / (bid + ask) : 0;
  return (
    <section className={styles.snapshot} aria-label="Quote summary">
      <div>
        <small>{first[0]}</small>
        <strong>₹{first[1]}</strong>
      </div>
      {first[3]?.includes("%") && (
        <div>
          <small>Change</small>
          <strong className={first[3].startsWith("-") ? "down" : "up"}>
            {first[3]}
          </strong>
        </div>
      )}
      <div className={styles.depth}>
        <div>
          <span className="up">Buy {size[1]}</span>
          <span className="down">Sell {size[2]}</span>
        </div>
        {!!(bid + ask) && (
          <i>
            <b style={{ width: pct + "%" }} />
          </i>
        )}
      </div>
    </section>
  );
}

function Output({ text }: { text: string }) {
  // Keep the CLI's exact column alignment and copied text.
  return text
    .split(
      /(\b(?:COMPLETE|REJECTED|CANCELLED|BUY|SELL)\b|(?<!\S)[+-][₹\d,.]+%?|[A-Z]+:[\w-]+)/g,
    )
    .map((part, index) => {
      if (index % 2 === 0) return part;
      let color = "text-[var(--acid)]";
      if (/^(COMPLETE|BUY|\+)/.test(part)) color = "text-emerald-400";
      if (/^(REJECTED|SELL|-)/.test(part)) color = "text-rose-400";
      if (part === "CANCELLED") color = "text-amber-300";
      return (
        <span key={index} className={color}>
          {part}
        </span>
      );
    });
}

export default function KiteTerminal({ initial }: { initial: View }) {
  const [view, setView] = useState(initial);
  const [json, setJson] = useState(false);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    output?: string;
    error?: string;
    signIn?: boolean;
  }>();
  const cex = isCex(view);
  const viewKeys = cex ? cexViews : sampleViews;
  const user = useAuth()?.profile?.id;
  const personal = needsAccount(view);
  const key = [view, json, revision, personal && user].join("/");
  const loading = key !== result?.key;
  const output = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const element = output.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      element.dataset.scroll = String(
        element.scrollWidth > element.clientWidth,
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [loading, key]);
  const command =
    "bun run arc " + views[view].args.join(" ") + (json ? " --json" : "");
  const demoCommand = "bun run arc:demo " + view + (json ? " --json" : "");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const token = personal && localStorage.getItem("token");
        const response = await fetch(
          "/api/kite?view=" + view + "&format=" + (json ? "json" : "text"),
          {
            signal: controller.signal,
            headers: token ? { Authorization: "Bearer " + token } : {},
            cache: "no-store",
          },
        );
        const data = await response.json();
        if (!controller.signal.aborted)
          setResult({
            key,
            output: data.output,
            error: data.error,
            signIn: response.status === 401,
          });
      } catch {
        if (!controller.signal.aborted)
          setResult({
            key,
            error: "Could not reach the Arc Console service. Refresh to retry.",
          });
      }
    }
    void load();
    return () => controller.abort();
  }, [view, json, key, personal]);

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey)
        return;
      if (
        document.querySelector("dialog[open]") ||
        event.target instanceof HTMLInputElement
      )
        return;
      const selected = viewKeys[Number(event.key) - 1];
      if (selected) setView(selected);
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [viewKeys]);

  return (
    <div className={styles.page}>
      <Header />
      <main className="wrap">
        <div className={styles.heading}>
          <div>
            <div className="eyebrow">
              <Terminal size={17} /> Broker CLI
            </div>
            <h1>
              Arc Console<span aria-hidden="true">_</span>
            </h1>
            <p>
              {cex
                ? "Inspect AXIS and TATA depth and your paper trading account."
                : "Run read-only commands using Zerodha’s sample data."}
            </p>
          </div>
          <div
            role="group"
            aria-label="Data source"
            className={styles.switcher}
          >
            <button aria-pressed={!cex} onClick={() => setView("quote")}>
              Sample data
            </button>
            <button aria-pressed={cex} onClick={() => setView("cex")}>
              Arcline account
            </button>
          </div>
        </div>
        <section aria-label="Console commands" className={styles.panel}>
          <nav aria-label="Command views" className={styles.tabs}>
            {viewKeys.map((id, index) => (
              <button
                key={id}
                onClick={() => setView(id)}
                aria-pressed={view === id}
              >
                <kbd>{index + 1}</kbd>
                {id === "cex" ? "AXIS depth" : views[id].title}
              </button>
            ))}
          </nav>
          <div className={styles.console}>
            <div className={styles.toolbar}>
              <code key={command} className={styles.command}>
                <span>$</span> {command}
              </code>
              <div className={styles.tools}>
                <div className={styles.switcher}>
                  {["Table", "JSON"].map((label, i) => (
                    <button
                      key={label}
                      aria-pressed={json === Boolean(i)}
                      onClick={() => setJson(Boolean(i))}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => setRevision((n) => n + 1)}
                  disabled={loading}
                  className={styles.icon}
                  title="Refresh"
                  aria-label="Refresh"
                >
                  <RefreshCw
                    size={16}
                    className={loading ? "animate-spin" : ""}
                  />
                </button>
                {result?.output && !loading && (
                  <CopyButton label="Copy output" value={result.output} />
                )}
              </div>
            </div>
            <div className={styles.screen} aria-busy={loading}>
              {loading ? (
                <p className="p-6 text-sm text-neutral-400" role="status">
                  Running command…
                </p>
              ) : result.error ? (
                <div className={styles.warning} role="alert">
                  <p>
                    <TriangleAlert size={18} />{" "}
                    {result.error.replace(/\bCEX\b/g, "Arcline")}
                  </p>
                  {result.signIn && (
                    <Link href="/auth" className="btn primary small">
                      Log in to Arcline <ArrowUpRight size={15} />
                    </Link>
                  )}
                </div>
              ) : (
                <>
                  {!json &&
                    (view === "quote" ||
                      view === "cex" ||
                      view === "cex-tata") && (
                      <QuoteStrip text={result.output ?? ""} />
                    )}
                  <pre
                    ref={output}
                    key={key}
                    className={styles.output}
                    tabIndex={0}
                    aria-label={views[view].title + " output"}
                  >
                    {json
                      ? result.output
                      : (result.output ?? "").split("\n").map((line, i) => (
                          <span
                            className={styles.line}
                            key={i}
                            style={{
                              animationDelay: Math.min(15, i) * 32 + "ms",
                            }}
                          >
                            {i > 0 ? "\n" : ""}
                            <Output text={line} />
                          </span>
                        ))}
                  </pre>
                </>
              )}
            </div>
            <footer className={styles.status}>
              {personal ? (
                <span>Paper account · Times in IST</span>
              ) : (
                <div>
                  <code>{demoCommand}</code>
                  <CopyButton label="Copy demo command" value={demoCommand} />
                </div>
              )}
              <span>Read only</span>
              {cex && (
                <Link
                  href={view === "cex-tata" ? "/trade/INR-TATA" : tradePath}
                  className="text-link"
                >
                  Trade {view === "cex-tata" ? "TATA" : "AXIS"}{" "}
                  <ArrowUpRight size={14} />
                </Link>
              )}
            </footer>
          </div>
        </section>
        <section className={styles.native}>
          <div>
            <h2>Native Broker CLI</h2>
            <p>
              Run this command in your project folder to sign in with Zerodha.
              The native terminal can place real orders.
            </p>
          </div>
          <div>
            <code>bun run arc</code>
            <CopyButton value="bun run arc" label="Copy terminal command" />
          </div>
        </section>
      </main>
    </div>
  );
}
