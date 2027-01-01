import { useEffect, useState, useRef } from "react";
import {
  ArrowUpRight,
  Download,
  ChartSpline,
  GitCompareArrows,
  Wallet,
  ArrowDownRight,
  ShieldCheck,
  BookOpen,
  Scale,
} from "lucide-react";
import {
  type Market,
  type PerformanceReport,
  type Symbol,
} from "@repo/terminal";
import { compareStrategies, type Comparison } from "@repo/terminal/backtest";
import {
  defaults,
  presets,
  scenarios,
  type Scenario,
  type Settings,
} from "@repo/terminal/simulation";
import { price } from "./chart";
import { download } from "./results";
import s from "./portfolio.module.css";

const money = (n?: number | null) =>
  n == null ? "—" : (n < 0 ? "−" : "") + "₹" + price(Math.abs(n));
const signed = (n?: number | null) =>
  n == null ? "—" : (n > 0 ? "+" : "") + money(n);
const pct = (n?: number | null) => (n == null ? "—" : n.toFixed(2) + "%");
const tone = (n?: number | null) => (!n ? "" : n > 0 ? s.positive : s.negative);
const when = (time: string) =>
  new Date(time).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
type Curve = PerformanceReport["curve"];
const chartViews = { equity: "Equity", profit: "P&L", drawdown: "Drawdown" };
function PerformanceChart({ points }: { points: Curve }) {
  const [field, choose] = useState<keyof typeof chartViews>("equity"),
    [cursor, locate] = useState<number | null>(null);
  const values = points.map((p) =>
    field === "drawdown" ? -p.drawdown : p[field],
  );
  const low = Math.min(...values),
    high = Math.max(...values);
  const span = Math.max(high - low, field === "drawdown" ? 0.01 : 1);
  const x = (i: number) =>
    points.length === 1 ? 500 : 4 + (992 * i) / (points.length - 1);
  const y = (value: number) => 106 - ((value - (low + high) / 2) / span) * 178;
  const i = Math.min(cursor ?? values.length - 1, values.length - 1),
    point = points[i];
  const series = values.map((v, j) => x(j) + "," + y(v)).join(" ");
  const format =
    field === "drawdown" ? pct : field === "profit" ? signed : money;
  const color =
    field === "drawdown" || (field === "profit" && values.at(-1)! < 0)
      ? "var(--down)"
      : "var(--acid)";
  return (
    <section className={s.panel}>
      <div className={s.header}>
        <h3>
          <ChartSpline size={17} />
          Performance
        </h3>
        <div className={s.switcher}>
          {(Object.keys(chartViews) as (keyof typeof chartViews)[]).map((k) => (
            <button
              key={k}
              aria-pressed={field === k}
              onClick={() => {
                choose(k);
                locate(null);
              }}
            >
              {chartViews[k]}
            </button>
          ))}
        </div>
      </div>
      {point ? (
        <>
          <div className={s.readout}>
            <b>{format(values[i])}</b>
            <span>{when(point.time)}</span>
            {values.length > 1 && (
              <span className={s.extremes}>
                Low {format(low)} · High {format(high)}
              </span>
            )}
          </div>
          <div
            className={s.graph}
            tabIndex={0}
            role="slider"
            aria-label={chartViews[field] + " history"}
            aria-valuenow={i + 1}
            aria-valuemin={1}
            aria-valuemax={values.length}
            aria-valuetext={when(point.time) + " " + format(values[i])}
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              locate(
                Math.max(
                  0,
                  Math.round(
                    ((e.clientX - rect.left) / rect.width) *
                      (values.length - 1),
                  ),
                ),
              );
            }}
            onPointerLeave={() => locate(null)}
            onBlur={() => locate(null)}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                locate(
                  Math.min(
                    values.length - 1,
                    Math.max(0, i + (e.key === "ArrowLeft" ? -1 : 1)),
                  ),
                );
              }
            }}
          >
            <svg
              viewBox="0 0 1000 218"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="equityFill" x1="0" x2="0" y1="0" y2="1">
                  <stop stopColor={color} stopOpacity=".25" />
                  <stop offset="1" stopColor={color} stopOpacity=".008" />
                </linearGradient>
              </defs>
              {[17, 61, 106, 151, 195].map((h) => (
                <path key={h} d={"M0 " + h + "H1000"} stroke="#ffffff12" />
              ))}
              {values.length > 1 && (
                <>
                  <polygon
                    points={"4,218 " + series + " 996,218"}
                    fill="url(#equityFill)"
                  />
                  <polyline
                    points={series}
                    fill="none"
                    stroke={color}
                    strokeWidth="2"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </>
              )}
              <path
                d={"M" + x(i) + " 0V218"}
                stroke={color}
                strokeDasharray="4 5"
                opacity=".55"
              />
            </svg>
            <i
              style={{
                background: color,
                left: x(i) / 10 + "%",
                top: (y(values[i]) / 218) * 100 + "%",
              }}
            />
            {values.length === 1 && (
              <span>First mark · Waiting for the next trade</span>
            )}
          </div>
          <div className={s.range}>
            <span>{when(points[0].time)}</span>
            <span>{when(points.at(-1)!.time)}</span>
          </div>
        </>
      ) : (
        <p className={s.empty}>
          Equity history starts when each holding has a market price.
        </p>
      )}
    </section>
  );
}
function Allocation({ data }: { data: PerformanceReport }) {
  const { summary: q, holdings } = data;
  const colors = ["#c1fa58", "#ad97ff", "#68bdf5"];
  const mix = [
    ...holdings,
    {
      asset: "INR",
      weightPct: q.equity ? (q.cash / q.equity) * 100 : null,
      value: q.cash,
    },
  ];
  const a = mix[0].weightPct ?? 0,
    b = a + (mix[1].weightPct ?? 0);
  return (
    <section className={s.panel}>
      <div className={s.header}>
        <h3>
          <Scale size={17} />
          Allocation
        </h3>
        <small>Market value</small>
      </div>
      <div
        className={s.wheel}
        style={{
          background: q.equity
            ? `conic-gradient(${colors[0]} 0 ${a}%,${colors[1]} ${a}% ${b}%,${colors[2]} ${b}% 100%)`
            : "#25282a",
        }}
      >
        <div>
          <b>{pct(q.exposurePct)}</b>
          <small>Invested</small>
        </div>
      </div>
      {mix.map((row, i) => (
        <div className={s.allocation} key={row.asset}>
          <span>
            <i style={{ background: colors[i] }} />
            {row.asset}
          </span>
          <b>{money(row.value)}</b>
          <small>{pct(row.weightPct)}</small>
        </div>
      ))}
    </section>
  );
}
function ExecutionLog({
  data,
  trade,
}: {
  data: PerformanceReport;
  trade: (asset: Symbol) => void;
}) {
  const [journal, open] = useState(false),
    [filter, show] = useState("All"),
    [side, direction] = useState("Both"),
    [limit, more] = useState(30);
  const entries = data.journal.filter(
    (row) =>
      (filter === "All" || row.asset === filter) &&
      (side === "Both" || row.side === side),
  );
  return (
    <section className={s.panel}>
      <div className={s.header}>
        <div className={s.switcher}>
          <button onClick={() => open(false)} aria-pressed={!journal}>
            Holdings
          </button>
          <button onClick={() => open(true)} aria-pressed={journal}>
            <BookOpen size={14} />
            Trade journal · {data.journal.length}
          </button>
        </div>
        <div className={s.actions}>
          {journal && (
            <>
              <select
                value={filter}
                aria-label="Filter asset"
                onChange={(e) => show(e.target.value)}
              >
                {["All", "AXIS", "TATA"].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
              <select
                value={side}
                aria-label="Filter side"
                onChange={(e) => direction(e.target.value)}
              >
                {["Both", "BUY", "SELL"].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </>
          )}
          <button
            disabled={journal && !entries.length}
            onClick={() => download(journal ? entries : data.holdings, "csv")}
          >
            <Download size={15} />
            CSV
          </button>
        </div>
      </div>
      <div className={s.scroll}>
        {journal ? (
          <table>
            <thead>
              <tr>
                {[
                  "Time",
                  "Asset",
                  "Side",
                  "Role",
                  "Units",
                  "Price",
                  "Value",
                  "Sweep cost",
                  "Realized P&L",
                  "Order",
                ].map((k) => (
                  <th key={k}>{k}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {entries.slice(0, limit).map((e) => (
                <tr key={e.id}>
                  <td>{when(e.time)}</td>
                  <td>{e.asset}</td>
                  <td className={e.side === "BUY" ? s.positive : s.negative}>
                    {e.side}
                  </td>
                  <td>{e.role}</td>
                  <td>{e.qty}</td>
                  <td>{money(e.price)}</td>
                  <td>{money(e.value)}</td>
                  <td>{money(e.sweepCost)}</td>
                  <td className={tone(e.realized)}>{signed(e.realized)}</td>
                  <td title={e.orderId}>{e.orderId.slice(0, 8)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table>
            <thead>
              <tr>
                {[
                  "Holding",
                  "Units",
                  "Reserved",
                  "Avg. cost",
                  "Last price",
                  "Market value",
                  "Realized P&L",
                  "Unrealized P&L",
                  "Weight",
                ].map((k) => (
                  <th key={k}>{k}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.holdings.map((h) => (
                <tr key={h.asset}>
                  <td>
                    <button onClick={() => trade(h.asset)}>
                      {h.asset}
                      <ArrowUpRight size={14} />
                    </button>
                  </td>
                  <td>{h.qty}</td>
                  <td>{h.reserved}</td>
                  <td title={h.average?.toFixed(4)}>{money(h.average)}</td>
                  <td>{money(h.mark)}</td>
                  <td>{money(h.value)}</td>
                  <td className={tone(h.realized)}>{signed(h.realized)}</td>
                  <td className={tone(h.unrealized)}>{signed(h.unrealized)}</td>
                  <td>{pct(h.weightPct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {journal && !entries.length && (
        <p className={s.blank}>No executions match this view.</p>
      )}
      {journal && entries.length > limit && (
        <button onClick={() => more(limit + 30)}>Show older fills</button>
      )}
    </section>
  );
}
function Scenarios({ data }: { data: PerformanceReport }) {
  const [shock, setShock] = useState(-10),
    [fee, charge] = useState(5);
  const { summary: q } = data;
  const actual = q.equity,
    estimated =
      actual == null ? null : Math.round((actual - q.cash) * shock) / 100;
  const cost = Math.round((q.turnover * fee) / 100) / 100;
  return (
    <div className={s.pair}>
      <section className={s.panel}>
        <div className={s.header}>
          <h3>
            <ArrowDownRight size={17} />
            Exposure test
          </h3>
          <small>Hypothetical</small>
        </div>
        <label>
          Move both assets by{" "}
          <b className={tone(shock)}>
            {shock > 0 ? "+" : ""}
            {shock}%
          </b>
        </label>
        <input
          aria-label="Price shock"
          type="range"
          min="-50"
          max="50"
          value={shock}
          onChange={(e) => setShock(+e.target.value)}
        />
        <div className={s.line}>
          <span>Change in value</span>
          <b className={tone(estimated)}>{signed(estimated)}</b>
        </div>
        <div className={s.line}>
          <span>Projected equity</span>
          <b>
            {money(
              actual !== null && estimated !== null ? actual + estimated : null,
            )}
          </b>
        </div>
        <div className={s.line}>
          <span>Largest holding</span>
          <b>{pct(q.largestWeightPct)}</b>
        </div>
      </section>
      <section className={s.panel}>
        <div className={s.header}>
          <h3>
            <ShieldCheck size={17} />
            Execution quality
          </h3>
          <small>
            {q.fillCount} fills · {money(q.fees)} fees paid
          </small>
        </div>
        <label>
          Model fees on turnover <b>{fee} bps</b>
        </label>
        <input
          aria-label="Modeled fees"
          type="range"
          min="0"
          max="50"
          value={fee}
          onChange={(e) => charge(+e.target.value)}
        />
        <div className={s.line}>
          <span>Estimated fees</span>
          <b>{money(cost)}</b>
        </div>
        <div className={s.line}>
          <span>Turnover · maker share</span>
          <b>
            {money(q.turnover)} · {pct(q.makerShare)}
          </b>
        </div>
        <div className={s.line}>
          <span>Slippage · Sweep cost</span>
          <b>
            {money(q.sweepCost)}
            {q.sweepBps !== null ? " · " + q.sweepBps.toFixed(2) + " bps" : ""}
          </b>
        </div>
      </section>
    </div>
  );
}

function StrategyComparison({
  settings = defaults,
  asset: initial,
}: {
  settings?: Settings;
  asset: Symbol;
}) {
  const [asset, chooseAsset] = useState(initial);
  const [scenario, select] = useState<Scenario>(settings.scenario);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<Comparison>();
  const [error, setError] = useState("");
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  async function compare() {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setRunning(true);
    setError("");
    try {
      const data = await compareStrategies(
        { ...settings, scenario },
        asset,
        async () => {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
          controller.signal.throwIfAborted();
        },
      );
      setResult(data);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : "Run failed");
    } finally {
      current.current = null;
      if (!controller.signal.aborted) setRunning(false);
    }
  }
  return (
    <section className={s.panel} aria-busy={running}>
      <div className={s.header}>
        <h3>
          <GitCompareArrows size={17} />
          Strategy comparison
        </h3>
        <div className={s.actions}>
          <select
            aria-label="Backtest asset"
            value={asset}
            disabled={running}
            onChange={(e) => {
              chooseAsset(e.target.value as Symbol);
              setResult(undefined);
              setError("");
            }}
          >
            <option>AXIS</option>
            <option>TATA</option>
          </select>
          <select
            value={scenario}
            aria-label="Backtest scenario"
            disabled={running}
            onChange={(e) => {
              select(e.target.value as Scenario);
              setResult(undefined);
              setError("");
            }}
          >
            {presets.map((id) => (
              <option key={id} value={id}>
                {scenarios[id].name}
              </option>
            ))}
          </select>
          <button className={s.export} disabled={running} onClick={compare}>
            {running ? "Running…" : "Run backtest"}
          </button>
          {result && (
            <button
              aria-label="Download comparison"
              onClick={() => download([], "json", result)}
            >
              <Download size={14} /> JSON
            </button>
          )}
        </div>
      </div>
      <p className={s.caption}>
        Synthetic {asset} · {settings.steps} ticks · Seed {settings.seed}. Each
        rule starts in its own copy of the simulated market. Your wallet stays
        unchanged.
      </p>
      {error && (
        <div className={s.alert} role="alert">
          {error}
        </div>
      )}
      {result && (
        <div className={s.scroll}>
          <table aria-label="Backtest results">
            <thead>
              <tr>
                {[
                  "Strategy",
                  "Total P&L",
                  "Return",
                  "Max drawdown",
                  "Units filled",
                  "Turnover",
                  "Sweep cost",
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.results.map(({ rule, summary: r, filled, requested }) => (
                <tr key={rule}>
                  <td>{rule}</td>
                  <td className={tone(r.profit)}>{signed(r.profit)}</td>
                  <td>{pct(r.returnPct)}</td>
                  <td>{pct(r.maxDrawdown)}</td>
                  <td>{requested ? filled + " / " + requested : "—"}</td>
                  <td>{money(r.turnover)}</td>
                  <td>{money(r.sweepCost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <details>
        <summary>Strategy rules</summary>
        <p>
          Hold keeps both opening assets. Every five ticks from tick ten,
          momentum buys 20 {asset} if the price is above its ten-tick average
          and sells 20 below it. Mean reversion takes the opposite side. At the
          average both wait. Orders reach the next tick’s book and any unfilled
          quantity expires. Each rule can affect later prices in its own run.
        </p>
        <p>
          Returns include both assets marked at the last trade, with no forced
          sale. These synthetic runs use zero fees and exclude your exposure and
          fee estimates.
        </p>
      </details>
    </section>
  );
}
export function Portfolio({
  market,
  stamp,
  settings,
  asset,
  trade,
}: {
  market: Market;
  stamp?: Date;
  settings?: Settings;
  asset: Symbol;
  trade: (asset: Symbol) => void;
}) {
  const [data, setData] = useState<PerformanceReport>(),
    [issue, report] = useState("");
  // One request per portfolio, even when market frames arrive faster than HTTP replies.
  const pending = useRef<Promise<PerformanceReport> | null>(null);
  useEffect(() => {
    let ignore = false;
    pending.current ??= market.performance().finally(() => {
      pending.current = null;
    });
    pending.current
      .then((r) => {
        if (!ignore) {
          setData(r);
          report("");
        }
      })
      .catch((e) => {
        if (!ignore) report(e.message);
      });
    return () => {
      ignore = true;
    };
  }, [market, stamp]);
  if (issue)
    return (
      <section className={s.panel} role="alert">
        {issue}
      </section>
    );
  if (!data) return <section className={s.panel}>Loading portfolio…</section>;
  const q = data.summary;
  return (
    <div className={s.dashboard}>
      <div className={s.header}>
        <div className={s.identity}>
          <Wallet size={21} />
          <h2>Portfolio</h2>
          <small>
            INR · {data.imported ? "Since import" : "Since wallet opening"}
          </small>
        </div>
        <button className={s.export} onClick={() => download([], "json", data)}>
          <Download size={15} />
          Report
        </button>
      </div>
      {q.equity === null && (
        <div role="status" className={s.alert}>
          Waiting for a price for{" "}
          {data.holdings
            .filter((h) => !h.mark && h.qty)
            .map((h) => h.asset)
            .join(" and ")}
          . Total equity and portfolio returns are unavailable.
        </div>
      )}
      <div className={s.cards}>
        <section>
          <small>Portfolio equity</small>
          <strong>{money(q.equity)}</strong>
          <span>{money(q.cash)} cash</span>
        </section>
        <section>
          <small>Total P&L</small>
          <strong className={tone(q.profit)}>{signed(q.profit)}</strong>
          <span>{pct(q.returnPct)} return</span>
        </section>
        <section>
          <small>Realized P&L</small>
          <strong className={tone(q.realized)}>{signed(q.realized)}</strong>
          <span>
            {pct(q.winRate)} win rate · {q.sellOrders}{" "}
            {q.sellOrders === 1 ? "sell" : "sells"}
          </span>
        </section>
        <section>
          <small>Unrealized P&L</small>
          <strong className={tone(q.unrealized)}>{signed(q.unrealized)}</strong>
          <span>{money(q.reservedCash)} held cash</span>
        </section>
        <section>
          <small>Max drawdown</small>
          <strong className={q.maxDrawdown ? s.negative : ""}>
            {pct(q.maxDrawdown)}
          </strong>
          <span>{pct(q.drawdown)} current</span>
        </section>
      </div>
      <div className={s.primary}>
        <PerformanceChart points={data.curve} />
        <Allocation data={data} />
      </div>
      <ExecutionLog data={data} trade={trade} />
      <Scenarios data={data} />
      <StrategyComparison key={asset} asset={asset} settings={settings} />
      <details>
        <summary>How these numbers are calculated</summary>
        <p>
          Opening units use the last price when the wallet opened or the first
          subsequent trade. Purchases adjust average cost. Each sale realizes
          proceeds minus the released cost. A profitable sell order counts as
          one win across all its fills.
        </p>
        <p>
          Equity includes reserved cash and inventory. Deposits of{" "}
          {money(q.deposits)} are excluded from P&L. Drawdown is the decline
          from the highest deposit-adjusted return. Chart points follow
          execution order, with very long histories sampled for display.
        </p>
        <p>
          Sweep cost compares each taker fill with that order’s first execution.
          This cost is already reflected in P&L. Fee and exposure controls are
          estimates only. One basis point equals 0.01%.
        </p>
      </details>
    </div>
  );
}
