"use client";

import OrderTimeline from "./order-timeline";
import Ledger from "./ledger";
import { useState } from "react";
import { History, RefreshCw } from "lucide-react";
import type { AccountFill, Order } from "@repo/common/common";
import { decimal } from "@/utils";
import styles from "@/screens/desk.module.css";

type ActivityProps = {
  editOrder: (o: Order) => void;
  cancelOrder: (o: Order) => void;
  asset: string;
  balance: {
    amount: number;
    qty: number;
    orders: Order[];
    fills: AccountFill[];
  };

  refreshing: boolean;
  refresh: () => void;
};

const tabs = ["Balances", "Orders", "Fills", "Ledger"] as const;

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
  asset,
  editOrder,
  cancelOrder,

  refreshing,
  refresh,
}: ActivityProps) {
  const [tab, setTab] = useState<(typeof tabs)[number]>("Balances");
  const [inspect, setInspect] = useState("");
  const [revision, bump] = useState(0);
  const orders = balance.orders.filter((o) => o.market === asset).reverse();
  const selected = orders.find((o) => o.id === inspect);
  const fills = balance.fills.filter((f) => f.asset === asset).reverse();

  return (
    <section className={styles.activity}>
      {selected && (
        <OrderTimeline
          key={[
            selected.id,
            selected.status,
            selected.filledQty,
            selected.updatedAt,
          ].join("-")}
          order={selected}
          dismiss={() => setInspect("")}
        />
      )}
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
          onClick={() => {
            bump((n) => n + 1);
            refresh();
          }}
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
            Available {asset}
            <b>{balance.qty.toLocaleString("en-IN")}</b>
          </div>
        </div>
      ) : (
        <div className={styles.scroll}>
          {tab === "Ledger" && (
            <Ledger
              key={revision}
              revision={[
                balance.amount,
                balance.qty,
                balance.orders.length,
                balance.fills.length,
              ].join(":")}
            />
          )}
          {tab === "Orders" &&
            (orders.length ? (
              <table>
                <thead>
                  <tr>
                    <th>Side</th>
                    <th>Status / Timeline</th>
                    <th>Type</th>
                    <th>Limit</th>
                    <th>Avg. fill</th>
                    <th>Filled / Qty</th>
                    <th>Updated</th>
                    <th>Manage</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((order) => (
                    <tr key={order.id}>
                      <td className={order.side === "BUY" ? "up" : "down"}>
                        {order.side}
                      </td>
                      <td>
                        <button
                          className="text-link"
                          title="Order timeline"
                          aria-label={"Timeline for " + order.id}
                          onClick={() => setInspect(order.id)}
                        >
                          {order.status.replaceAll("_", " ")}{" "}
                          <History size={13} />
                        </button>
                      </td>
                      <td>
                        {order.triggerPrice
                          ? "STOP " +
                            order.type +
                            " ₹" +
                            decimal(order.triggerPrice) +
                            (order.triggeredAt ? " · triggered" : "")
                          : order.displayQty
                            ? "ICEBERG × " + order.displayQty
                            : order.type}
                      </td>
                      <td>
                        {order.type === "MARKET" ? "—" : decimal(order.price)}
                      </td>
                      <td>
                        {order.averagePrice != null
                          ? decimal(order.averagePrice)
                          : "—"}
                      </td>
                      <td>
                        {order.filledQty} / {order.qty}
                      </td>
                      <td>{when(order.updatedAt)}</td>
                      <td>
                        {(order.status === "OPEN" ||
                          order.status === "PARTIAL_FILLED") && (
                          <>
                            {!order.triggerPrice && !order.displayQty && (
                              <button
                                className="mr-4"
                                onClick={() => editOrder(order)}
                              >
                                Replace
                              </button>
                            )}
                            <button onClick={() => cancelOrder(order)}>
                              Cancel
                            </button>
                          </>
                        )}
                      </td>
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
                    <th>Fill / Order qty</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {fills.map((fill) => {
                    const role = fill.role === "MAKER" ? "Maker" : "Taker";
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
