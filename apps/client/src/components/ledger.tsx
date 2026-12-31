"use client";

import { useEffect, useState } from "react";
import type { LedgerPage } from "@repo/common/common";
import { HTTP_URL, decimal } from "@/utils";
import styles from "@/screens/desk.module.css";

const labels: Record<string, string> = {
  OPENING: "Opening balance",
  TRADE: "Trade",
  DEPOSIT: "Deposit",
  RESERVE: "Order hold",
  RELEASE: "Hold released",
};
function delta(amount: number, asset: string) {
  if (!amount) return <span>—</span>;
  const magnitude =
    asset === "INR"
      ? "₹" + decimal(Math.abs(amount) / 100)
      : Math.abs(amount).toLocaleString("en-IN");
  return (
    <span className={amount > 0 ? "up" : "down"}>
      {amount > 0 ? "+" : "−"}
      {magnitude}
    </span>
  );
}

export default function Ledger({ revision }: { revision: string }) {
  const [before, setBefore] = useState("");
  return <Page key={before || revision} before={before} navigate={setBefore} />;
}

function Page({
  before,
  navigate,
}: {
  before: string;
  navigate: (value: string) => void;
}) {
  const [page, setPage] = useState<LedgerPage | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    void fetch(HTTP_URL + "/ledger" + (before ? "?before=" + before : ""), {
      headers: { Authorization: "Bearer " + localStorage.getItem("token") },
      signal: ctrl.signal,
      cache: "no-store",
    })
      .then((response) => {
        if (!response.ok) throw new Error("Ledger unavailable");
        return response.json() as Promise<LedgerPage>;
      })
      .then(setPage)
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => ctrl.abort();
  }, [before]);
  if (failed)
    return (
      <p role="alert">Ledger unavailable. Refresh your account to retry.</p>
    );
  if (!page) return <p role="status">Loading ledger…</p>;
  if (!page.entries.length) return <p>No ledger entries yet</p>;
  return (
    <div className={styles.ledger}>
      <table aria-label="Account ledger">
        <thead>
          <tr>
            <th>Movement</th>
            <th>Asset</th>
            <th>Available change</th>
            <th>Reserved change</th>
            <th>Reference</th>
            <th>Time</th>
          </tr>
        </thead>
        <tbody>
          {page.entries.map((entry) => (
            <tr key={entry.id}>
              <td>{labels[entry.reason] ?? entry.reason}</td>
              <td>{entry.asset}</td>
              <td>
                <small>Available</small>
                {delta(entry.available, entry.asset)}
              </td>
              <td>
                <small>Reserved</small>
                {delta(entry.reserved, entry.asset)}
              </td>
              <td title={entry.reference ?? entry.id}>
                {entry.reference?.slice(0, 8) ?? "#" + entry.id}
              </td>
              <td>
                {new Date(entry.time).toLocaleString("en-IN", {
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {(before || page.next) && (
        <nav className={styles.ledgerNav} aria-label="Ledger pages">
          {before && <button onClick={() => navigate("")}>Latest</button>}
          {page.next && (
            <button onClick={() => navigate(page.next!)}>
              Older movements →
            </button>
          )}
        </nav>
      )}
    </div>
  );
}
