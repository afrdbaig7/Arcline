"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  CornerDownLeft,
  Bell,
  ChartNoAxesCombined,
  ChevronRight,
  TerminalSquare,
  RotateCcw,
  Radio,
  BookOpen,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import {
  accountRows,
  connect,
  quote,
  run,
  symbols,
  type Output,
  type Period,
  type Symbol,
} from "@repo/terminal";
import { defaults, type Settings } from "@repo/terminal/simulation";
import Lab from "./lab";
import { sandbox, experiment } from "@repo/terminal/sandbox";
import { useAuth } from "@/context/auth";
import { useHydrated } from "@/components/use-hydrated";
import { HTTP_URL, sharedSimulation } from "@/utils";
import { Chart, price, Spark } from "./chart";
import { useFeed, type Snapshot } from "./feed";
import { Portfolio } from "./portfolio";
import { Results, Review, type Draft } from "./results";
import c from "./terminal.module.css";

type Props = {
  initial: Symbol;
  view?: "portfolio" | "orders" | "funds" | "depth" | "simulation";
};
export default function Terminal(props: Props) {
  const auth = useAuth(),
    hydrated = useHydrated();
  const token =
    hydrated && auth?.isLoggedIn
      ? (localStorage.getItem("token") ?? undefined)
      : undefined;
  const [choice, choose] = useState<
    "Sandbox" | "Simulation" | "Exchange" | null
  >(null);
  const [settings, configure] = useState<Settings>(defaults);
  const [version, reset] = useState(0);
  const mode =
    choice ??
    (props.view === "simulation"
      ? "Simulation"
      : token ||
          (props.view && props.view !== "portfolio") ||
          (hydrated && sharedSimulation)
        ? "Exchange"
        : "Sandbox");
  const local = mode !== "Exchange";
  return (
    <main className={c.page}>
      <div className={c.top}>
        <h1>
          <TerminalSquare size={25} />
          Arc Console
        </h1>
        <div className={c.tabs}>
          {(["Sandbox", "Simulation", "Exchange"] as const).map((name) => (
            <button
              key={name}
              aria-pressed={mode === name}
              onClick={() => choose(name)}
            >
              {name}
            </button>
          ))}
        </div>
        {mode === "Simulation" ? null : local ? (
          <button
            className={c.reset}
            title="Reset sandbox"
            aria-label="Reset sandbox"
            onClick={() => {
              if (
                window.confirm("Reset this sandbox wallet, orders and alerts?")
              )
                reset((v) => v + 1);
            }}
          >
            <RotateCcw size={15} />
          </button>
        ) : (
          !token && <Link href="/auth">Sign in to trade ↗</Link>
        )}
        <span className={c.note}>
          {local
            ? "Temporary session · Resets on exit"
            : "Paper exchange · Virtual funds"}
        </span>
      </div>
      {hydrated ? (
        <Desk
          key={
            mode +
            version +
            (local ? "" : (auth?.profile?.id ?? String(!!token)))
          }
          {...props}
          local={local}
          settings={mode === "Simulation" ? settings : undefined}
          restart={(next) => {
            configure(next);
            reset((v) => v + 1);
          }}
          token={local ? undefined : token}
        />
      ) : (
        <div className={c.empty}>Opening console…</div>
      )}
    </main>
  );
}

function Instrument({
  s,
  live,
  selected,
  choose,
}: {
  s: Symbol;
  live?: Snapshot;
  selected: boolean;
  choose: () => void;
}) {
  const last = live?.book.lastTradedPrice,
    start = live?.bars.at(-32)?.open ?? live?.bars[0]?.open;
  const move = last && start ? ((last - start) * 100) / start : 0;
  return (
    <button className={c.instrument} aria-pressed={selected} onClick={choose}>
      <span>
        {s}
        <small> / INR</small>
      </span>
      <strong key={last}>{price(last || null)}</strong>
      <span
        title="Return over the last 32 loaded candles"
        className={move < 0 ? c.red : c.green}
      >
        {last && start ? (move >= 0 ? "+" : "") + move.toFixed(2) + "%" : "—"}
        {live && <Spark bars={live.bars} />}
      </span>
    </button>
  );
}

function Desk({
  initial,
  view,
  local,
  token,
  settings,
  restart,
}: Props & {
  local: boolean;
  token?: string;
  settings?: Settings;
  restart: (next: Settings) => void;
}) {
  const [{ market, simulation }] = useState(() =>
    settings
      ? experiment(settings)
      : {
          market: local ? sandbox() : connect(HTTP_URL, token),
          simulation: undefined,
        },
  );
  const [showPortfolio, show] = useState(view === "portfolio");
  const [asset, setAsset] = useState(initial),
    [period, setPeriod] = useState<Period>(simulation ? "1m" : "1h"),
    [revision, refresh] = useState(0);
  const [tape, showTape] = useState(false),
    [pin, setPin] = useState<number | null>(null);
  const { frame, warning } = useFeed(
    market,
    local,
    local || !!token,
    asset,
    period,
    revision,
  );
  const [output, setOutput] = useState<Output>(),
    [tab, select] = useState<string>(view === "orders" ? "orders" : "funds");
  const [draft, review] = useState<Draft>(),
    [line, write] = useState(""),
    [busy, working] = useState(false),
    [error, report] = useState("");
  const input = useRef<HTMLInputElement>(null),
    results = useRef<HTMLDivElement>(null),
    history = useRef<string[]>([]),
    cursor = useRef(-1);
  const [alerts, setAlerts] = useState<
    Partial<Record<Symbol, { above: boolean; target: number }>>
  >({});
  const [arming, arm] = useState(false);
  const account = frame?.account,
    cash = account?.balances.INR;
  const data = frame?.[asset],
    book = data?.book,
    stats = book ? quote(asset, book) : null;
  const asks = book?.asks.slice(0, 5).reverse() ?? [],
    bids = book?.bids.slice(-5).reverse() ?? [];
  const maximum = Math.max(1, ...[...asks, ...bids].map((l) => l.qty));
  function prepare(text: string) {
    review(undefined);
    report("");
    write(text);
    cursor.current = -1;
    input.current?.focus();
    input.current?.scrollIntoView({ block: "center" });
  }
  function switchMarket(s: Symbol) {
    setAsset(s);
    setPin(null);
    arm(false);
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.metaKey ||
        e.altKey ||
        e.ctrlKey ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        document.querySelector('[role="dialog"]')
      )
        return;
      if (e.key === "/") {
        e.preventDefault();
        input.current?.focus();
      }
      if (e.key === "1" || e.key === "2")
        switchMarket(e.key === "1" ? "AXIS" : "TATA");
    }
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (!frame) return;
    const triggered = symbols.filter((s) => {
      const last = frame[s].book.lastTradedPrice,
        rule = alerts[s];
      return (
        rule && last && (rule.above ? last >= rule.target : last <= rule.target)
      );
    });
    if (!triggered.length) return;
    for (const s of triggered)
      toast.success(s + " reached ₹" + price(frame[s].book.lastTradedPrice));
    queueMicrotask(() =>
      setAlerts((old) =>
        Object.fromEntries(
          Object.entries(old).filter(([s]) => !triggered.includes(s as Symbol)),
        ),
      ),
    );
  }, [frame, alerts]);
  async function execute(text: string, confirming?: Draft) {
    const command = text.trim();
    if (!command || busy) return;
    working(true);
    report("");
    if (!confirming) {
      history.current = [command, ...history.current.slice(0, 59)];
      cursor.current = -1;
      review(undefined);
    }
    try {
      if (!local && token !== (localStorage.getItem("token") ?? undefined))
        throw Error("Session changed. Reload before continuing.");
      const result = await run(market, command, confirming?.key);
      write("");
      if (result.edit) {
        review({ line: command, key: crypto.randomUUID(), output: result });
        input.current?.scrollIntoView({ block: "center" });
      } else {
        review(undefined);
        setOutput(result);
        select("output");
        if (confirming) {
          toast.success(
            String(result.rows[0].status).replaceAll("_", " ") +
              " · " +
              (simulation ? "Simulation" : local ? "Sandbox" : "Exchange"),
          );
          refresh((v) => v + 1);
        } else results.current?.scrollIntoView({ block: "nearest" });
      }
    } catch (e) {
      report(
        (e instanceof Error ? e.message : "Command failed") +
          (confirming
            ? " Check orders before retrying. Confirmation reuses the same request ID."
            : ""),
      );
      input.current?.scrollIntoView({ block: "center" });
    } finally {
      working(false);
    }
  }
  const rule = alerts[asset];
  const result =
    tab === "output"
      ? output
      : account
        ? {
            title: tab,
            rows:
              tab === "funds"
                ? accountRows(account, tab)
                : accountRows(account, tab).reverse(),
          }
        : undefined;
  function levels(levels: typeof asks, sell: boolean) {
    return levels.map(({ price: p, qty }) => (
      <button
        key={p}
        className={c.level}
        disabled={busy}
        title={"Prepare a limit " + (sell ? "buy" : "sell")}
        onClick={() =>
          prepare(`${sell ? "buy" : "sell"} ${asset} 1 ${p.toFixed(2)}`)
        }
      >
        <i
          style={{
            width: (100 * qty) / maximum + "%",
            background: sell ? "var(--down)" : "var(--up)",
          }}
        />
        <span className={sell ? c.red : c.green}>{price(p)}</span>
        <span>{qty}</span>
        <span>{price(qty * p)}</span>
      </button>
    ));
  }
  return (
    <>
      {simulation && (
        <Lab
          simulation={simulation}
          asset={asset}
          blocked={!!draft || busy}
          hasOrders={!!account?.orders.length}
          refresh={refresh}
          restart={restart}
        />
      )}
      <div className={c.views}>
        <div className={c.tabs}>
          <button aria-pressed={!showPortfolio} onClick={() => show(false)}>
            Market
          </button>
          <button
            aria-pressed={showPortfolio}
            disabled={busy || !!draft}
            onClick={() => show(true)}
          >
            Portfolio
          </button>
        </div>
        <small>
          {simulation
            ? "Private simulation"
            : local
              ? "Sandbox wallet"
              : "Paper account"}{" "}
          · {asset} / INR
        </small>
      </div>
      {showPortfolio ? (
        local || token ? (
          <Portfolio
            market={market}
            stamp={frame?.time}
            asset={asset}
            settings={settings}
            trade={(s) => {
              switchMarket(s);
              show(false);
            }}
          />
        ) : (
          <div className={c.empty}>
            <Link href="/auth">Sign in to view your portfolio ↗</Link>
          </div>
        )
      ) : (
        <>
          <div className={c.strip}>
            {symbols.map((s) => (
              <Instrument
                key={s}
                s={s}
                live={frame?.[s]}
                selected={asset === s}
                choose={() => switchMarket(s)}
              />
            ))}
            <div className={c.wallet}>
              <Wallet size={17} />
              <span>Available INR</span>
              <b>₹{price(cash ? cash.total - cash.locked : null)}</b>
            </div>
          </div>
          <form
            className={c.command}
            onSubmit={(e) => {
              e.preventDefault();
              void execute(line);
            }}
          >
            <ChevronRight size={20} />
            <input
              aria-label="Console command"
              autoComplete="off"
              spellCheck={false}
              value={line}
              disabled={busy}
              ref={input}
              placeholder={`buy ${asset} 2 market`}
              onChange={(e) => {
                write(e.target.value);
                review(undefined);
                report("");
                cursor.current = -1;
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  prepare("");
                  input.current?.blur();
                }
                if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                  e.preventDefault();
                  cursor.current = Math.max(
                    -1,
                    Math.min(
                      history.current.length - 1,
                      cursor.current + (e.key === "ArrowUp" ? 1 : -1),
                    ),
                  );
                  write(history.current[cursor.current] ?? "");
                  review(undefined);
                }
              }}
            />
            <kbd>/</kbd>
            <button
              type="button"
              aria-label="Command guide"
              title="Command guide"
              disabled={busy}
              onClick={() => execute("help")}
            >
              <BookOpen size={16} />
              <span>Commands</span>
            </button>
            <button className={c.primary} disabled={busy || !line.trim()}>
              {busy ? "…" : "Run"}
              <CornerDownLeft size={14} />
            </button>
          </form>
          {draft && (
            <Review
              draft={draft}
              busy={busy}
              close={() => review(undefined)}
              confirm={() => execute(draft.line, draft)}
            />
          )}
          {(warning || error) && (
            <div role="alert" className={c.error}>
              {error || warning}
            </div>
          )}
          <div className={c.grid}>
            <section className={c.panel}>
              <div className={c.market}>
                <div>
                  <h2>
                    {asset} <span>/ INR</span>
                  </h2>
                  <strong key={stats?.last}>₹{price(stats?.last)}</strong>
                </div>
                <button
                  className={c.bell}
                  aria-label="Price alert"
                  aria-pressed={!!rule || arming}
                  onClick={() => arm(!arming)}
                >
                  <Bell size={16} />
                  {rule && price(rule.target)}
                </button>
                <button
                  disabled={busy}
                  className={c.buy}
                  onClick={() => prepare("buy " + asset + " 2 market")}
                >
                  Buy
                </button>
                <button
                  disabled={busy}
                  className={c.sell}
                  onClick={() => prepare("sell " + asset + " 2 market")}
                >
                  Sell
                </button>
              </div>
              {arming && (
                <form
                  className={c.alert}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const target = Number(
                      new FormData(e.currentTarget).get("target"),
                    );
                    if (!stats?.last || stats.last === target) {
                      toast.error(
                        "Choose a target above or below the last trade.",
                      );
                      return;
                    }
                    setAlerts({
                      ...alerts,
                      [asset]: { target, above: target > stats.last },
                    });
                    arm(false);
                  }}
                >
                  <label>
                    Alert at ₹{" "}
                    <input
                      required
                      name="target"
                      type="number"
                      min=".01"
                      step=".01"
                      aria-label="Target price"
                      defaultValue={rule?.target}
                    />
                  </label>
                  <button>Set alert</button>
                  {rule && (
                    <button
                      type="button"
                      onClick={() => {
                        setAlerts({ ...alerts, [asset]: undefined });
                        arm(false);
                      }}
                    >
                      Clear
                    </button>
                  )}
                </form>
              )}
              <Chart
                initialArea={!!simulation}
                key={asset + period}
                history={frame?.period === period ? (data?.bars ?? []) : []}
                period={period}
                onPeriod={(p) => {
                  setPeriod(p);
                  setPin(null);
                }}
                pin={pin}
                onUnpin={() => setPin(null)}
              />
            </section>
            <section className={c.panel}>
              <div className={c.tools}>
                <div className={c.tabs}>
                  <button aria-pressed={!tape} onClick={() => showTape(false)}>
                    Order book
                  </button>
                  <button aria-pressed={tape} onClick={() => showTape(true)}>
                    Tape
                  </button>
                </div>
                <Radio size={15} className={warning ? c.red : c.green} />
              </div>
              <div className={c.ladder}>
                <div className={c.head}>
                  <span>Price ₹</span>
                  <span>Units</span>
                  <span>{tape ? "Time" : "Value ₹"}</span>
                </div>
                {tape ? (
                  <div className={c.tape}>
                    {frame?.asset === asset &&
                      frame.tape
                        .slice()
                        .reverse()
                        .map((t) => (
                          <button
                            className={c.level}
                            key={t.id}
                            onClick={() =>
                              setPin(new Date(t.createdAt).getTime() / 1000)
                            }
                            title="Locate on chart"
                          >
                            <span
                              className={t.side === "BUY" ? c.green : c.red}
                            >
                              {price(t.price)}
                            </span>
                            <span>{t.qty}</span>
                            <span>
                              {new Date(t.createdAt).toLocaleTimeString(
                                "en-GB",
                              )}
                            </span>
                          </button>
                        ))}
                    {!frame?.tape.length && (
                      <div className={c.empty}>No trades yet</div>
                    )}
                  </div>
                ) : (
                  <>
                    {asks.length ? (
                      levels(asks, true)
                    ) : (
                      <div className={c.empty}>No asks</div>
                    )}
                    <div className={c.spread}>
                      Spread <b>₹{price(stats?.spread)}</b>
                    </div>
                    {bids.length ? (
                      levels(bids, false)
                    ) : (
                      <div className={c.empty}>No bids</div>
                    )}
                    {stats?.bidShare != null && (
                      <div className={c.flow}>
                        <span className={c.green}>Bids {stats.bidShare}%</span>
                        <span className={c.red}>
                          {100 - stats.bidShare}% Asks
                        </span>
                        <div>
                          <i style={{ width: stats.bidShare + "%" }} />
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </section>
          </div>
          <section ref={results} className={c.panel}>
            <div className={c.tools}>
              <div className={c.tabs}>
                {[
                  "funds",
                  "orders",
                  "fills",
                  ...(output ? ["output"] : []),
                ].map((k) => (
                  <button
                    key={k}
                    aria-pressed={tab === k}
                    onClick={() => select(k)}
                  >
                    {k}
                  </button>
                ))}
                <button disabled={busy} onClick={() => execute("ledger")}>
                  Ledger
                </button>
                <button disabled={busy} onClick={() => execute("portfolio")}>
                  Balances
                </button>
                <button disabled={busy} onClick={() => execute("verify")}>
                  Verify
                </button>
              </div>
              <span className={c.updated}>
                <ChartNoAxesCombined size={14} />
                {simulation
                  ? "Simulation"
                  : local
                    ? "Sandbox"
                    : "Exchange"} ·{" "}
                {frame?.time.toLocaleTimeString("en-GB") ?? "Connecting"}
              </span>
            </div>
            {result ? (
              <Results
                key={result.title}
                output={result}
                prepare={prepare}
                onCommand={execute}
              />
            ) : (
              <div className={c.empty}>
                {!token && !local ? (
                  <Link href="/auth">Sign in for account activity ↗</Link>
                ) : (
                  "Waiting for account data"
                )}
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
