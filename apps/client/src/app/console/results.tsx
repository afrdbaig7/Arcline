import { csv, type Output, type Row } from "@repo/terminal";
import { useState } from "react";
import { Download, X } from "lucide-react";
import { price } from "./chart";
import c from "./terminal.module.css";

export function download(rows: Row[], format: string, report?: unknown) {
  const file = new Blob(
    [format === "csv" ? csv(rows) : JSON.stringify(report ?? rows, null, 2)],
    { type: format === "csv" ? "text/csv" : "application/json" },
  );
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = "arcline-" + Date.now() + "." + format;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export function Results({
  output,
  onCommand,
  prepare,
}: {
  output: Output;
  onCommand: (line: string) => void;
  prepare: (line: string) => void;
}) {
  const [json, setJson] = useState(false);
  const { title, rows } = output,
    fields = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
  const orders = title === "orders",
    help = title === "Commands";
  return (
    <>
      <div className={c.resultHead}>
        <strong>{title}</strong>
        {!!rows.length && (
          <div className={c.tabs}>
            <button aria-pressed={json} onClick={() => setJson(!json)}>
              {json ? "Table" : "JSON"}
            </button>
            <button onClick={() => download(rows, json ? "json" : "csv")}>
              <Download size={13} />
              {json ? "JSON" : "CSV"}
            </button>
          </div>
        )}
      </div>
      {!rows.length ? (
        <div className={c.empty}>No {title} yet</div>
      ) : (
        <div className={c.scroll}>
          {json ? (
            <pre>{JSON.stringify(rows, null, 2)}</pre>
          ) : (
            <table>
              <thead>
                <tr>
                  {orders && <th>Actions</th>}
                  {fields.map((k) => (
                    <th key={k}>{k.replace(/([A-Z])/g, " $1")}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i}>
                    {orders && (
                      <td>
                        <button onClick={() => onCommand("timeline " + row.id)}>
                          Timeline
                        </button>
                        {["OPEN", "PARTIAL_FILLED"].includes(
                          String(row.status),
                        ) && (
                          <>
                            {!row.triggerPrice && !row.displayQty && (
                              <button
                                onClick={() =>
                                  prepare(
                                    `replace ${row.id} ${String(row.side).toLowerCase()} ${row.market} ${Number(row.qty) - Number(row.filledQty)} ${row.price}`,
                                  )
                                }
                              >
                                Edit
                              </button>
                            )}
                            <button
                              onClick={() => onCommand("cancel " + row.id)}
                            >
                              Cancel
                            </button>
                          </>
                        )}
                      </td>
                    )}
                    {fields.map((k) => {
                      const value = row[k],
                        text =
                          value instanceof Date
                            ? value.toISOString()
                            : String(value ?? "—");
                      return (
                        <td
                          key={k}
                          className={
                            value === "BUY"
                              ? c.green
                              : value === "SELL"
                                ? c.red
                                : ""
                          }
                        >
                          {help && k === "command" ? (
                            <button onClick={() => prepare(text)}>
                              {text}
                            </button>
                          ) : (
                            text
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </>
  );
}

export type Draft = { line: string; output: Output; key: string };
export function Review({
  draft,
  busy,
  close,
  confirm,
}: {
  draft: Draft;
  busy: boolean;
  close: () => void;
  confirm: () => void;
}) {
  const p = draft.output.preview;
  return (
    <section className={c.review} aria-label="Review order">
      <div>
        <strong>{draft.output.title}</strong>
        <code>{draft.line}</code>
        {p ? (
          <p>
            {p.conditional
              ? "Waiting for trigger"
              : `Fill ${p.filledQty} · Rest ${p.restingQty} · Cancel ${p.cancelledQty}`}
            {" · "}Value ₹{price(p.total)} · Hold {p.reserve} {p.reserveAsset}
            {p.released > 0 && ` · Release ${p.released} ${p.reserveAsset}`}
            {!!p.levels.length && (
              <span>
                {" "}
                {p.levels
                  .map((l) => l.qty + " × ₹" + price(l.price))
                  .join(" / ")}
              </span>
            )}
            <small>
              Estimated from current liquidity. Execution prices can change.
            </small>
          </p>
        ) : (
          <p>
            Cancel the remaining {String(draft.output.rows[0].remaining)} units
            and release the hold.
          </p>
        )}
      </div>
      <button className={c.primary} disabled={busy} onClick={confirm}>
        Confirm {p ? "order" : "cancel"}
      </button>
      <button aria-label="Discard preview" disabled={busy} onClick={close}>
        <X size={18} />
      </button>
    </section>
  );
}
