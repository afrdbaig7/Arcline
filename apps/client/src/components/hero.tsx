"use client";
import {
  ArrowUpRight,
  ArrowDown,
  Pause,
  Play,
  TrendingUp,
  TrendingDown,
} from "lucide-react";
import { useState, useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import { decimal, tradePath } from "@/utils";
import Energy from "./energy";
import { Spark, type Snapshot } from "./market";
import styles from "./hero.module.css";

export default function Hero({ snapshot }: { snapshot: Snapshot }) {
  const [bear, setBear] = useState(false);
  const [paused, setPaused] = useState(false);
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduce(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  const closes = snapshot?.candles.map((c) => c.close) ?? [];
  const change =
    closes.length > 1 && closes[0]
      ? (closes[closes.length - 1] / closes[0] - 1) * 100
      : null;
  const select = (value: boolean) => {
    setBear(value);
    setPaused(true);
  };
  return (
    <section
      aria-label="Arcline paper exchange"
      className={styles.hero}
      data-bear={bear}
      data-paused={paused}
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse" || paused || reduce) return;
        const box = e.currentTarget.getBoundingClientRect();
        e.currentTarget.style.setProperty(
          "--x",
          ((e.clientX - box.left) / box.width - 0.5) * 38 + "px",
        );
        e.currentTarget.style.setProperty(
          "--y",
          ((e.clientY - box.top) / box.height - 0.5) * 26 + "px",
        );
      }}
    >
      <div aria-hidden="true" className={styles.scene}>
        <div className={styles.grid} />
        <div className={styles.art}>
          <div className={styles.aura} />
          <Image
            src="/arcline-bull.png"
            alt=""
            width={1536}
            height={1024}
            sizes="(max-width: 720px) 110vw, 65vw"
            preload
          />
          <Image
            src="/arcline-bear.png"
            alt=""
            width={1536}
            height={1024}
            sizes="(max-width: 720px) 110vw, 65vw"
            loading="eager"
            className={styles.bear}
          />
          <div className={styles.flare} key={String(bear)} />
          <Energy warm={bear} paused={paused} />
        </div>
      </div>
      <div className={`wrap ${styles.inner}`}>
        <div className={styles.tag}>
          <i className="dot" />
          Paper trading playground
        </div>
        <h1>
          <span>Trade with</span>
          <span key={String(bear)}>
            <em>
              {bear ? "1,000 AXIS" : "₹1,00,000"}
              <b>.</b>
            </em>
          </span>
        </h1>
        <p>
          Start with ₹1 lakh and 1,000 AXIS in virtual funds. Practice buying
          and selling on a live demo exchange.
        </p>
        <div className={styles.actions}>
          <Link href={tradePath} className="btn primary">
            Start trading <ArrowUpRight size={19} />
          </Link>
          <Link href="#practice" className="btn secondary">
            Try an order <ArrowDown size={17} />
          </Link>
        </div>
        <div className={styles.controls}>
          <div className={styles.switch}>
            <button onClick={() => select(false)} aria-pressed={!bear}>
              <TrendingUp size={16} />
              Bull
            </button>
            <button onClick={() => select(true)} aria-pressed={bear}>
              <TrendingDown size={16} />
              Bear
            </button>
          </div>
          {!reduce && (
            <>
              <button
                aria-label={
                  paused ? "Play hero animation" : "Pause hero animation"
                }
                className={styles.toggle}
                onClick={() => setPaused(!paused)}
              >
                {paused ? (
                  <Play size={14} fill="currentColor" />
                ) : (
                  <Pause size={14} fill="currentColor" />
                )}
              </button>
              <i
                key={String(bear)}
                onAnimationEnd={(e) => {
                  if (e.target === e.currentTarget && !paused && !reduce)
                    setBear(!bear);
                }}
              />
            </>
          )}
        </div>
        <Link href={tradePath} className={styles.quote}>
          <div className={styles.ticker}>
            <i className="dot" />
            AXIS / INR <ArrowUpRight size={15} />
          </div>
          <div className={styles.values}>
            <div>
              <strong key={snapshot?.book.lastTradedPrice}>
                {snapshot?.book.lastTradedPrice
                  ? "₹" + decimal(snapshot.book.lastTradedPrice)
                  : "—"}
              </strong>
              <small className={(change ?? 0) >= 0 ? "up" : "down"}>
                {change !== null
                  ? (change >= 0 ? "+" : "") + change.toFixed(2) + "%"
                  : "Paper market"}
              </small>
            </div>
            <Spark values={closes} />
          </div>
          {closes.length > 1 && (
            <div className={styles.legend}>
              Last {closes.length} hourly candles
            </div>
          )}
        </Link>
      </div>
    </section>
  );
}
