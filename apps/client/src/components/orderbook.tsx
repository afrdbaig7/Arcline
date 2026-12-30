"use client";

import type { ClientOrderBook, Order } from "@repo/common/common";
import { decimal } from "@/utils";
import styles from "@/screens/desk.module.css";

export default function OrderBook({
  book,
  trades,
  currency,
  asset,
  recent,
  setRecent,
  priceTone,
  onSelect,
}: {
  book: ClientOrderBook;
  trades: Order[];
  currency: string;
  asset: string;
  priceTone?: string;
  onSelect: (price: number, side: "BUY" | "SELL") => void;
  recent: boolean;
  setRecent: (value: boolean) => void;
}) {
  const bidSize = book.bids.reduce((sum, b) => sum + b.qty, 0);
  const askSize = book.asks.reduce((sum, a) => sum + a.qty, 0);
  const ratio =
    bidSize + askSize ? Math.round((100 * bidSize) / (bidSize + askSize)) : 0;
  function levels(side: "asks" | "bids") {
    const rows = side === "bids" ? book.bids.slice().reverse() : book.asks;
    const max = Math.max(...rows.map((row) => row.qty), 1);
    return (
      <div className={styles.levels} data-side={side}>
        {rows.length ? (
          rows.map(({ price, qty }) => (
            <button
              type="button"
              className={styles.level}
              key={price}
              title={`Set ${side === "asks" ? "buy" : "sell"} limit at ₹${price}`}
              onClick={() => onSelect(price, side === "asks" ? "BUY" : "SELL")}
            >
              <i style={{ width: (qty / max) * 100 + "%" }} />
              <span>{decimal(price)}</span>
              <span>{qty.toLocaleString("en-IN")}</span>
            </button>
          ))
        ) : (
          <p>No {side} yet</p>
        )}
      </div>
    );
  }
  return (
    <section className={styles.book}>
      <header className={styles.bar}>
        <button aria-pressed={!recent} onClick={() => setRecent(false)}>
          Order book
        </button>
        <button aria-pressed={recent} onClick={() => setRecent(true)}>
          Trades
        </button>
      </header>
      <div className={styles.labels}>
        <span>Price ({currency})</span>
        <span>Qty ({asset})</span>
      </div>
      {recent ? (
        <div className={styles.levels}>
          {trades.length ? (
            trades
              .slice()
              .reverse()
              .map((trade, index) => (
                <div className={styles.level} key={trade.id + index}>
                  <span className={trade.side === "BUY" ? "up" : "down"}>
                    {trade.price}
                  </span>
                  <span>{trade.qty.toLocaleString("en-IN")}</span>
                </div>
              ))
          ) : (
            <p>No trades yet</p>
          )}
        </div>
      ) : (
        <>
          {levels("asks")}
          <div className={styles.middle}>
            <strong className={priceTone}>
              {decimal(book.lastTradedPrice)}
            </strong>
            <span>Last price</span>
          </div>
          {levels("bids")}
          {!!(bidSize + askSize) && (
            <div className={styles.ratio}>
              <div>
                <span className="up">Bids {ratio}%</span>
                <span className="down">Asks {100 - ratio}%</span>
              </div>
              <i>
                <b style={{ width: ratio + "%" }} />
              </i>
            </div>
          )}
        </>
      )}
    </section>
  );
}
