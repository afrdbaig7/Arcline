"use client";
import { useEffect, useRef, useState } from "react";
import { X, History, ChevronDown } from "lucide-react";
import type { Order, TimelinePage } from "@repo/common/common";
import { decimal, HTTP_URL } from "@/utils";
import s from "./order-timeline.module.css";

export default function OrderTimeline({
  order,
  dismiss,
}: {
  order: Order;
  dismiss: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [before, setBefore] = useState("");
  const [events, setEvents] = useState<TimelinePage["events"]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(
      HTTP_URL +
        "/order/" +
        encodeURIComponent(order.id) +
        "/timeline" +
        (before ? "?before=" + before : ""),
      {
        headers: { Authorization: "Bearer " + localStorage.getItem("token") },
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]),
      },
    )
      .then(async (response) => {
        if (!response.ok) throw Error();
        const page = (await response.json()) as TimelinePage;
        if (controller.signal.aborted) return;
        setEvents((previous) =>
          before ? [...previous, ...page.events] : page.events,
        );
        setNext(page.next);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [order.id, before, attempt]);
  return (
    <dialog
      className={s.dialog}
      ref={ref}
      aria-labelledby="timeline-heading"
      onCancel={dismiss}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div className={s.body}>
        <button
          aria-label="Close timeline"
          className={s.close}
          onClick={dismiss}
        >
          <X size={18} />
        </button>
        <div className={s.kicker}>
          <History size={15} /> Order timeline
        </div>
        <h2 id="timeline-heading">
          {order.side === "BUY" ? "Buy" : "Sell"} {order.market} ·{" "}
          {order.type.toLowerCase()}
        </h2>
        <code>{order.id}</code>
        <ol>
          {events.map((row) => (
            <li key={row.sequence}>
              <div>
                <strong>{row.triggered ? "Stop triggered" : row.action}</strong>
                <span>#{row.sequence}</span>
              </div>
              <time dateTime={row.time}>
                {new Date(row.time).toLocaleString("en-IN", {
                  dateStyle: "medium",
                  timeStyle: "medium",
                })}
              </time>
              <div className={s.outcome}>
                {row.status.replaceAll("_", " ")} · {row.filled} / {row.qty}{" "}
                units filled
              </div>
              {row.executions > 0 && (
                <p>
                  {row.executions} {row.executions === 1 ? "fill" : "fills"} ·{" "}
                  {row.units} units · ₹{decimal(row.value)} settled
                </p>
              )}
            </li>
          ))}
        </ol>
        {loading ? (
          <p role="status">Loading journal…</p>
        ) : error ? (
          <button
            className={s.next}
            onClick={() => {
              setLoading(true);
              setError(false);
              retry((n) => n + 1);
            }}
          >
            History unavailable · Retry
          </button>
        ) : next ? (
          <button
            className={s.next}
            onClick={() => {
              setLoading(true);
              setBefore(next);
            }}
          >
            Older events <ChevronDown size={16} />
          </button>
        ) : (
          <small>
            {events.length
              ? "Newest first · Committed journal events"
              : "No events available"}
          </small>
        )}
      </div>
    </dialog>
  );
}
