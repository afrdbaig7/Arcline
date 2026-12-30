"use client";

import { decimal } from "@/utils";
import Link from "next/link";
import { ArrowLeftRight, ArrowUpRight } from "lucide-react";
import type { orderSide, orderType } from "@repo/common/common";
import styles from "@/screens/desk.module.css";

type TicketProps = {
  best?: number;
  price: string;
  qty: string;
  side: orderSide;
  type: orderType;
  isPrice: boolean;
  balance: { amount: number; qty: number };
  currency: string;
  asset: string;
  signedIn: boolean;
  onType: (type: orderType) => void;
  onPrice: (value: string) => void;
  onQty: (value: string) => void;
  onSide: (value: orderSide) => void;
  toggle: () => void;
  submit: () => void;
};

export default function OrderTicket({
  best,
  price,
  qty,
  side,
  type,
  isPrice,
  balance,
  currency,
  asset,
  signedIn,
  onType,
  onPrice,
  onQty,
  onSide,
  toggle,
  submit,
}: TicketProps) {
  const market = type === "MARKET";
  const byPrice = market && isPrice;
  const value = Number(price) * Number(qty);
  const numeric = (value: string) => (isNaN(Number(value)) ? "" : value);
  return (
    <aside className={styles.ticket} data-side={side}>
      <h2>
        Place order <span className={styles.paper}>Paper</span>
      </h2>
      <div className={styles.side}>
        <button aria-pressed={side === "BUY"} onClick={() => onSide("BUY")}>
          Buy
        </button>
        <button aria-pressed={side === "SELL"} onClick={() => onSide("SELL")}>
          Sell
        </button>
      </div>
      <div className={styles.types}>
        <button aria-pressed={!market} onClick={() => onType("LIMIT")}>
          Limit
        </button>
        <button aria-pressed={market} onClick={() => onType("MARKET")}>
          Market
        </button>
      </div>
      <div className={styles.available}>
        Available cash{" "}
        <span>
          {signedIn ? balance.amount.toLocaleString("en-IN") + " INR" : "—"}
        </span>
      </div>
      <div className={styles.available}>
        Available quantity{" "}
        <span>
          {signedIn ? balance.qty.toLocaleString("en-IN") + " " + asset : "—"}
        </span>
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {!market && (
          <div className={styles.quantity}>
            <label>
              Limit price
              <span>
                <input
                  name="price"
                  aria-label="Price"
                  inputMode="decimal"
                  placeholder="0"
                  value={price}
                  onChange={(event) => onPrice(numeric(event.target.value))}
                />{" "}
                {currency}
              </span>
            </label>
            {best !== undefined && (
              <button type="button" onClick={() => onPrice(String(best))}>
                Best {side === "BUY" ? "ask" : "bid"} ₹{decimal(best)}
              </button>
            )}
          </div>
        )}
        <div className={styles.quantity}>
          <label>
            {byPrice ? "Price" : "Quantity"}
            <span>
              <input
                name={byPrice ? "price" : "qty"}
                aria-label={byPrice ? "Price" : "Quantity"}
                inputMode="decimal"
                placeholder="0"
                value={byPrice ? price : qty}
                onChange={(event) =>
                  (byPrice ? onPrice : onQty)(numeric(event.target.value))
                }
              />
              {byPrice ? currency : asset}
            </span>
          </label>
          {market && (
            <button type="button" onClick={toggle}>
              <ArrowLeftRight size={13} />
              {byPrice ? "Use quantity" : "Use price"}
            </button>
          )}
        </div>
        {!byPrice && (
          <div className={styles.sizes}>
            {[1, 5, 10, 25, 50].map((n) => (
              <button
                type="button"
                key={n}
                onClick={() => onQty(String(n))}
                aria-pressed={Number(qty) === n}
              >
                {n}
              </button>
            ))}
          </div>
        )}
        {!market && (
          <div className={styles.total}>
            {side === "BUY" ? "Max cost" : "Limit value"}{" "}
            <strong key={value}>
              {value > 0 && Number.isFinite(value) ? "₹" + decimal(value) : "—"}
            </strong>
          </div>
        )}
        {signedIn ? (
          <button className={`btn mt-6 ${styles.submit}`} type="submit">
            {side === "BUY" ? "Buy" : "Sell"} {asset}
          </button>
        ) : (
          <Link href="/auth" className="btn primary w-full mt-6">
            Get virtual funds <ArrowUpRight size={17} />
          </Link>
        )}
      </form>
    </aside>
  );
}
