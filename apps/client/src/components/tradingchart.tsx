"use client";

import { indicators, type StudyBar } from "@repo/terminal";
import { Studies, type Oscillator } from "./studies";
import { useMemo, useEffect, useRef, useState } from "react";
import {
  AreaSeries,
  LineSeries,
  HistogramSeries,
  CandlestickSeries,
  ColorType,
  LastPriceAnimationMode,
  createChart,
} from "lightweight-charts";
import type { Candle } from "@repo/common/common";
import {
  ChartCandlestick,
  ChartLine,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { decimal } from "@/utils";
import styles from "@/screens/desk.module.css";

export type ChartBar = Omit<Candle, "timestamp"> & {
  time: Candle["timestamp"];
};
const intervals = ["1m", "1h", "1d", "1w"] as const;
export type ChartInterval = (typeof intervals)[number];

export default function TradingChart({
  chartData,
  interval,
  onIntervalChange,
}: {
  chartData: ChartBar[];
  interval: ChartInterval;
  onIntervalChange: (value: ChartInterval) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [line, setLine] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [hover, setHover] = useState<ChartBar>();
  const candle = hover ?? chartData.at(-1);
  const [bands, toggleBands] = useState(false),
    [oscillator, select] = useState<Oscillator>(null);
  const study = useMemo(
    () => indicators(chartData.map((b) => ({ ...b, timestamp: b.time }))),
    [chartData],
  );
  const seriesKey = (line ? "area" : "candles") + String(bands) + oscillator;
  const update = useRef<(rows: ChartBar[], study: StudyBar[]) => void>(
    () => {},
  );
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") setExpanded(false);
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  useEffect(() => {
    if (!host.current) return;
    const chart = createChart(host.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#101212" },
        textColor: "#909993",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "#ffffff08" },
        horzLines: { color: "#ffffff0c" },
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.12, bottom: 0.27 },
      },
      timeScale: {
        borderVisible: false,
        timeVisible: interval === "1m" || interval === "1h",
        secondsVisible: false,
        rightOffset: 3,
      },
    });

    const volume = chart.addSeries(HistogramSeries, {
      priceScaleId: "volume",
      lastValueVisible: false,
      priceLineVisible: false,
      priceFormat: { type: "volume" },
    });
    chart
      .priceScale("volume")
      .applyOptions({ scaleMargins: { top: 0.81, bottom: 0 } });
    let fitted = false;
    const area = line
      ? chart.addSeries(AreaSeries, {
          lineColor: "#c1fa58",
          topColor: "#c1fa584d",
          bottomColor: "#c1fa5800",
          lineWidth: 2,
          lastPriceAnimation: matchMedia("(prefers-reduced-motion: reduce)")
            .matches
            ? LastPriceAnimationMode.Disabled
            : LastPriceAnimationMode.Continuous,
        })
      : null;
    const bars = !line
      ? chart.addSeries(CandlestickSeries, {
          upColor: "#50dea3",
          downColor: "#ff7382",
          wickUpColor: "#50dea3",
          wickDownColor: "#ff7382",
          borderVisible: false,
        })
      : null;
    let data: ChartBar[] = [];
    function overlay(
      key: "bbUpper" | "bbMiddle" | "bbLower" | "macd" | "signal" | "rsi14",
      color: string,
      pane = 0,
    ) {
      const series = chart.addSeries(
        LineSeries,
        {
          color,
          lineWidth: 1,
          lastValueVisible: false,
          priceLineVisible: false,
        },
        pane,
      );
      if (key === "rsi14")
        for (const n of [30, 70])
          series.createPriceLine({
            price: n,
            color: "#ffffff40",
            lineWidth: 1,
            axisLabelVisible: false,
          });
      return (study: StudyBar[]) =>
        series.setData(
          study.flatMap((b) =>
            b[key] === null ? [] : [{ time: b.timestamp, value: b[key] }],
          ),
        );
    }
    const layers = bands
      ? [
          overlay("bbUpper", "#7ad3ff"),
          overlay("bbMiddle", "#7ad3ff88"),
          overlay("bbLower", "#7ad3ff"),
        ]
      : [];
    if (oscillator === "rsi14") layers.push(overlay("rsi14", "#ceadff", 1));
    if (oscillator === "macd") {
      const histogram = chart.addSeries(
        HistogramSeries,
        { lastValueVisible: false, priceLineVisible: false },
        1,
      );
      layers.push(
        (study) =>
          histogram.setData(
            study.flatMap((b) =>
              b.histogram === null
                ? []
                : [
                    {
                      time: b.timestamp,
                      value: b.histogram,
                      color: b.histogram < 0 ? "#ff738287" : "#50dea387",
                    },
                  ],
            ),
          ),
        overlay("macd", "#ceadff", 1),
        overlay("signal", "#ffbf6d", 1),
      );
    }
    if (oscillator) chart.panes()[1]?.setStretchFactor(0.4);
    update.current = (rows, study) => {
      for (const updateLayer of layers) updateLayer(study);
      data = rows;
      volume.setData(
        rows.map((row) => ({
          time: row.time,
          value: row.volume,
          color: row.close >= row.open ? "#50dea355" : "#ff738259",
        })),
      );
      if (area)
        area.setData(rows.map(({ time, close }) => ({ time, value: close })));
      else bars?.setData(rows);
      if (!fitted && rows.length) {
        chart.timeScale().setVisibleLogicalRange({
          from: Math.max(-1, rows.length - 70),
          to: Math.max(rows.length + 1, 7),
        });
        fitted = true;
      }
    };
    chart.subscribeCrosshairMove(({ time }) =>
      setHover(
        time === undefined ? undefined : data.find((row) => row.time === time),
      ),
    );
    return () => chart.remove();
  }, [line, interval, bands, oscillator]);
  useEffect(() => {
    update.current(chartData, study);
  }, [chartData, study, line, interval, bands, oscillator]);

  return (
    <section
      className={styles.chart}
      data-expanded={expanded}
      aria-label="Price chart"
    >
      <header className={styles.bar}>
        <h2>Price chart</h2>
        <div className={styles.tabs}>
          <button
            aria-label="Candlestick chart"
            aria-pressed={!line}
            onClick={() => setLine(false)}
          >
            <ChartCandlestick size={16} />
          </button>
          <button
            aria-label="Area chart"
            aria-pressed={line}
            onClick={() => setLine(true)}
          >
            <ChartLine size={16} />
          </button>
        </div>
        <div className={styles.tabs}>
          {intervals.map((value) => (
            <button
              key={value}
              aria-pressed={interval === value}
              onClick={() => onIntervalChange(value)}
            >
              {value}
            </button>
          ))}
        </div>
        <button
          className={styles.expand}
          aria-label={expanded ? "Collapse chart" : "Expand chart"}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </header>
      <Studies
        bands={bands}
        toggle={() => toggleBands(!bands)}
        oscillator={oscillator}
        select={select}
        bar={
          hover ? study.find((b) => b.timestamp === hover.time) : study.at(-1)
        }
        count={study.length}
      />
      {candle && (
        <div className={styles.ohlc}>
          {(["open", "high", "low", "close"] as const).map((field) => (
            <span key={field}>
              {field[0].toUpperCase()}{" "}
              <b className={candle.close >= candle.open ? "up" : "down"}>
                {decimal(candle[field])}
              </b>
            </span>
          ))}
          <span title="Volume">
            Vol <b>{candle.volume.toLocaleString("en-IN")}</b>
          </span>
        </div>
      )}
      {!chartData.length && (
        <div className={styles.example}>
          Candles will appear when trades are recorded.
        </div>
      )}
      <div key={seriesKey + interval} className={styles.plot} ref={host} />
    </section>
  );
}
