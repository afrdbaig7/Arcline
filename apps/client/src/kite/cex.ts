import type {
  Balance,
  ClientOrderBook,
  Fill,
  AccountFill,
  Order,
  Profile,
} from "@repo/common/common";
import type { CexView } from "./catalog";

export class DemoError extends Error {
  constructor(
    message: string,
    readonly status = 503,
  ) {
    super(message);
  }
}

export function cexQuote(
  book: ClientOrderBook,
  asset: "AXIS" | "TATA" = "AXIS",
) {
  const level = ({ price, qty }: ClientOrderBook["asks"][number]) => ({
    price,
    quantity: qty,
  });
  const buy = book.bids.map(level).sort((a, b) => b.price - a.price);
  const sell = book.asks.map(level).sort((a, b) => a.price - b.price);
  const total = (levels: typeof buy) =>
    levels.reduce((n, item) => n + item.quantity, 0);
  // Omit order counts and previous close. CEX publishes aggregate quantities.
  return {
    ["CEX:" + asset]: {
      last_price: book.lastTradedPrice,
      buy_quantity: total(buy),
      sell_quantity: total(sell),
      depth: { buy: buy.slice(0, 5), sell: sell.slice(0, 5) },
    },
  };
}

const ist = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function cexOrder(order: Order) {
  return {
    order_id: order.id,
    order_timestamp: ist.format(new Date(order.createdAt)),
    exchange: "CEX",
    tradingsymbol: order.market,
    product: "SPOT",
    order_type: order.triggerPrice
      ? order.type === "LIMIT"
        ? "SL"
        : "SL-M"
      : order.type,
    trigger_price: order.triggerPrice,
    disclosed_quantity: order.displayQty,
    transaction_type: order.side,
    quantity: order.qty,
    filled_quantity: order.filledQty,
    average_price:
      order.filledQty > 0 ? (order.averagePrice ?? order.price) : undefined,
    price: order.price,
    status: order.status === "FILLED" ? "COMPLETE" : order.status,
  };
}

export function cexTrade(fill: Fill | AccountFill, userId: string) {
  // Older servers returned raw executions. Prefer the account-scoped API.
  let side = fill.side;
  let orderId: string;
  if ("orderId" in fill) orderId = fill.orderId;
  else {
    const taker = fill.takerId === userId;
    if (!taker && fill.makerId !== userId) throw new Error("Unexpected fill");
    orderId = taker ? fill.takerOrderId : fill.makerOrderId;
    if (!taker) side = side === "BUY" ? "SELL" : "BUY";
  }
  return {
    trade_id: fill.id,
    order_id: orderId,
    fill_timestamp: ist.format(new Date(fill.createdAt)),
    exchange: "CEX",
    tradingsymbol: fill.asset,
    product: "SPOT",
    transaction_type: side,
    average_price: fill.price,
    quantity: fill.filledQty,
  };
}

async function read<T>(path: string, authorization?: string): Promise<T> {
  const base = process.env.CEX_HTTP_URL || "http://127.0.0.1:4000";
  const response = await fetch(new URL(path, base), {
    headers: authorization ? { authorization } : {},
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(4000),
  });
  if (response.status === 401 || response.status === 403) {
    throw new DemoError("Sign in to CEX to see your demo account.", 401);
  }
  if (!response.ok) throw new Error("CEX request failed");
  return response.json();
}

// Translate only the fields needed by the corresponding native Kite view.
export async function cexResponse(
  view: CexView,
  authorization?: string,
): Promise<[string, unknown]> {
  try {
    if (view === "cex" || view === "cex-tata") {
      const asset = view === "cex" ? "AXIS" : "TATA";
      const { orderbookToSend } = await read<{
        orderbookToSend: ClientOrderBook;
      }>("/depth/INR-" + asset);
      return ["/quote", cexQuote(orderbookToSend, asset)];
    }
    if (!authorization?.startsWith("Bearer ")) {
      throw new DemoError("Sign in to CEX to see your demo account.", 401);
    }
    if (view === "cex-orders") {
      const { data } = await read<{ data: Order[] }>("/orders", authorization);
      return ["/orders", data.map(cexOrder)];
    }
    if (view === "cex-fills") {
      const [{ profile }, { data }] = await Promise.all([
        read<{ profile: Profile }>("/profile", authorization),
        read<{ data: (AccountFill | Fill)[] }>("/fills", authorization),
      ]);
      return ["/trades", data.map((fill) => cexTrade(fill, profile.id))];
    }
    const {
      data: { INR },
    } = await read<{ data: Balance[string] }>("/balance", authorization);
    return [
      "/user/margins/equity",
      {
        enabled: true,
        net: (Math.round(INR.total * 100) - Math.round(INR.locked * 100)) / 100,
        available: { cash: INR.total },
        utilised: { debits: INR.locked },
      },
    ];
  } catch (error) {
    if (error instanceof DemoError) throw error;
    throw new DemoError(
      "CEX is unavailable. Start the exchange services and refresh.",
    );
  }
}
