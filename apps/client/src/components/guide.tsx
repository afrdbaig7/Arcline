import Link from "next/link";
import { ArrowUpRight, Plus } from "lucide-react";
import { tradePath } from "@/utils";
import styles from "./guide.module.css";

const answers = [
  [
    "How do I place my first trade?",
    "Open the trading desk with a free account. You start with ₹1,00,000 and 1,000 AXIS in virtual assets. Choose Buy or Sell, enter a price and quantity, then submit a limit order. Look under Orders to check its status.",
  ],
  [
    "What makes the price move?",
    "Arcline matches orders between participants in this demo. A trade happens when a buy order meets a sell order at a compatible price. Each fill updates the chart. The local demo starts with sample bids and asks. To try a limit order, buy one AXIS at the lowest ask or sell one at the highest bid.",
  ],
  [
    "Where do chart prices come from?",
    "Candles come from trades on the local exchange. Choose a minute, hour, day or week to change the interval. The chart stays empty until the first trade.",
  ],
  [
    "Can I use the terminal without a broker account?",
    "Yes. The browser terminal runs read-only commands on sample data or your Arcline account. For live brokerage access, launch the native broker CLI and sign in separately with Zerodha. Orders in the native CLI can be real.",
  ],
];

export default function Guide() {
  return (
    <section id="guide" className={`wrap ${styles.guide}`}>
      <div>
        <span className="eyebrow">How it works</span>
        <h2>
          Get to know
          <br />
          your trading desk.
        </h2>
        <Link className="text-link" href={tradePath}>
          Explore the desk <ArrowUpRight size={17} />
        </Link>
      </div>
      <div>
        {answers.map(([question, answer], index) => (
          <details key={question} name="guide" open={index === 0}>
            <summary>
              {question} <Plus size={19} />
            </summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
