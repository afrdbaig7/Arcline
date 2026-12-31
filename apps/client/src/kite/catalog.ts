// Only these read-only argument lists are available to the web client.
const samples = {
  quote: { title: "Quote", args: ["market", "quote", "NSE:INFY"] },
  holdings: { title: "Holdings", args: ["portfolio", "holdings"] },
  positions: { title: "Positions", args: ["portfolio", "positions"] },
  orders: { title: "Orders", args: ["orders", "list"] },
  margins: { title: "Funds", args: ["user", "margins"] },
} as const;

const cex = {
  cex: { title: "CEX depth", args: ["market", "quote", "CEX:AXIS"] },
  "cex-tata": { title: "TATA depth", args: ["market", "quote", "CEX:TATA"] },
  "cex-orders": { title: "My orders", args: ["orders", "list"] },
  "cex-fills": { title: "My fills", args: ["orders", "trades"] },
  "cex-funds": {
    title: "My funds",
    args: ["user", "margins", "--segment", "equity"],
  },
} as const;

export const views = { ...samples, ...cex };
export type CexView = keyof typeof cex;
export type View = keyof typeof views;
export const sampleViews = Object.keys(samples) as (keyof typeof samples)[];
export const cexViews = Object.keys(cex) as CexView[];

export function isCex(view: View): view is CexView {
  return Object.hasOwn(cex, view);
}

export function needsAccount(view: View) {
  return isCex(view) && view !== "cex" && view !== "cex-tata";
}

export function isView(value: string | null): value is View {
  return value !== null && Object.hasOwn(views, value);
}
