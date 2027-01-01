import type { Candle } from "@repo/common/common";

// Seed each EMA with an arithmetic mean over its own first full window.
function ema(period: number) {
  let count = 0,
    total = 0,
    mean = 0;
  return (n: number) => {
    if (++count <= period) {
      total += n;
      if (count < period) return null;
      mean = total / period;
    } else mean += ((n - mean) * 2) / (period + 1);
    return mean;
  };
}
const precise = (v: number | null) => (v === null ? null : +v.toFixed(6));
export function indicators(bars: Candle[]) {
  let volume = 0,
    value = 0,
    rolling = 0,
    gain = 0,
    loss = 0;
  const fast = ema(12),
    slow = ema(26),
    signal = ema(9);
  return bars.map((bar, i) => {
    volume += bar.volume;
    value += ((bar.high + bar.low + bar.close) / 3) * bar.volume;
    rolling += bar.close - (bars[i - 10]?.close ?? 0);
    const delta = i ? bar.close - bars[i - 1]!.close : 0;
    if (i <= 14) {
      gain += Math.max(0, delta) / 14;
      loss += Math.max(0, -delta) / 14;
    } else {
      gain = (gain * 13 + Math.max(0, delta)) / 14;
      loss = (loss * 13 + Math.max(0, -delta)) / 14;
    }
    const rsi = i < 14 ? null : gain + loss ? (100 * gain) / (gain + loss) : 50;
    const a = fast(bar.close),
      b = slow(bar.close);
    const macd = a !== null && b !== null ? a - b : null;
    const trigger = macd === null ? null : signal(macd);
    let mid = null,
      upper = null,
      lower = null;
    if (i >= 19) {
      // Two passes avoid subtracting nearly equal squared prices.
      let sum = 0,
        squared = 0;
      for (let j = i - 19; j <= i; j++) sum += bars[j]!.close;
      mid = sum / 20;
      for (let j = i - 19; j <= i; j++) squared += (bars[j]!.close - mid) ** 2;
      const width = 2 * Math.sqrt(squared / 20);
      upper = mid + width;
      lower = mid - width;
    }
    return {
      ...bar,
      sma10: i >= 9 ? +(rolling / 10).toFixed(2) : null,
      vwap: volume ? +(value / volume).toFixed(2) : null,
      rsi14: precise(rsi),
      macd: precise(macd),
      signal: precise(trigger),
      histogram:
        trigger !== null && macd !== null ? precise(macd - trigger) : null,
      bbUpper: precise(upper),
      bbMiddle: precise(mid),
      bbLower: precise(lower),
    };
  });
}
export type StudyBar = ReturnType<typeof indicators>[number];
