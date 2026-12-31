"use client";

import { decimal } from "@/utils";
import Link from "next/link";
import { ArrowLeftRight, ArrowUpRight } from "lucide-react";
import type { orderSide, orderType } from "@repo/common/common";
import styles from "@/screens/desk.module.css";

export type Policy = "GTC" | "FOK" | "IOC" | "POST_ONLY" | "STOP" | "ICEBERG";
type TicketProps = {
  parameter: string;
  onParameter: (input: string) => void;
  pending: boolean;
  replacing: boolean;
  stopReplace: () => void;
  timeInForce: Policy;
  onPolicy: (policy: Policy) => void;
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
  parameter,
  onParameter,
  pending,
  replacing,
  stopReplace,
  timeInForce,
  onPolicy,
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
  const value = (Math.round(Number(price) * 100) * Number(qty)) / 100;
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
            {byPrice
              ? side === "BUY"
                ? "Max spend"
                : "Target proceeds"
              : "Quantity"}
            <span>
              <input
                name={byPrice ? "price" : "qty"}
                aria-label={byPrice ? "Price" : "Quantity"}
                inputMode={byPrice ? "decimal" : "numeric"}
                placeholder="0"
                value={byPrice ? price : qty}
                onChange={(event) =>
                  (byPrice ? onPrice : onQty)(numeric(event.target.value))
                }
              />
              {byPrice ? currency : asset}
            </span>
          </label>
          {market && timeInForce !== "STOP" && (
            <button type="button" onClick={toggle}>
              <ArrowLeftRight size={13} />
              {byPrice ? "Use quantity" : "Use cash"}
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
        <div className={styles.policy}>
          <label htmlFor="policy">Execution</label>
          <select
            id="policy"
            value={timeInForce}
            onChange={(event) => onPolicy(event.target.value as Policy)}
          >
            {!market && <option value="GTC">Good till cancelled</option>}
            <option value="FOK">Fill or kill</option>
            <option value="IOC">Immediate or cancel</option>
            {!market && <option value="POST_ONLY">Post only</option>}
            {!replacing && (
              <option value="STOP">
                {market ? "Stop-loss" : "Stop-limit"}
              </option>
            )}
            {!market && !replacing && <option value="ICEBERG">Iceberg</option>}
          </select>
        </div>
        {(timeInForce === "STOP" || timeInForce === "ICEBERG") && (
          <div className={styles.quantity}>
            <label>
              {timeInForce === "STOP"
                ? side === "BUY"
                  ? "Trigger at or above"
                  : "Trigger at or below"
                : "Visible quantity"}
              <span>
                <input
                  name="parameter"
                  required
                  inputMode={timeInForce === "STOP" ? "decimal" : "numeric"}
                  placeholder="0"
                  value={parameter}
                  onChange={(event) => onParameter(numeric(event.target.value))}
                />
                {timeInForce === "STOP" ? currency : asset}
              </span>
            </label>
            <small className={styles.policyHint}>
              {timeInForce === "ICEBERG"
                ? "Each new slice joins the back of its price level."
                : market
                  ? side === "BUY"
                    ? "Cash is checked at the trigger. Fills in full or cancels."
                    : "Units are reserved. Fills in full or cancels at the trigger."
                  : "Reserved now. The limit order enters the book when triggered."}
            </small>
          </div>
        )}
        {replacing && (
          <div className={styles.available}>
            Replacing open quantity{" "}
            <button type="button" onClick={stopReplace}>
              Discard
            </button>
          </div>
        )}
        {signedIn ? (
          <button
            className={`btn mt-6 ${styles.submit}`}
            type="submit"
            disabled={pending}
          >
            {pending
              ? "Submitting…"
              : replacing
                ? "Replace order"
                : (side === "BUY" ? "Buy " : "Sell ") + asset}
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
