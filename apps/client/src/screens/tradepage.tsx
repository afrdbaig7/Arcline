"use client";

import { topPrices } from "@/components/market";
import Header from "@/components/header";
import { useHydrated } from "@/components/use-hydrated";
import OrderBook from "@/components/orderbook";
import OrderTicket from "@/components/order-ticket";
import Activity from "@/components/account-activity";
import TradingChart, {
  type ChartInterval,
  type ChartBar,
} from "@/components/tradingchart";
import { ArrowUpRight, Plus, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useState,
  useRef,
} from "react";
import {
  addBalanceSchema,
  Candle,
  ClientOrderBook,
  createOrderClientSchema,
  AccountFill,
  type Balance,
  Trade,
  Order,
  orderSide,
  orderType,
  zodErrorMessage,
} from "@repo/common/common";
import { HTTP_URL, WS_URL, decimal } from "@/utils";
import { useAuth } from "@/context/auth";
import axios from "axios";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import type { Policy } from "@/components/order-ticket";
import Link from "next/link";
import styles from "./desk.module.css";

export function TradePage({ symbol }: { symbol: string }) {
  const context = useAuth();
  if (!context || !symbol) return null;
  return <TradePanel symbol={symbol} context={context} />;
}

function TradePanel({
  symbol,
  context,
}: {
  symbol: string;
  context: NonNullable<ReturnType<typeof useAuth>>;
}) {
  const hydrated = useHydrated();
  const [isPrice, setIsPrice] = useState(false);
  const [side, setSide] = useState<orderSide>("BUY");
  const [type, setType] = useState<orderType>("LIMIT");
  const [orderbookType, setOrderbookType] = useState<"BOOK" | "TRADES">("BOOK");
  const [balance, setBalance] = useState({
    amount: 0,
    qty: 0,
  });
  const [price, setPrice] = useState<string>("");
  const [amount, setAmount] = useState<string>("");
  const [qty, setQty] = useState<string>("");
  const [orderBook, setOrderbook] = useState<ClientOrderBook>({
    asks: [],
    bids: [],
    lastTradedPrice: 0,
  });
  const [trades, setTrades] = useState<Trade[]>([]);
  const [lastTradedPriceSide, setLastTradedPriceSide] =
    useState<orderSide | null>(null);
  const [amountDepositPopup, setAmountDepositPopup] = useState<boolean>(false);
  const [chartData, setChartData] = useState<ChartBar[]>([]);
  const candlesRequest = useRef(0);
  const [chartInterval, setChartInterval] = useState<ChartInterval>("1h");
  const [orders, setOrders] = useState<Order[]>([]);
  const [fills, setFills] = useState<AccountFill[]>([]);
  const [accountDetailsRefreshing, setAccountDetailsRefreshing] =
    useState<boolean>(false);

  const router = useRouter();

  const { isLoggedIn, logout } = context;

  const handlePriceToggle = useCallback(() => {
    if (type === "LIMIT") return;
    setIsPrice((p) => !p);
  }, [type]);

  const getKlines = useCallback(async () => {
    const request = ++candlesRequest.current;
    const res = await axios.get(
      `${HTTP_URL}/klines?market=${symbol.split("-")[1]}&interval=${chartInterval}`,
      {
        validateStatus: () => true,
        timeout: 7000,
      },
    );

    if (res.status <= 201 && request === candlesRequest.current) {
      const chartData = res.data.candles.map((candle: Candle) => ({
        time: candle.timestamp,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume,
      }));

      setChartData(chartData);
    }
  }, [chartInterval, symbol]);

  const [replacing, setReplacing] = useState<Order | null>(null);
  const [timeInForce, setTimeInForce] = useState<Policy>("GTC");
  const [parameter, setParameter] = useState("");
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const retry = useRef<{ body: string; key: string } | null>(null);
  const changeType = (next: orderType) => {
    setParameter("");
    setType(next);
    setTimeInForce(next === "MARKET" ? "FOK" : "GTC");
    setIsPrice(false);
    if (next === "MARKET") setReplacing(null);
  };
  const cancelOrder = async (order: Order) => {
    try {
      await axios.delete(HTTP_URL + "/order/" + order.id, {
        headers: {
          "Idempotency-Key": "cancel-" + order.id,
          Authorization: "Bearer " + localStorage.getItem("token"),
        },
        timeout: 7000,
      });
      if (replacing?.id === order.id) setReplacing(null);
      toast.success("Order cancelled");
      await refreshAccountDetails();
    } catch {
      toast.error("Check the order status and refresh your account.");
    }
  };
  const editOrder = (order: Order) => {
    changeType("LIMIT");
    setSide(order.side);
    setPrice(String(order.price));
    setQty(String(order.qty - order.filledQty));
    setReplacing(order);
    document.querySelector("aside")?.scrollIntoView({ block: "center" });
  };

  const bookOrder = async () => {
    if (!isLoggedIn) return;

    let dataToSend;

    if (type === "LIMIT") {
      dataToSend = {
        symbol: `${symbol.split("-")[0]}/${symbol.split("-")[1]}`,
        price: Number(price === "" ? "0" : price),
        qty: Number(qty === "" ? "0" : qty),
        side,
        type,
        market: "SPOT",
      };
    } else {
      dataToSend = {
        symbol: `${symbol.split("-")[0]}/${symbol.split("-")[1]}`,
        price: isPrice ? Number(price === "" ? "0" : price) : 0,
        qty: !isPrice ? Number(qty === "" ? "0" : qty) : 0,
        side,
        type,
        market: "SPOT",
      };
    }

    const { data, success, error } = createOrderClientSchema.safeParse({
      ...dataToSend,
      ...(timeInForce === "STOP"
        ? { triggerPrice: Number(parameter) }
        : timeInForce === "ICEBERG"
          ? { displayQty: Number(parameter) }
          : { timeInForce }),
    });

    if (!success) {
      toast.error(zodErrorMessage({ error }));
      return;
    }

    if (sending.current) return;
    sending.current = true;
    setPending(true);
    const body = JSON.stringify([
      data,
      replacing?.id,
      localStorage.getItem("token"),
    ]);
    if (retry.current?.body !== body)
      retry.current = { body, key: crypto.randomUUID() };
    try {
      const res = await axios.request({
        method: replacing ? "PATCH" : "POST",
        url: HTTP_URL + "/order" + (replacing ? "/" + replacing.id : ""),
        data,
        headers: {
          Authorization: "Bearer " + localStorage.getItem("token"),
          "Idempotency-Key": retry.current.key,
        },
        timeout: 7500,
        validateStatus: () => true,
      });
      if (res.status >= 500) throw Error("Awaiting confirmation");
      retry.current = null;
      if (res.status >= 400) {
        toast.error(res.data.message ?? "Order rejected");
        return;
      }
      const result = res.data.data;
      setReplacing(null);
      toast.success(res.data.message, {
        description: result.filledQty
          ? result.filledQty +
            " filled at ₹" +
            decimal(result.averagePrice) +
            " avg · ₹" +
            decimal(result.total) +
            " total"
          : "No fills",
      });
      void refreshAccountDetails();
    } catch {
      toast.error(
        "Confirmation delayed. Retry the same order to check it safely.",
      );
    } finally {
      sending.current = false;
      setPending(false);
    }
  };

  const tradesRequest = useRef(0);
  const getTrades = useCallback(async () => {
    const request = ++tradesRequest.current;
    // The book needs only the most recent trade to color its last price.
    const res = await axios.get<{ data: Trade[] }>(HTTP_URL + "/trades", {
      params: {
        market: symbol.split("-")[1],
        limit: orderbookType === "BOOK" ? 1 : undefined,
      },
      timeout: 7000,
    });
    if (request !== tradesRequest.current) return;
    setTrades(res.data.data);
    setLastTradedPriceSide(res.data.data.at(-1)?.side ?? null);
  }, [symbol, orderbookType]);

  const accountRequest = useRef(0);
  const refreshAccountDetails = useCallback(async () => {
    const request = ++accountRequest.current;
    const token = localStorage.getItem("token");
    if (!isLoggedIn || !token) {
      setBalance({ amount: 0, qty: 0 });
      setOrders([]);
      setFills([]);
      setAccountDetailsRefreshing(false);
      return;
    }
    setAccountDetailsRefreshing(true);
    try {
      const {
        data: { data },
      } = await axios.get<{
        data: {
          balances: Balance[string];
          orders: Order[];
          fills: AccountFill[];
        };
      }>(HTTP_URL + "/account", {
        headers: { Authorization: "Bearer " + token },
        timeout: 7000,
      });
      if (
        request !== accountRequest.current ||
        token !== localStorage.getItem("token")
      )
        return;
      const { INR } = data.balances;
      const inventory = data.balances[symbol === "INR-AXIS" ? "AXIS" : "TATA"];
      setBalance({
        amount:
          (Math.round(INR.total * 100) - Math.round(INR.locked * 100)) / 100,
        qty: inventory.total - inventory.locked,
      });
      setOrders(data.orders);
      setFills(data.fills);
    } catch {
      // Keep the last complete account until the next update or manual refresh.
    } finally {
      if (request === accountRequest.current)
        setAccountDetailsRefreshing(false);
    }
  }, [isLoggedIn, symbol]);

  const depositRetry = useRef<{ amount: number; key: string } | null>(null);
  const depositing = useRef(false);
  const [depositPending, setDepositPending] = useState(false);
  const addBalance = async () => {
    if (!isLoggedIn) return;

    const { data, success, error } = addBalanceSchema.safeParse({
      amount: Number(amount === "" ? "0" : amount),
    });

    if (!success) {
      toast.error(zodErrorMessage({ error }));
      return;
    }

    if (depositing.current) return;
    depositing.current = true;
    setDepositPending(true);
    if (depositRetry.current?.amount !== data.amount)
      depositRetry.current = { amount: data.amount, key: crypto.randomUUID() };
    try {
      const res = await axios.post(HTTP_URL + "/balance", data, {
        headers: {
          Authorization: "Bearer " + localStorage.getItem("token"),
          "Idempotency-Key": depositRetry.current.key,
        },
        timeout: 7500,
        validateStatus: () => true,
      });
      if (res.status >= 500) throw Error("Confirmation delayed");
      depositRetry.current = null;
      if (res.data.data === true) {
        void refreshAccountDetails();
        setAmountDepositPopup(false);
        toast.success(res.data.message);
      } else toast.error(res.data.message);
    } catch {
      toast.error(
        "Confirmation delayed. Retry the same amount to check your deposit.",
      );
    } finally {
      depositing.current = false;
      setDepositPending(false);
    }
  };

  function handleLogout() {
    logout();
    router.push("/auth");
  }
  useEffect(() => {
    void getKlines().catch(() => {});
  }, [getKlines]);
  useEffect(() => {
    void getTrades().catch(() => {});
  }, [getTrades]);
  useEffect(() => {
    queueMicrotask(() => void refreshAccountDetails());
  }, [refreshAccountDetails]);

  const refreshData = useEffectEvent(async (market: boolean) => {
    await Promise.allSettled(
      market
        ? [getTrades(), getKlines(), refreshAccountDetails()]
        : [refreshAccountDetails()],
    );
  });

  useEffect(() => {
    let stopped = false;
    let revision = 0,
      frame = 0,
      reconnect = 0;
    let ws: WebSocket;
    let latest: ClientOrderBook;
    let refreshTimer = 0,
      dirty = false,
      marketChanged = false,
      running = false;

    // At most one read group in flight. If more updates arrive, flush one
    // trailing refresh using the latest interval, tab and account.
    function schedule(market: boolean) {
      dirty = true;
      marketChanged ||= market;
      if (refreshTimer || running || stopped) return;
      refreshTimer = window.setTimeout(async () => {
        refreshTimer = 0;
        running = true;
        const includeMarket = marketChanged;
        dirty = false;
        marketChanged = false;
        try {
          await refreshData(includeMarket);
        } finally {
          running = false;
          if (dirty && !stopped) schedule(false);
        }
      }, 200);
    }
    async function snapshot() {
      const requested = ++revision;
      try {
        const res = await axios.get(HTTP_URL + "/depth/" + symbol, {
          timeout: 7000,
        });
        if (!stopped && requested === revision)
          setOrderbook(res.data.orderbookToSend);
      } catch {
        // The subscription will supply the next complete snapshot.
      }
    }
    function connect(retry: boolean) {
      ws = new WebSocket(WS_URL);
      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: "SUBSCRIBE",
            payload: { symbol, accountHints: isLoggedIn },
          }),
        );
        void snapshot();
        if (retry) schedule(true);
      };
      ws.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (message.type === "refresh_account") {
          schedule(false);
          return;
        }
        if (message.type !== "order_book") return;
        revision++;
        latest = message.data;
        if (!frame)
          frame = requestAnimationFrame(() => {
            frame = 0;
            setOrderbook(latest);
          });
        schedule(true);
      };
      ws.onclose = () => {
        if (stopped) return;
        void snapshot();
        reconnect = window.setTimeout(() => connect(true), 1500);
      };
    }
    connect(false);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(reconnect);
      window.clearTimeout(refreshTimer);
      ws.onmessage = null;
      ws.onopen = null;
      ws.close();
    };
  }, [symbol, isLoggedIn]);

  const [currency, asset] = symbol.split("-");
  const otherAsset = asset === "AXIS" ? "TATA" : "AXIS";
  const { bid, ask, spread } = topPrices(orderBook);
  const priceTone = !lastTradedPriceSide
    ? undefined
    : lastTradedPriceSide === "SELL"
      ? "down"
      : "up";
  const depositButton = (
    <button
      className="btn primary small"
      onClick={() => setAmountDepositPopup(true)}
    >
      <Plus size={16} /> Deposit
    </button>
  );

  return (
    <>
      <Header wide action={depositButton} onLogout={handleLogout} />
      <main className={`workspace ${styles.desk}`}>
        <section className={styles.summary}>
          <div className={styles.pair}>
            <span>{asset?.[0]}</span>
            <h1>
              {currency} <em>/ {asset}</em>
            </h1>
            <Link
              className="text-link"
              href={"/trade/INR-" + otherAsset}
              aria-label={"Switch to INR/" + otherAsset}
            >
              {otherAsset} ↗
            </Link>
          </div>
          <div className={styles.metrics}>
            <div>
              Last price
              <b key={orderBook.lastTradedPrice} className={priceTone}>
                {orderBook.lastTradedPrice
                  ? "₹" + decimal(orderBook.lastTradedPrice)
                  : "—"}
              </b>
            </div>
            <div>
              Best bid
              <b className="up">
                {bid !== undefined ? "₹" + decimal(bid) : "—"}
              </b>
            </div>
            <div>
              Best ask
              <b className="down">
                {ask !== undefined ? "₹" + decimal(ask) : "—"}
              </b>
            </div>
            <div>
              Spread<b>{spread !== undefined ? "₹" + decimal(spread) : "—"}</b>
            </div>
          </div>
          <div className={styles.live} data-online="true">
            <i className="dot" />
            Paper trading
          </div>
        </section>
        <div className={styles.grid}>
          <TradingChart
            chartData={chartData}
            interval={chartInterval}
            onIntervalChange={(value) => {
              if (value !== chartInterval) {
                setChartData([]);
                setChartInterval(value);
              }
            }}
          />
          <OrderBook
            onSelect={(price, side) => {
              setSide(side);
              setReplacing(null);
              changeType("LIMIT");
              setPrice(String(price));
              if (matchMedia("(max-width:620px)").matches)
                document
                  .querySelector("aside")
                  ?.scrollIntoView({ block: "center" });
            }}
            book={orderBook}
            trades={trades}
            recent={orderbookType === "TRADES"}
            setRecent={(value) => setOrderbookType(value ? "TRADES" : "BOOK")}
            priceTone={priceTone}
            currency={currency}
            asset={asset}
          />
          <OrderTicket
            best={side === "BUY" ? ask : bid}
            balance={balance}
            side={side}
            type={type}
            price={price}
            qty={qty}
            isPrice={isPrice}
            onPrice={setPrice}
            onQty={setQty}
            onSide={(next) => {
              if (next !== side) setReplacing(null);
              setSide(next);
            }}
            onType={changeType}
            replacing={!!replacing}
            stopReplace={() => setReplacing(null)}
            pending={pending}
            timeInForce={timeInForce}
            parameter={parameter}
            onParameter={setParameter}
            onPolicy={(next) => {
              setTimeInForce(next);
              setParameter("");
              if (next === "STOP") setIsPrice(false);
            }}
            signedIn={hydrated && isLoggedIn}
            toggle={handlePriceToggle}
            submit={bookOrder}
            currency={currency}
            asset={asset}
          />
          {hydrated && isLoggedIn ? (
            <Activity
              editOrder={editOrder}
              cancelOrder={cancelOrder}
              asset={asset}
              balance={{ ...balance, orders, fills }}
              refreshing={accountDetailsRefreshing}
              refresh={refreshAccountDetails}
            />
          ) : (
            <section className={styles.guest}>
              <div>
                <h2>Account activity</h2>
                <p>
                  Create a practice account with ₹1,00,000 and 1,000 AXIS in
                  virtual funds.
                </p>
              </div>
              <Link className="btn secondary small" href="/auth">
                Create account <ArrowUpRight size={15} />
              </Link>
            </section>
          )}
        </div>
        <div className={styles.bottom}>
          <span>Virtual funds only · Prices in {currency}</span>
          {hydrated && isLoggedIn && (
            <Link
              className="text-link"
              href={"/console?view=portfolio&symbol=" + asset}
            >
              Portfolio analytics <ArrowUpRight size={14} />
            </Link>
          )}
          <Link
            className="text-link"
            href={"/console?view=depth&symbol=" + asset}
          >
            View {asset} depth in terminal <ArrowUpRight size={14} />
          </Link>
        </div>
      </main>
      {amountDepositPopup && isLoggedIn && (
        <dialog
          ref={(node) => {
            if (node && !node.open) node.showModal();
          }}
          onClose={() => setAmountDepositPopup(false)}
          aria-labelledby="funds"
          className={styles.funds}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void addBalance();
            }}
          >
            <header>
              <h2 id="funds">Deposit INR</h2>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close"
                onClick={() => setAmountDepositPopup(false)}
              >
                <X size={19} />
              </button>
            </header>
            <p>Minimum ₹20,000. These funds are for paper trading only.</p>
            <label>
              Amount in INR
              <input
                autoFocus
                inputMode="decimal"
                placeholder="0"
                value={amount}
                onChange={(event) =>
                  setAmount(
                    isNaN(Number(event.target.value)) ? "" : event.target.value,
                  )
                }
              />
            </label>
            <div className="mt-6">
              <button
                type="submit"
                className="btn primary"
                disabled={depositPending}
              >
                {depositPending ? "Confirming…" : "Deposit"}
              </button>
              <button
                type="button"
                className="btn secondary"
                onClick={() => setAmountDepositPopup(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}

export default TradePage;
