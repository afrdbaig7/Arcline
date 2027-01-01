"use client";
import {
  Activity,
  Search,
  ArrowUpRight,
  X,
  ChartCandlestick,
  Terminal,
  Layers,
  Wallet,
  Home,
  BookOpen,
  FlaskConical,
  ListOrdered,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useEffect, useRef } from "react";
import { tradePath } from "@/utils";

const pages = [
  {
    name: "System health",
    detail: "Live exchange status",
    href: "/status",
    icon: Activity,
  },
  {
    name: "Trading desk",
    detail: "AXIS / INR · Buy & sell",
    href: tradePath,
    icon: ChartCandlestick,
  },
  {
    name: "Instant practice",
    detail: "Try an order",
    href: "/#practice",
    icon: FlaskConical,
  },
  {
    name: "Arc Console",
    detail: "Charts and commands",
    href: "/console",
    icon: Terminal,
  },
  {
    name: "Market simulation",
    detail: "Liquidity, volatility and crash scenarios",
    href: "/console?view=simulation",
    icon: FlaskConical,
  },
  {
    name: "Market depth",
    detail: "Bids & asks",
    href: "/console?view=depth",
    icon: Layers,
  },
  {
    name: "Portfolio analytics",
    detail: "Profit, drawdown, exposure and executions",
    href: "/console?view=portfolio",
    icon: Wallet,
  },
  {
    name: "My orders",
    detail: "Order history",
    href: "/console?view=orders",
    icon: ListOrdered,
  },
  {
    name: "My funds",
    detail: "Account balance",
    href: "/console?view=funds",
    icon: Wallet,
  },
  { name: "How it works", detail: "Guide", href: "/#guide", icon: BookOpen },
  { name: "Overview", detail: "Home", href: "/", icon: Home },
];
export default function Jump() {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const filtered = pages.filter((p) =>
    (p.name + " " + p.detail)
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const open = () => {
    setQuery("");
    setIndex(0);
    dialog.current?.showModal();
    field.current?.focus();
  };
  useEffect(() => {
    function keyboard(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (dialog.current?.open) dialog.current.close();
        else if (!document.querySelector("dialog[open]")) open();
      }
    }
    document.addEventListener("keydown", keyboard);
    return () => document.removeEventListener("keydown", keyboard);
  }, []);
  const go = (href: string) => {
    dialog.current?.close();
    router.push(href);
  };
  return (
    <>
      <button
        aria-label="Search pages"
        title="Search pages (Ctrl or ⌘ K)"
        className="jump-open"
        onClick={open}
      >
        <Search size={16} />
        <kbd>Ctrl K</kbd>
      </button>
      <dialog
        className="jump"
        aria-label="Quick navigation"
        ref={dialog}
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
        onKeyDown={(e) => {
          if (!filtered.length) return;
          if (e.key === "Enter" && e.target === field.current) {
            e.preventDefault();
            go(filtered[index].href);
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const next =
              (index + (e.key === "ArrowDown" ? 1 : -1) + filtered.length) %
              filtered.length;
            setIndex(next);
            dialog.current
              ?.querySelectorAll("li")
              [next]?.scrollIntoView({ block: "nearest" });
          }
        }}
      >
        <div>
          <Search size={20} />
          <input
            type="search"
            ref={field}
            placeholder="Jump to a page…"
            aria-label="Search pages"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
          />
          <button
            className="icon-btn"
            aria-label="Close search"
            onClick={() => dialog.current?.close()}
          >
            <X size={18} />
          </button>
        </div>
        <ul>
          {filtered.length ? (
            filtered.map(({ name, detail, href, icon: Icon }, i) => (
              <li key={href}>
                <button
                  onPointerMove={() => setIndex(i)}
                  data-active={i === index}
                  onClick={() => go(href)}
                >
                  <Icon size={17} />
                  {name}
                  <small>{detail}</small>
                  <ArrowUpRight size={15} />
                </button>
              </li>
            ))
          ) : (
            <li>No matching pages</li>
          )}
        </ul>
      </dialog>
    </>
  );
}
