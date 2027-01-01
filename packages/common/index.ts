export type { Health, TimelinePage } from "./health";
import z, { type ZodError } from "zod";
import { sign, verify, type JwtPayload } from "jsonwebtoken";
import { type UTCTimestamp } from "lightweight-charts";

export const zodErrorMessage = ({ error }: { error: ZodError }) => {
  return error.issues
    .map((er) => `${er.path.join(".")}: ${er.message}`)
    .join(", ");
};

export const getKlinesSchema = z.object({
  market: z.enum(["AXIS", "TATA"]),
  interval: z.enum(["1m", "1h", "1d", "1w"]),
});

export const signupSchema = z.object({
  email: z.email(),
  password: z.string().min(3, "password should be atleast 4 words"),
});

export const requestKeySchema = z.string().trim().min(1).max(128).optional();
export const addBalanceSchema = z.object({
  amount: z.number().min(20000),
});

export const signinSchema = z.object({
  email: z.email(),
  password: z.string().min(3, "password should be atleast 4 words"),
});

export const deleteSingleOrderSchema = z.object({
  orderId: z.uuid(),
});

export const getSymbolDepthSchema = z.object({
  symbol: z.enum(["INR-AXIS", "INR-TATA"]),
});

export const getSingleOrderSchema = z.object({
  orderId: z.uuid(),
  userId: z.uuid(),
});

export const getOrdersSchema = z.object({
  open: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  userId: z.uuid(),
});

const units = z.number().int().min(0).max(2_147_483_647);
export const createOrderClientSchema = z.object({
  symbol: z.enum(["INR/AXIS", "INR/TATA"]),
  price: z.number().min(0).max(90_000_000_000),
  qty: units,
  side: z.enum(["BUY", "SELL"]),
  type: z.enum(["LIMIT", "MARKET"]),
  market: z.literal("SPOT"),
  triggerPrice: z.number().positive().max(90_000_000_000).optional(),
  displayQty: units.positive().optional(),
  timeInForce: z.enum(["GTC", "FOK", "IOC", "POST_ONLY"]).optional(),
});
export const createOrderSchema = createOrderClientSchema.extend({
  userId: z.uuid(),
  orderId: z.uuid(),
  way: z.literal("MANUAL"),
  clientOrderId: requestKeySchema,
  replaceOrderId: z.uuid().optional(),
});

export type CreateOrder = z.infer<typeof createOrderSchema>;

export const generateToken = (userId: string, secret: string) => {
  return sign({ userId }, secret);
};

export const verifyToken = (token: string, secret: string) => {
  try {
    return verify(token, secret) as JwtPayload;
  } catch (e) {
    return null;
  }
};

export type RedisDbQueueData =
  | {
      type: "create_order_fills_position";
      data: {
        order: Order;
        makerOrders?: Order[];
        replaced?: Order;
        fills: Fill[];
        positions: Position[];
      };
    }
  | {
      type: "cancel_order";
      data: { orderId: string; userId: string };
    }
  | {
      type: "order_book";
      data: { orderBook: UserBasedOrderBook };
    };

export type RedisWsQueueData =
  // | {
  //     type: "order_book";
  //     data: OrderBook
  //   }
  {
    type: "order_book";
    data: UserBasedOrderBook;
  };

export type Preview = {
  filledQty: number;
  restingQty: number;
  cancelledQty: number;
  total: number;
  averagePrice: number | null;
  reserve: number;
  reserveAsset: BalanceKey;
  released: number;
  levels: { price: number; qty: number }[];
  conditional: boolean;
};
export type RedisQueueData =
  | {
      type: "preview_order";
      data: CreateOrder;
      clientId: string;
      responseStream: string;
      responseGroup: string;
    }
  | {
      type: "create_order";
      data: CreateOrder;
      clientId: string;
      responseStream: string;
      responseGroup: string;
    }
  | {
      type: "cancel_order";
      data: { orderId: string; userId: string; clientOrderId?: string };
      clientId: string;
      responseStream: string;
      responseGroup: string;
    }
  | {
      type: "get_order";
      data: { orderId: string; userId: string };
      clientId: string;
      responseStream: string;
      responseGroup: string;
    }
  | {
      type: "get_depth";
      data: { symbol: string };
      clientId: string;
      responseStream: string;
      responseGroup: string;
    }
  | {
      type: "get_orders";
      data: { userId: string; open?: boolean };
      clientId: string;
      responseStream: string;
      responseGroup: string;
    }
  | {
      type: "get_fills";
      data: { userId: string };
      clientId: string;
      responseStream: string;
      responseGroup: string;
    }
  | {
      type: "get_trades";
      data: { market: OrderBookKey; limit?: number };
      clientId: string;
      responseStream: string;
      responseGroup: string;
    }
  | {
      type: "get_user_balance" | "get_account" | "get_performance";
      data: { userId: string };
      clientId: string;
      responseStream: string;
      responseGroup: string;
    }
  | {
      type: "add_user_balance";
      data: { userId: string; amount: number; clientOrderId?: string };
      clientId: string;
      responseStream: string;
      responseGroup: string;
    };

export type EngineCommandType =
  | "create_order"
  | "get_depth"
  | "get_account"
  | "get_performance"
  | "get_user_balance"
  | "get_order"
  | "get_orders"
  | "get_fills"
  | "cancel_order";

export type EngineResponse<T = unknown> = {
  clientId: string;
  ok: boolean;
  data?: {
    message: string;
    data: T;
  };
  error?: string;
  status?: number;
};

export type BeforeOrderResponse = EngineResponse & {
  type: "ORDER_IN_ORDERBOOK" | "ERROR" | "AVAILABLE_PRICE";
};

export type BalanceKey = "INR" | OrderBookKey;

export type Balance = Record<
  string,
  Record<
    BalanceKey,
    {
      total: number;
      locked: number;
    }
  >
>;

export type Profile = {
  id: string;
  name: string;
};

export type Order = {
  id: string;
  userId: string;
  market: OrderBookKey;
  price: number;
  averagePrice?: number;
  triggerPrice?: number;
  triggeredAt?: Date;
  displayQty?: number;
  qty: number;
  type: orderType;
  side: orderSide;
  filledQty: number;
  status: orderStatus;
  createdAt: Date;
  updatedAt: Date;
};

export type OrderBook = Record<
  OrderBookKey,
  {
    bids: Record<
      number,
      {
        totalQuantity: number;
      }
    >;
    asks: Record<
      number,
      {
        totalQuantity: number;
      }
    >;
    lastTradedPrice: number;
  }
>;

export type orderStatus = "FILLED" | "CANCELLED" | "PARTIAL_FILLED" | "OPEN";
export type orderSide = "BUY" | "SELL";
export type orderType = "LIMIT" | "MARKET";
export type OrderBookKey = "AXIS" | "TATA";

// export type OrderBookOrder = {
//   totalQuantity: number;
//   userId: string
//   price: number,
//   createdAt: Date
// }

// Older snapshots predate the link from a resting level to its order.
export type UserInOrderBook = {
  id: string;
  orderId?: string;
  qty: number;
  price: number;
  createdAt: number;
};

export type OrderBookOrder = {
  totalQuantity: number;
  createdAt: number;
  users: UserInOrderBook[];
};

export type UserBasedOrderBook = Record<
  OrderBookKey,
  {
    bids: Record<number, OrderBookOrder>;
    asks: Record<number, OrderBookOrder>;
    lastTradedPrice: number;
  }
>;

export type ClientOrderBook = {
  asks: {
    price: number;
    qty: number;
  }[];
  bids: {
    price: number;
    qty: number;
  }[];
  lastTradedPrice: number;
};

// Keep the HTTP snapshot and WebSocket feed identical. Only expose aggregate
// levels, never the individual users in the engine's book.
export function publicOrderBook(
  book: UserBasedOrderBook[OrderBookKey],
): ClientOrderBook {
  const levels = (side: typeof book.bids) =>
    Object.entries(side)
      .map(([price, level]) => ({
        price: Number(price),
        qty: level.totalQuantity,
      }))
      .sort((a, b) => a.price - b.price);
  return {
    bids: levels(book.bids),
    asks: levels(book.asks),
    lastTradedPrice: book.lastTradedPrice,
  };
}

export type postionType = "LONG" | "SHORT";

export type Position = {
  market: OrderBookKey;
  type: postionType;
  qty: number;
  margin: number;
  pnl: number;
  liquidationPrice: number;
  averagePrice: number;
  userId: string;
  orderId: string;
  isProfit: boolean;
};

// LONG: {
//  liquidationPice: userIds (string[])
// }
export type POSITIONS_MAPS = Record<postionType, Record<number, string[]>>;

export type fillType = "MAKER" | "TAKER";

export type Fill = {
  id: string;
  makerOrderId: string;
  takerOrderId: string;
  makerId: string;
  takerId: string;
  filledQty: number;
  askedQty: number;
  price: number;
  asset: OrderBookKey;
  type: fillType;
  side: orderSide;
  createdAt: Date;
};

export type AccountFill = Pick<
  Fill,
  "id" | "asset" | "price" | "createdAt" | "filledQty" | "side" | "askedQty"
> & { orderId: string; role: fillType };
export type Trade = Pick<
  Fill,
  "id" | "price" | "createdAt" | "side" | "asset"
> & { qty: number };
export type REDIS_QUEUE_TYPE =
  | "http-to-orderbook-queue"
  | "orderbook-to-db-queue"
  | "orderbook-to-ws-queue";

export type MessageType = {
  name: string;
  putting_stream_message_id: string;
  messages: {
    id: string;
    message: {
      data: string; // we have to parse it as engineResponse
      // data: EngineResponse | RedisQueueData | RedisDbQueueData
    };
  }[];
};

export type Candle = {
  timestamp: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type ChartData = {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
};

export const LIQUIDATION_PERCENTAGE = 0.2; // 20%
export const ORDER_BATCHER_LENGTH = 5;

export const HTTP_BACKEND_STREAM_CONFIGS = {
  // stream: `http-backend-stream`,
  stream: `http-backend-stream-${crypto.randomUUID()}`,
  group_name: "http-backend-group",
  consumer_grp: `http-backend-consumer-group-${crypto.randomUUID()}`,
};

export const ORDER_ENGINE_STREAM_CONFIGS = {
  stream: `order-engine-stream`,
  group_name: "order-engine-group",
  consumer_grp: `order-engine-consumer-group-${crypto.randomUUID()}`,
};

export const COMMON_STREAM_CONFIGS = {
  stream: `common-stream`,
  group_name: "common-group",
  consumer_grp: `common-consumer-group-${crypto.randomUUID()}`,
};

export const GROUPS = [
  HTTP_BACKEND_STREAM_CONFIGS,
  ORDER_ENGINE_STREAM_CONFIGS,
  COMMON_STREAM_CONFIGS,
];

// INR deltas are paise. Asset deltas are whole units. Counterparty IDs stay private.
export type LedgerPage = {
  entries: {
    id: string;
    time: string;
    asset: string;
    reason: string;
    available: number;
    reserved: number;
    reference: string | null;
  }[];
  next: string | null;
};
