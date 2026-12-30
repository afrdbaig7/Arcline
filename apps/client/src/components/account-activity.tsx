"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import type { Fill, Order, Profile } from "@repo/common/common";
import { decimal } from "@/utils";
import styles from "@/screens/desk.module.css";

type ActivityProps = {
  balance: { amount: number; qty: number; orders: Order[]; fills: Fill[] };
  profile: Profile | null;

  refreshing: boolean;
  refresh: () => void;
};

const tabs = ["Balances", "Orders", "Fills"] as const;

function when(time: Date) {
  return new Date(time).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function Activity({
  balance,
  profile,

  refreshing,
  refresh,
}: ActivityProps) {
  const [tab, setTab] = useState<(typeof tabs)[number]>("Balances");
  const { orders, fills } = balance;

  return (
    <section className={styles.activity}>
      <header className={styles.bar}>
        {tabs.map((name) => (
          <button
            key={name}
            aria-pressed={tab === name}
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
        <button
          className="icon-btn ml-auto"
          title="Refresh account"
          aria-label="Refresh account"
          disabled={refreshing}
          onClick={refresh}
        >
          <RefreshCw className={refreshing ? "animate-spin" : ""} size={16} />
        </button>
      </header>
      {tab === "Balances" ? (
        <div className={styles.balances}>
          <div>
            Available funds<b>₹{decimal(balance.amount)}</b>
          </div>
          <div>
            Available AXIS<b>{balance.qty.toLocaleString("en-IN")}</b>
          </div>
        </div>
      ) : (
        <div className={styles.scroll}>
          {tab === "Orders" &&
            (orders.length ? (
              <table>
                <thead>
                  <tr>
                    <th>Side</th>
                    <th>Status</th>
                    <th>Type</th>
                    <th>Price</th>
                    <th>Filled / Qty</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((order) => (
                    <tr key={order.id}>
                      <td className={order.side === "BUY" ? "up" : "down"}>
                        {order.side}
                      </td>
                      <td>{order.status.replaceAll("_", " ")}</td>
                      <td>{order.type}</td>
                      <td>{order.price}</td>
                      <td>
                        {order.filledQty} / {order.qty}
                      </td>
                      <td>{when(order.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p>No orders yet</p>
            ))}
          {tab === "Fills" &&
            (fills.length ? (
              <table>
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Side</th>
                    <th>Asset</th>
                    <th>Price</th>
                    <th>Filled / Qty</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {fills.map((fill) => {
                    const role =
                      profile?.id === fill.makerId
                        ? "Maker"
                        : profile?.id === fill.takerId
                          ? "Taker"
                          : "Unknown";
                    const side = fill.side;
                    return (
                      <tr key={fill.id}>
                        <td>{role}</td>
                        <td className={side === "BUY" ? "up" : "down"}>
                          {side}
                        </td>
                        <td>{fill.asset}</td>
                        <td>{fill.price}</td>
                        <td>
                          {fill.filledQty} / {fill.askedQty}
                        </td>
                        <td>{when(fill.createdAt)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <p>No fills yet</p>
            ))}
        </div>
      )}
    </section>
  );
}
