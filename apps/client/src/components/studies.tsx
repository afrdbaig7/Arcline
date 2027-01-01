import { type StudyBar } from "@repo/terminal";
import s from "./studies.module.css";
export type Oscillator = "rsi14" | "macd" | null;
export function Studies({
  bands,
  toggle,
  oscillator,
  select,
  bar,
  count,
}: {
  bands: boolean;
  toggle: () => void;
  oscillator: Oscillator;
  select: (v: Oscillator) => void;
  bar?: StudyBar;
  count: number;
}) {
  const fmt = (x?: number | null) => (x == null ? "—" : x.toFixed(2));
  const required = Math.max(
    bands ? 20 : 0,
    oscillator === "macd" ? 34 : oscillator === "rsi14" ? 15 : 0,
  );
  return (
    <div className={s.controls}>
      <button
        aria-pressed={bands}
        onClick={toggle}
        title="Bollinger Bands · 20 closes and 2 standard deviations"
      >
        BB 20
      </button>
      <button
        aria-pressed={oscillator === "rsi14"}
        onClick={() => select(oscillator === "rsi14" ? null : "rsi14")}
        title="Relative strength index · Wilder, 14 periods"
      >
        RSI 14
      </button>
      <button
        aria-pressed={oscillator === "macd"}
        onClick={() => select(oscillator === "macd" ? null : "macd")}
        title="Moving average convergence divergence · 12, 26, 9"
      >
        MACD
      </button>
      {bands && (
        <span title="Upper, middle and lower bands">
          BB{" "}
          <b>
            {fmt(bar?.bbUpper)} / {fmt(bar?.bbMiddle)} / {fmt(bar?.bbLower)}
          </b>
        </span>
      )}
      {oscillator === "rsi14" && (
        <span>
          RSI <b>{fmt(bar?.rsi14)}</b>
        </span>
      )}
      {oscillator === "macd" && (
        <span>
          MACD <b>{fmt(bar?.macd)}</b> Signal <em>{fmt(bar?.signal)}</em> Δ{" "}
          <b>{fmt(bar?.histogram)}</b>
        </span>
      )}
      {count < required && (
        <small>
          Need {required - count} more {required - count === 1 ? "bar" : "bars"}{" "}
          for full history
        </small>
      )}
    </div>
  );
}
