import { Studies, type Oscillator } from "@/components/studies";
import { useEffect, useRef, useState } from "react";
import { ChartCandlestick, ChartSpline } from "lucide-react";
import { indicators, periods, type Period } from "@repo/terminal";
import type { Candle } from "@repo/common/common";
import c from "./terminal.module.css";

export const price = (n?: number | null) =>
  n == null
    ? "—"
    : n.toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
export function Spark({ bars }: { bars: Candle[] }) {
  const pts = bars.slice(-32).map((b) => b.close);
  const min = Math.min(...pts),
    range = Math.max(...pts) - min || 1;
  return (
    <svg className={c.spark} viewBox="0 0 100 32" aria-hidden="true">
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
        points={pts
          .map(
            (p, i) =>
              (i * 98) / (pts.length - 1 || 1) +
              1 +
              "," +
              (29 - (26 * (p - min)) / range),
          )
          .join(" ")}
      />
    </svg>
  );
}

export function Chart({
  initialArea = false,
  history,
  period,
  onPeriod,
  pin,
  onUnpin,
}: {
  initialArea?: boolean;
  history: Candle[];
  period: Period;
  onPeriod: (p: Period) => void;
  pin: number | null;
  onUnpin: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [bands, toggleBands] = useState(false),
    [oscillator, select] = useState<Oscillator>(null);
  const [hover, inspect] = useState<number | null>(null);
  const [candles, toggle] = useState(!initialArea),
    [sma, setSma] = useState(true),
    [vwap, setVwap] = useState(false);
  useEffect(() => {
    const observer = new ResizeObserver((entries) =>
      setWidth(Math.max(190, Math.floor(entries[0].contentRect.width))),
    );
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  const all = indicators(history);
  const length = Math.min(all.length, Math.floor((width - 68) / 8), 92);
  const pinned =
    pin === null ? -1 : all.findLastIndex((b) => b.timestamp <= pin);
  const start = Math.max(
    0,
    Math.min(
      all.length - length,
      pinned < 0 ? Infinity : pinned - Math.floor(length / 2),
    ),
  );
  const bars = all.slice(start, start + length);
  const selected = hover ?? (pinned >= 0 ? pinned - start : length - 1);
  const reading = bars[selected] ?? bars.at(-1);
  const last = bars.at(-1);
  const plot = width - 64,
    step = plot / Math.max(6, bars.length),
    x = (i: number) => plot - step * (bars.length - i - 0.5);
  const lo = Math.min(
    ...bars.map((b) =>
      Math.min(
        b.low,
        bands && b.bbLower !== null ? b.bbLower : Infinity,
        (sma && b.sma10) || Infinity,
        (vwap && b.vwap) || Infinity,
      ),
    ),
  );
  const high = Math.max(
    ...bars.map((b) =>
      Math.max(
        b.high,
        bands && b.bbUpper !== null ? b.bbUpper : -Infinity,
        (sma && b.sma10) || 0,
        (vwap && b.vwap) || 0,
      ),
    ),
  );
  const span = Math.max(0.2, high - lo) * 1.2,
    min = (high + lo - span) / 2;
  const y = (n: number) => 216 - ((n - min) / span) * 204;
  const volume = Math.max(1, ...bars.map((b) => b.volume));
  const line = (
    key: "vwap" | "sma10" | "close" | "bbUpper" | "bbLower" | "bbMiddle",
  ) =>
    bars
      .flatMap((b, i) => (b[key] == null ? [] : [x(i) + "," + y(b[key])]))
      .join(" ");
  const stamp = (sec: number) =>
    new Date(sec * 1000).toLocaleString(
      "en-GB",
      period === "1m" || period === "1h"
        ? { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }
        : { day: "numeric", month: "short" },
    );
  const extent =
    oscillator === "rsi14"
      ? 1
      : Math.max(
          0.0001,
          ...bars.flatMap((b) => [
            Math.abs(b.macd ?? 0),
            Math.abs(b.signal ?? 0),
            Math.abs(b.histogram ?? 0),
          ]),
        );
  const level = (n: number) =>
    oscillator === "rsi14" ? 385 - n : 335 - (48 * n) / extent;
  const oscillatorLine = (key: "rsi14" | "macd" | "signal") =>
    bars
      .flatMap((b, i) => (b[key] === null ? [] : [x(i) + "," + level(b[key])]))
      .join(" ");
  const count = Math.max(1, Math.floor(plot / 128));
  return (
    <>
      <div className={c.tools}>
        <div className={c.tabs}>
          {periods.map((p) => (
            <button
              key={p}
              aria-pressed={period === p}
              onClick={() => onPeriod(p)}
            >
              {p}
            </button>
          ))}
        </div>
        <div className={c.tabs}>
          <button
            className={c.ma}
            aria-pressed={sma}
            title="Ten-bar simple moving average"
            onClick={() => setSma(!sma)}
          >
            SMA 10
          </button>
          <button
            className={c.vwap}
            aria-pressed={vwap}
            title="Volume-weighted typical price over loaded bars"
            onClick={() => setVwap(!vwap)}
          >
            VWAP
          </button>
          <button
            aria-label="Candlesticks"
            aria-pressed={candles}
            onClick={() => toggle(true)}
          >
            <ChartCandlestick size={16} />
          </button>
          <button
            aria-label="Area chart"
            aria-pressed={!candles}
            onClick={() => toggle(false)}
          >
            <ChartSpline size={16} />
          </button>
        </div>
      </div>
      <Studies
        bands={bands}
        toggle={() => toggleBands(!bands)}
        oscillator={oscillator}
        select={select}
        bar={reading}
        count={all.length}
      />
      <div className={c.ohlc}>
        {reading && (
          <>
            <span>{stamp(reading.timestamp)}</span>
            {(["open", "high", "low", "close"] as const).map((k) => (
              <span key={k}>
                {k[0].toUpperCase()} <b>{price(reading[k])}</b>
              </span>
            ))}
            <span>
              Vol <b>{reading.volume}</b>
            </span>
            {pin !== null && (
              <button onClick={onUnpin}>Return to latest ↗</button>
            )}
          </>
        )}
      </div>
      <div className={c.plot} ref={box}>
        {!last ? (
          <div className={c.empty}>Waiting for a trade in this market</div>
        ) : (
          <svg
            viewBox={`0 0 ${width} ${oscillator ? 412 : 300}`}
            role="img"
            aria-label={`${bars.length} candles with volume. Last close ${price(last.close)}`}
            onPointerMove={(e) =>
              inspect(
                Math.max(
                  0,
                  Math.min(
                    length - 1,
                    length +
                      Math.floor(
                        (e.clientX -
                          e.currentTarget.getBoundingClientRect().left -
                          plot) /
                          step,
                      ),
                  ),
                ),
              )
            }
            onPointerLeave={() => inspect(null)}
          >
            <defs>
              <linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
                <stop stopColor="var(--acid)" stopOpacity=".28" />
                <stop offset="1" stopColor="var(--acid)" stopOpacity="0" />
              </linearGradient>
            </defs>
            {Array.from({ length: 5 }, (_, i) => {
              const n = min + (span * i) / 4;
              return (
                <g key={i}>
                  <path d={`M0 ${y(n)}H${plot}`} stroke="var(--subtle)" />
                  <text x={plot + 8} y={y(n) + 4}>
                    {price(n)}
                  </text>
                </g>
              );
            })}
            {bars.map((b, i) => {
              const color = b.close >= b.open ? "var(--up)" : "var(--down)";
              const h = (b.volume / volume) * 42,
                dx = Math.min(13, step * 0.67);
              return (
                <g key={b.timestamp} fill={color}>
                  <rect
                    opacity=".42"
                    x={x(i) - dx / 2}
                    width={dx}
                    y={270 - h}
                    height={h}
                    rx="1"
                  />
                  {candles && (
                    <>
                      <path
                        d={`M${x(i)} ${y(b.high)}V${y(b.low)}`}
                        stroke={color}
                      />
                      <rect
                        x={x(i) - dx / 2}
                        y={y(Math.max(b.open, b.close))}
                        width={dx}
                        height={Math.max(1.3, Math.abs(y(b.close) - y(b.open)))}
                        rx="1"
                      />
                    </>
                  )}
                  {i % Math.ceil(length / count) === 0 && (
                    <text
                      x={Math.min(plot - 78, x(i))}
                      y={oscillator ? 405 : 292}
                    >
                      {stamp(b.timestamp)}
                    </text>
                  )}
                </g>
              );
            })}
            {!candles && (
              <>
                <polygon
                  points={
                    line("close") +
                    " " +
                    x(length - 1) +
                    ",224 " +
                    x(0) +
                    ",224"
                  }
                  fill="url(#area)"
                />
                <polyline
                  points={line("close")}
                  stroke="var(--acid)"
                  fill="none"
                  strokeWidth="2"
                />
              </>
            )}
            {bands &&
              (["bbUpper", "bbMiddle", "bbLower"] as const).map((k) => (
                <polyline
                  key={k}
                  points={line(k)}
                  stroke="#74d8ff"
                  strokeWidth="1.2"
                  fill="none"
                  strokeDasharray={k === "bbMiddle" ? "4 3" : undefined}
                  opacity={k === "bbMiddle" ? 0.6 : 0.88}
                />
              ))}
            {oscillator && (
              <g
                aria-label={oscillator === "rsi14" ? "RSI chart" : "MACD chart"}
              >
                <rect y={280} width={plot} height={110} fill="#aa89ff06" />
                {(oscillator === "rsi14" ? [30, 70] : [-extent, 0, extent]).map(
                  (n) => (
                    <g key={n}>
                      <path
                        d={"M0 " + level(n) + "H" + plot}
                        stroke="#ffffff30"
                        strokeDasharray="3 4"
                      />
                      <text x={plot + 9} y={level(n) + 3}>
                        {oscillator === "rsi14" ? n : n.toFixed(2)}
                      </text>
                    </g>
                  ),
                )}
                {oscillator === "macd" && (
                  <>
                    {bars.map((b, i) =>
                      b.histogram === null ? null : (
                        <rect
                          key={i}
                          x={x(i) - step * 0.33}
                          width={step * 0.66}
                          y={Math.min(level(0), level(b.histogram))}
                          height={Math.abs(level(b.histogram) - level(0))}
                          fill={b.histogram < 0 ? "var(--down)" : "var(--up)"}
                          opacity=".65"
                        />
                      ),
                    )}
                    <polyline
                      points={oscillatorLine("signal")}
                      stroke="#ffbf6d"
                      strokeWidth="1.5"
                      fill="none"
                    />
                  </>
                )}
                <polyline
                  points={oscillatorLine(oscillator)}
                  stroke="#c3a5ff"
                  strokeWidth="1.8"
                  fill="none"
                />
                {(hover !== null || pin !== null) && (
                  <path
                    d={"M" + x(selected) + " 280V390"}
                    stroke="var(--muted)"
                    strokeDasharray="3 4"
                  />
                )}
              </g>
            )}
            {sma && (
              <polyline
                points={line("sma10")}
                fill="none"
                stroke="#f5c473"
                strokeWidth="1.6"
              />
            )}
            {vwap && (
              <polyline
                points={line("vwap")}
                fill="none"
                stroke="#9ea6ff"
                strokeWidth="1.6"
              />
            )}
            {reading && (
              <>
                {(hover !== null || pin !== null) && (
                  <path
                    d={`M${x(selected)} 0V272`}
                    stroke="var(--muted)"
                    strokeDasharray="3 4"
                  />
                )}
                <path
                  d={`M0 ${y(reading.close)}H${plot}`}
                  stroke="var(--acid)"
                  opacity=".6"
                  strokeDasharray="3 5"
                />
                <rect
                  x={plot}
                  y={y(reading.close) - 11}
                  width="64"
                  height="22"
                  rx="4"
                  fill="var(--acid)"
                />
                <text
                  x={plot + 32}
                  y={y(reading.close) + 4}
                  style={{ fill: "#121506", fontWeight: 700 }}
                  textAnchor="middle"
                >
                  {price(reading.close)}
                </text>
                <circle
                  cx={x(selected)}
                  cy={y(reading.close)}
                  r="4.4"
                  fill="var(--acid)"
                  stroke="#172309"
                />
              </>
            )}
          </svg>
        )}
      </div>
    </>
  );
}
