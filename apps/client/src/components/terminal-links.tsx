"use client";
import { useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  ChartCandlestick,
  Check,
  RotateCcw,
  Activity,
  Terminal,
} from "lucide-react";
import { decimal, tradePath } from "@/utils";
import { type Snapshot, topPrices } from "./market";
import styles from "./practice.module.css";

const initial = { cash: 100000, units: 1000, receipt: "", count: 0 };
const rupees = (n?: number) => (n === undefined ? "—" : "₹" + decimal(n));
export default function TerminalLinks({ snapshot }: { snapshot: Snapshot }) {
  const [wallet, setWallet] = useState(initial);
  const [qty, setQty] = useState(10);
  const [buy, setBuy] = useState(true);
  const book = snapshot?.book;
  const { bid, ask, spread } = book
    ? topPrices(book)
    : { bid: undefined, ask: undefined, spread: undefined };
  const bids = book?.bids.reduce((total, row) => total + row.qty, 0);
  const asks = book?.asks.reduce((total, row) => total + row.qty, 0);
  const stats = [
    ["Last price", rupees(book?.lastTradedPrice || undefined)],
    ["Best bid", rupees(bid), "up"],
    ["Best ask", rupees(ask), "down"],
    ["Spread", rupees(spread)],
    ["Bid size", bids?.toLocaleString("en-IN") ?? "—"],
    ["Ask size", asks?.toLocaleString("en-IN") ?? "—"],
  ];
  const levels = buy ? book?.asks : book?.bids.slice().reverse();
  let remaining = qty,
    costPaise = 0;
  for (const { price, qty: available } of levels ?? []) {
    const fill = Math.min(remaining, available);
    costPaise += Math.round(price * 100) * fill;
    remaining -= fill;
    if (!remaining) break;
  }
  const total = costPaise / 100;
  const error = !book
    ? "Waiting for market data"
    : remaining
      ? "Insufficient market depth"
      : buy && total > wallet.cash
        ? "Insufficient virtual cash"
        : !buy && qty > wallet.units
          ? "Insufficient AXIS"
          : "";
  const trade = () => {
    if (error) return;
    setWallet({
      cash:
        (Math.round(wallet.cash * 100) + (buy ? -costPaise : costPaise)) / 100,
      units: wallet.units + (buy ? qty : -qty),
      receipt: `${buy ? "Bought" : "Sold"} ${qty} AXIS for ${rupees(total)}`,
      count: wallet.count + 1,
    });
  };
  return (
    <>
      <section aria-label="AXIS market snapshot" className={styles.ribbon}>
        <div className={`wrap ${styles.stats}`}>
          <Link href={tradePath}>
            <Activity size={20} /> AXIS / INR <ArrowUpRight size={15} />
          </Link>
          {stats.map(([label, value, tone]) => (
            <div key={label}>
              {label}
              <strong key={value} className={tone}>
                {value}
              </strong>
            </div>
          ))}
        </div>
      </section>
      <section className={`wrap ${styles.practice}`} id="practice">
        <div className={styles.intro}>
          <span className="eyebrow">
            <ChartCandlestick size={17} />
            Instant practice
          </span>
          <h2>
            Your first trade,
            <br />
            <em>in seconds.</em>
          </h2>
          <p>
            Pick a side and move the slider. This practice wallet uses the
            latest AXIS order book and resets on reload. Your account stays
            untouched.
          </p>
          <div className={styles.links}>
            <Link href={tradePath} className="text-link">
              Trading desk <ArrowUpRight size={16} />
            </Link>
            <Link href="/console" className="text-link">
              <Terminal size={16} />
              Arc Console <ArrowUpRight size={16} />
            </Link>
          </div>
        </div>
        <div className={styles.panel} data-buy={buy}>
          <header>
            <div>
              Virtual cash<b key={wallet.cash}>{rupees(wallet.cash)}</b>
            </div>
            <div>
              AXIS held
              <b key={wallet.units}>{wallet.units.toLocaleString("en-IN")}</b>
            </div>
            <button
              className="icon-btn"
              title="Reset wallet"
              aria-label="Reset wallet"
              onClick={() => {
                setWallet(initial);
                setQty(10);
                setBuy(true);
              }}
            >
              <RotateCcw size={17} />
            </button>
          </header>
          <div className={styles.sides}>
            <button onClick={() => setBuy(true)} aria-pressed={buy}>
              Buy
            </button>
            <button onClick={() => setBuy(false)} aria-pressed={!buy}>
              Sell
            </button>
          </div>
          <label htmlFor="size">
            Quantity <b>{qty} AXIS</b>
          </label>
          <input
            type="range"
            id="size"
            min={1}
            max={200}
            step={1}
            value={qty}
            onChange={(e) => setQty(Number(e.target.value))}
          />
          <div className={styles.detail}>
            Average fill <b>{rupees(remaining ? undefined : total / qty)}</b>
          </div>
          <div className={styles.detail}>
            {buy ? "Total cost" : "You receive"}
            <b>{rupees(remaining ? undefined : total)}</b>
          </div>
          <button className={styles.trade} disabled={!!error} onClick={trade}>
            {wallet.count > 0 && (
              <span
                key={wallet.count}
                className={styles.burst}
                aria-hidden="true"
              >
                {Array.from({ length: 18 }, (_, i) => (
                  <i
                    key={i}
                    style={{
                      left: 5 + i * 5.3 + "%",
                      transform: `rotate(${i * 11 - 91}deg)`,
                      animationDelay: ((i * 37) % 140) + "ms",
                    }}
                  />
                ))}
              </span>
            )}
            {error || `Practice ${buy ? "buy" : "sell"} · ${qty} AXIS`}
          </button>
          <div className={styles.receipt} role="status">
            {wallet.receipt ? (
              <span key={wallet.count}>
                <Check size={16} />
                {wallet.receipt}
              </span>
            ) : (
              "No sign-up needed · Virtual funds only"
            )}
          </div>
        </div>
      </section>
    </>
  );
}
