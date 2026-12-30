import {
  COMMON_STREAM_CONFIGS,
  LIQUIDATION_PERCENTAGE,
  ORDER_BATCHER_LENGTH,
  type Balance,
  type BeforeOrderResponse,
  type Fill,
  type Order,
  type OrderBookKey,
  type orderSide,
  type orderType,
  type Position,
  type POSITIONS_MAPS,
  type postionType,
  type RedisQueueData,
  type UserBasedOrderBook,
  type UserInOrderBook,
} from "@repo/common/common";
import { redisManager } from "@repo/redis/redis";
import fs from "fs";

class EngineStore {
  private static instance: EngineStore;
  private FILLS: Fill[];
  private ORDERS: Order[];
  private BALANCES: Balance;
  private USERORDERBOOK: UserBasedOrderBook;
  private POSITIONS: Position[];
  private POSITIONS_MAPS: POSITIONS_MAPS;

  constructor() {
    this.ORDERS = this.readBackupData().ORDERS ?? [];
    this.FILLS = this.readBackupData().FILLS ?? [];
    this.POSITIONS = this.readBackupData().POSITIONS ?? [];
    this.POSITIONS_MAPS = this.readBackupData().POSITIONS_MAPS ?? {
      LONG: {},
      SHORT: {},
    };
    this.BALANCES = this.readBackupData().BALANCES ?? {};
    this.USERORDERBOOK = this.readBackupData().USERORDERBOOK ?? {
      AXIS: { bids: {}, asks: {}, lastTradedPrice: 0 },
      TATA: { bids: {}, asks: {}, lastTradedPrice: 0 },
    };

    setInterval(() => this.backupData(), 5 * 1000)
  }

  static getInstance = (): EngineStore => {
    if (!EngineStore.instance) EngineStore.instance = new EngineStore();
    return EngineStore.instance;
  };

  createPosition = (position: Position) => {
    this.POSITIONS.push(position);

    // create postion map using price and users
    // TODO: it will be liquidationPrice or price (that the user traded on)
    if (!this.POSITIONS_MAPS[position.type][position.liquidationPrice]) {
      this.POSITIONS_MAPS[position.type][position.liquidationPrice] = [];
    }

    this.POSITIONS_MAPS[position.type][position.liquidationPrice]!.push(
      position.userId,
    );
  };

  getAllPositions = (orderId?: string) => {
    if (orderId) {
      return this.POSITIONS.filter((pos) => pos.orderId === orderId);
    }
    return this.POSITIONS;
  };

  getLiquidablePosition = (price: number, qty: number, type: postionType) => {
    if (type === "LONG") {
      return this.getAllPositions()
        .filter((pos) => pos.type !== "LONG")
        .find((pos) => pos.averagePrice >= price && pos.qty >= qty);
    } else {
      return this.getAllPositions()
        .filter((pos) => pos.type !== "SHORT")
        .find((pos) => pos.averagePrice <= price && pos.qty >= qty);
    }
  };

  getPosition = (userId: string) => {
    return this.getAllPositions().find((ps) => ps.userId === userId);
  };

  getAllPositionsMaps = () => {
    return this.POSITIONS_MAPS;
  };

  calculateAveragePrice = (userId: string, type: orderType) => {
    const orders = this.getOrders(userId);

    let totalPrice = 0;
    let totalQty = 0;

    for (let i = 0; i < orders.length; i++) {
      const order = orders[i];
      if (!order) continue;
      if (order.type !== type) continue;

      totalPrice += order.price * order.qty;
      totalQty += order.qty;
    }

    return totalPrice / totalQty;
  };

  calculateFinalPriceWithLeverage = (
    userId: string,
    price: number,
    qty: number,
  ) => {
    const balance = this.getUserBalance(userId);

    // 1 = 1x || 2 = 2x and so on
    let leverage = 0;
    let lockedPrice = 0;

    const priceAskedByUser = price * qty;

    const userActualBalance = balance.INR.total - balance.INR.locked;

    if (userActualBalance >= priceAskedByUser) {
      lockedPrice = priceAskedByUser;
      leverage = 1;
    } else {
      lockedPrice = userActualBalance;
      leverage = priceAskedByUser / userActualBalance;
    }

    return { leverage, priceAskedByUser, userActualBalance, lockedPrice };
  };

  deleteOrder = (userId: string, orderId: string) => {
    const order = this.getOrder(orderId, userId);
    if (!order || order.status === "FILLED") return false;
    const levels = this.USERORDERBOOK[order.market][order.side === "BUY" ? "bids" : "asks"];
    const level = levels[order.price];
    if (!level) return false;
    const index = level.users.findIndex(user =>
      user.id === userId && (!user.orderId || user.orderId === orderId)
    );
    if (index === -1) return false;
    const [removed] = level.users.splice(index, 1);
    level.totalQuantity -= removed!.qty;
    if (!level.users.length) delete levels[order.price];
    order.status = "CANCELLED";
    order.updatedAt = new Date();
    this.refreshLocks(userId);
    this.sendOrderbook();
    redisManager.addToStream(COMMON_STREAM_CONFIGS.stream, {
      type: "engine-to-common",
      data: {
        type: "cancel_order",
        data: { orderId, userId },
      },
    });
    return true;
  };

  createOrder = (order: Order) => {
    this.ORDERS.push(order);
  };

  pushOrderAndFillToQueue = (
    order: Order,
    fills: Fill[],
    positions: Position[],
    makerOrders: Order[] = [],
  ) => {
    redisManager.addToStream(COMMON_STREAM_CONFIGS.stream, {
      type: "engine-to-common",
      data: {
        type: "create_order_fills_position",
        data: { order, fills, positions, makerOrders },
      },
    });
  };

  async sendOrderbook(
  ) {
    // TODO: confirm this
    await redisManager.addToStream(COMMON_STREAM_CONFIGS.stream, {
      type: "engine-to-common",
      data: {
        type: "order_book",
        data: { orderBook: this.USERORDERBOOK },
      },
    });
  };

  getSymbolDepth = (symbol: string) => {
    // symbol === CURRENCY/STOCK (INR/AXIS);
    const stock = symbol.split("-")[1] as OrderBookKey | undefined;
    if (!stock) return null;

    // return this.ORDERBOOK[stock]
    return this.USERORDERBOOK[stock];
  };

  getFills = (userId?: string, orderId?: string) => {
    const arr: Fill[] = [];

    if (userId && orderId) {
      this.FILLS.forEach((fls) => {
        if (fls.takerId === userId || fls.makerId == userId) {
          if (fls.makerOrderId === orderId || fls.takerOrderId === orderId) {
            arr.push(fls);
          }
        }
      });
    } else if (userId) {
      this.FILLS.forEach((fls) => {
        if (fls.takerId === userId || fls.makerId == userId) {
          arr.push(fls);
        }
      });
    } else if (orderId) {
      this.FILLS.forEach((fls) => {
        if (fls.makerOrderId === orderId || fls.takerOrderId === orderId) {
          arr.push(fls);
        }
      });
    } 

    return arr;
  };

  getOrder = (orderId: string, userId: string) => {
    return this.ORDERS.find(
      (ord) =>
        ord.userId === userId &&
        ord.id === orderId &&
        ord.status !== "CANCELLED",
    );
  };

  getOrders = (userId: string, open?: boolean) => {
    return this.ORDERS.filter((ord) => ord.userId === userId)
  };

  getUserBalance = (userId: string) => {
    // if not then assign default values to the user and return it

    if (!this.BALANCES[userId]) {
      this.BALANCES[userId] = {
        AXIS: { locked: 0, total: 1000 },
        INR: { locked: 0, total: process.env.ARCLINE_PRACTICE === "1" ? 100000 : 10000 },
      };
    }

    return this.BALANCES[userId];
  };

  addUserBalance = (userId: string, amount: number) => {
    const balance = this.getUserBalance(userId);
    
    this.BALANCES[userId] = {
      ...balance,
      INR: {
        ...balance.INR,
        total: balance.INR.total + amount
      }
    }

    return true
  };

  gettingAndLockingUserBalance = (
    userId: string,
    price: number,
    qty: number,
    side: orderSide,
  ) => {
    // getting user's balance
    const userBalance = this.getUserBalance(userId);
    if (!userBalance) return false;

    if (side === "BUY") {
      // while buying qty of a stock we need to confirm does the user have this much amout to PAY
      const requiredBalance = price * qty;
      /**
       * requiredBalance = 1000;
       * userBalance = userBalance.INR.total (1200) - userBalance.INR.locked (100)
       * userBalance = 1100
       * means allowed else not
       */

      if (requiredBalance > userBalance.INR.total - userBalance.INR.locked) return false;
      
      userBalance.INR.locked += requiredBalance;
      return true;
    } else if (side === "SELL") {
      // in the case of selling, does the user have this much qty to sell
      const requiredQty = qty;

      /**
       *requiredQty = 1000;
       * userBalance = userBalance.AXIS.total (1200) - userBalance.AXIS.locked (100)
       * userBalance = 1100
       * means allowed else not
       */

      if (requiredQty > userBalance.AXIS.total - userBalance.AXIS.locked)
        return false;
      userBalance.AXIS.locked += requiredQty;
      return true;
    }

    return false;
  };

  // A fill or cancellation releases only the reservation that it consumed.
  private refreshLocks(userId: string) {
    const balance = this.getUserBalance(userId);
    const { bids, asks } = this.USERORDERBOOK.AXIS;
    balance.INR.locked = 0;
    balance.AXIS.locked = 0;
    for (const level of Object.values(bids)) {
      for (const user of level.users) {
        if (user.id === userId) balance.INR.locked += user.price * user.qty;
      }
    }
    for (const level of Object.values(asks)) {
      for (const user of level.users) {
        if (user.id === userId) balance.AXIS.locked += user.qty;
      }
    }
  }

  deductTotalBalalnceOfUser = (
    userId: string,
    side: orderSide,
    finalPrice: number,
    qty: number,
    presentUser: boolean,
  ) => {
    const userBalance = this.getUserBalance(userId);
    if (!userBalance) return false;

    if (presentUser) {
      if (side === "BUY") {
        userBalance.INR.total -= finalPrice * qty;
        userBalance.AXIS.total += qty;
      } else if (side === "SELL") {
        userBalance.INR.total += finalPrice * qty;
        userBalance.AXIS.total -= qty;
      }
    } else {
      if (side === "SELL") {
        userBalance.INR.total -= finalPrice * qty;
        userBalance.AXIS.total += qty;
      } else if (side === "BUY") {
        userBalance.INR.total += finalPrice * qty;
        userBalance.AXIS.total -= qty;
      }
    }
  };

  addNewAsksOrBidsInOrderBook = (
    type: "asks" | "bids",
    price: number,
    userId: string,
    orderBookKey: OrderBookKey,
    qtyToAdd: number,
    orderId: string,
  ) => {

    // if not created assigning default values
    if (!this.USERORDERBOOK[orderBookKey][type][price]) {
      this.USERORDERBOOK[orderBookKey][type][price] = {
        createdAt: Date.now(),
        totalQuantity: 0,
        users: [],
      };
    }

    // fetching the order and sorting the users
    const order = this.USERORDERBOOK[orderBookKey][type][price]!;
    order.users.push({
      id: userId,
      orderId,
      createdAt: Date.now(),
      qty: qtyToAdd,
      price,
    });
    const sortedUsers = order.users.sort((a, b) => a.createdAt - b.createdAt);

    // apending all latest details to this one
    this.USERORDERBOOK[orderBookKey][type][price] = {
      ...order,
      createdAt: Date.now(),
      totalQuantity: order.totalQuantity + qtyToAdd,
      users: sortedUsers,
    };
  };

  checkAvailablePriceInOrderBook = (
    price: number,
    balanceKey: OrderBookKey,
    type: "asks" | "bids",
  ) => {
    // const data = this.ORDERBOOK[balanceKey][type];
    const data = this.USERORDERBOOK[balanceKey][type];
    // let key: number = 0

    // const keys = Object.keys(data);

    let keys;

    if (type === "asks") {
      // by default sorting from small to big numbers
      keys = Object.entries(data);
    } else {
      // for bids we need the biggest number on the top, so thats why sorting it
      keys = Object.entries(data).sort((a, b) => Number(b[0]) - Number(a[0]));
    }

    // these are the users from which we are deducting stocks (quantity)
    for (const [idx, [key, value]] of Object.entries(keys)) {
      /**
       * here 200 is the keyPrice and keyvalue is that array
       * 200: [{
       *    totalQuantity: number,
       *    userId: string
       * }]
       */

      const keyPrice = Number(key);

      // in the array there are many qty of different users to adding thosee
      if (type === "asks") {
        // finding the best buying price for the buyers for that we need LESS or EQUAL price (compare to the user)
        if (keyPrice <= price) {
          return { orderBookKey: keyPrice, keyPrice, qty: value.totalQuantity };
        }
      }

      if (type === "bids") {
        // finding best selling price for the sellers for that we need MORE or EQUAL price (compare to the user)
        if (keyPrice >= price) {
          return { orderBookKey: keyPrice, keyPrice, qty: value.totalQuantity };
        }
      }
    }

    // if (type === "asks") {
    //   if (keys
    //         .find((data) => Number(data)! < price)) {

    //     key = Number(keys.find((data) => Number(data)! < price))!

    //     return { orderBookKey: key, keyPrice: key, qty: data[key]!.totalQuantity };
    //   }
    // }

    // if (type === "bids") {
    //   if (
    //     keys
    //       .sort((a, b) => Number(b) - Number(a) ? 1 : -1).
    //       find((data) => Number(data)! > price)
    //   ) {
    //     key = Number(keys
    //       .sort((a, b) => Number(b) - Number(a)).
    //       find((data) => Number(data)! > price))!

    //       return { orderBookKey: key, keyPrice: key, qty: data[key]!.totalQuantity };
    //     }
    // }

    // if (keys.find((key) => price === Number(key))) {
    //   key = Number(keys.find((key) => price === Number(key)))!;

    //   return { orderBookKey: key, keyPrice: key, qty: data[key]!.totalQuantity };
    // }

    return null;
  };

  // One incoming order can consume several resting orders at the same price.
  // Record each maker's own quantity and retain any remainder in FIFO order.
  private fillRestingOrders(users: UserInOrderBook[], taker: Order, price: number, qty: number) {
    const makerOrders: Order[] = [];
    const fills: Fill[] = [];
    let remaining = qty;
    for (const user of users) {
      const matched = Math.min(remaining, user.qty);
      if (matched <= 0) continue;
      const maker = user.orderId
        ? this.getOrder(user.orderId, user.id)
        : this.ORDERS.find(order =>
            order.userId === user.id && order.side !== taker.side && order.price === price &&
            (order.status === "OPEN" || order.status === "PARTIAL_FILLED"));
      if (!maker) throw new Error("Resting order is missing");
      user.qty -= matched;
      remaining -= matched;
      maker.averagePrice = ((maker.averagePrice ?? maker.price) * maker.filledQty + matched * price) /
        (maker.filledQty + matched);
      maker.filledQty += matched;
      maker.status = user.qty === 0 ? "FILLED" : "PARTIAL_FILLED";
      maker.updatedAt = new Date();
      makerOrders.push(maker);
      this.deductTotalBalalnceOfUser(user.id, taker.side, price, matched, false);
      fills.push({
        id: crypto.randomUUID(),
        askedQty: taker.qty,
        asset: taker.market,
        createdAt: new Date(),
        filledQty: matched,
        makerId: user.id,
        makerOrderId: maker.id,
        price,
        side: taker.side,
        takerId: taker.userId,
        takerOrderId: taker.id,
        type: "TAKER",
      });
    }
    this.FILLS.push(...fills);
    return { fills, makerOrders };
  }

  /**
   *
   * @param side => (asks | bids)
   * @param orderBookKey => price on the which the user get matched
   * @param qtyAskedByUser => quantity asked by the user
   * @param qtyAtTheBestPrice => available qty in the key
   * @param userId => present user
   * @param finalPrice => price paid by the user
   * @param type => (MARKET | LIMIT)
   * @param users => the user of which qty we are eating
   * @param oldOrderId => is it the same order (looping on it)
   * @returns
   */
  completeOrder = (
    side: orderSide,
    orderBookKey: number,
    qtyAskedByUser: number,
    qtyAtTheBestPrice: number,
    userId: string,
    finalPrice: number,
    type: orderType,
    users: UserInOrderBook[],
    orderId: string,
    market: "SPOT" | "PERPS",
    way: "MANUAL" | "EXCHANGE",
  ) => {
    // const order =
    //   this.ORDERBOOK["AXIS"][side === "BUY" ? "asks" : "bids"][orderBookKey];
    const order =
      this.USERORDERBOOK["AXIS"][side === "BUY" ? "asks" : "bids"][
        orderBookKey
      ]!;

    // if the same order get repeats for the user
    const existingOrder = this.getOrder(orderId, userId);
    let filledQty; 

    // 20 >= 10 | 20
    if (qtyAskedByUser >= qtyAtTheBestPrice) {
      filledQty = qtyAtTheBestPrice;
      // 20 < 40
    } else {
      filledQty = qtyAskedByUser;
    }

    if (!existingOrder) {
      const order: Order = {
        id: orderId,
        userId,
        type,
        status: qtyAskedByUser === filledQty ? "FILLED" : "PARTIAL_FILLED",
        filledQty,
        qty: qtyAskedByUser,
        price: finalPrice,
        averagePrice: finalPrice,
        market: "AXIS",
        side,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      this.createOrder(order);
    } else {
      existingOrder.updatedAt = new Date();
      existingOrder.averagePrice = ((existingOrder.averagePrice ?? existingOrder.price) * existingOrder.filledQty +
        filledQty * finalPrice) / (existingOrder.filledQty + filledQty);
      existingOrder.filledQty += filledQty;
      existingOrder.status = existingOrder.filledQty === existingOrder.qty ? "FILLED" : "PARTIAL_FILLED";
    }

    const toSendOrder = this.getOrder(orderId, userId)!;
    const { fills, makerOrders } = this.fillRestingOrders(users, toSendOrder, finalPrice, filledQty);
    order.users = order.users.filter(user => user.qty > 0);
    order.totalQuantity -= filledQty;
    if (!order.users.length) {
      delete this.USERORDERBOOK["AXIS"][side === "BUY" ? "asks" : "bids"][
        orderBookKey
      ];
    }

    this.USERORDERBOOK["AXIS"].lastTradedPrice = orderBookKey;

    if (market === "PERPS" || way === "EXCHANGE") {
      // for current user
      this.handlePosistionCreationAndCompensation(
        userId,
        orderBookKey,
        filledQty,
        side,
        type,
        true,
        orderId,
      );

      // for other involved users
      for (const val of users) {
        this.handlePosistionCreationAndCompensation(
          val.id,
          orderBookKey,
          filledQty,
          side,
          type,
          false,
          orderId,
        );
      }
    }

    const toSendPositions = this.getAllPositions(orderId)!;

    this.pushOrderAndFillToQueue(toSendOrder, fills, toSendPositions, makerOrders);
    this.sendOrderbook();

    // handle balances on the current user
    // got used for SPOT (only)
    this.deductTotalBalalnceOfUser(
      userId,
      side,
      finalPrice,
      filledQty,
      true,
    );
    for (const id of new Set([userId, ...users.map(user => user.id)])) this.refreshLocks(id);

    return {
      status: qtyAskedByUser === filledQty ? "FILLED" : "PARTIAL_FILLED",
      orderId,
      fills,
      filledQty,
      averagePrice: finalPrice,
    };
  };

  deletePosition = (userId: string) => {
    const position = this.getAllPositions().find(
      (pos) => pos.userId === userId,
    );
    if (!position) return;

    this.POSITIONS = this.POSITIONS.filter((pos) => pos.userId !== userId);
    delete this.POSITIONS_MAPS[position.type][position.liquidationPrice];
  };

  handlePosistionCreationAndCompensation = (
    userId: string,
    orderBookKey: number,
    availableQty: number,
    side: orderSide,
    type: orderType,
    presentUser: boolean,
    orderId: string,
  ) => {
    const position = this.getPosition(userId);
    const usersPriceIncludingLeverage = this.calculateFinalPriceWithLeverage(
      userId,
      orderBookKey,
      availableQty,
    );
    const { leverage, lockedPrice, priceAskedByUser, userActualBalance } =
      usersPriceIncludingLeverage;

    const averagePrice = this.calculateAveragePrice(userId, type);
    const margin = priceAskedByUser / leverage;
    let liquidationPrice = 0;

    if (presentUser) {
      if (side === "BUY") {
        liquidationPrice = averagePrice * LIQUIDATION_PERCENTAGE;
      } else {
        liquidationPrice =
          averagePrice + (averagePrice - averagePrice * LIQUIDATION_PERCENTAGE);
      }
    } else {
      if (side === "BUY") {
        liquidationPrice =
          averagePrice + (averagePrice - averagePrice * LIQUIDATION_PERCENTAGE);
      } else {
        liquidationPrice = averagePrice * LIQUIDATION_PERCENTAGE;
      }
    }

    let currentType: postionType;

    if (presentUser) {
      currentType = side === "BUY" ? "LONG" : "SHORT";
    } else {
      currentType = side === "BUY" ? "SHORT" : "LONG";
    }

    if (!position) {
      // create position
      this.createPosition({
        averagePrice,
        liquidationPrice,
        margin,
        market: "AXIS",
        qty: availableQty,
        type: currentType,
        userId,
        orderId,
        pnl: 0,
        isProfit: false,
      });
    } else {
      if (position.type === currentType) {
        this.deletePosition(userId);
        this.createPosition({
          averagePrice,
          liquidationPrice,
          margin,
          market: "AXIS",
          qty: position.qty + availableQty,
          type: position.type,
          userId,
          orderId,
          pnl: position.pnl,
          isProfit: false,
        });
      } else {
        // if user already had 4 long and done a 4 short then delete the position

        if (position.qty === availableQty) {
          this.deletePosition(userId);
        } else if (position.qty > availableQty) {
          this.deletePosition(userId);
          this.createPosition({
            averagePrice,
            liquidationPrice,
            margin,
            market: "AXIS",
            qty: position.qty - availableQty,
            type: position.type,
            userId,
            orderId,
            pnl: position.pnl,
            isProfit: false,
          });
        } else {
          this.deletePosition(userId);
          this.createPosition({
            averagePrice,
            liquidationPrice,
            margin,
            market: "AXIS",
            qty: availableQty - position.qty,
            type: currentType,
            userId,
            orderId,
            pnl: 0,
            isProfit: false,
          });
        }
      }
    }
  };

  beforeOrder = (parsedResponse: RedisQueueData): BeforeOrderResponse => {
    if (parsedResponse.type !== "create_order")
      return {
        clientId: parsedResponse.clientId,
        ok: false,
        type: "ERROR",
      };

    const {
      side,
      symbol,
      type,
      userId,
      price,
      qty,
      // market
    } = parsedResponse.data;

    if (type === "LIMIT") {
      // for limit we need both price and qty (conceptual)
      if (price === undefined || qty === undefined) {
        return {
          clientId: parsedResponse.clientId,
          ok: false,
          error: "Price and quantity both should be defined.",
          type: "ERROR",
        };
      }
    } else if (type === "MARKET") {
      // for market any one value is able to find the other one thats why one value should be defined
      if (price === undefined && qty === undefined) {
        return {
          clientId: parsedResponse.clientId,
          ok: false,
          error: "Price and quantity both should be defined.",
          type: "ERROR",
        };
      }
    }

    // one time more just for making TS happy.
    if (price === undefined || qty === undefined) {
      return {
        clientId: parsedResponse.clientId,
        ok: false,
        error: "Price and quantity both should be defined.",
        type: "ERROR",
      };
    }

    // fn for checking does user have balance
    const isUserHaveBalance = this.gettingAndLockingUserBalance(
      userId,
      price,
      qty,
      side,
    );

    if (!isUserHaveBalance) {
      return {
        clientId: parsedResponse.clientId,
        ok: false,
        error: "Insufficient balance.",
        type: "ERROR",
      };
    }

    // finding available price from the orderbook
    const availablePrice = engineStore.checkAvailablePriceInOrderBook(
      price,
      "AXIS",
      side === "BUY" ? "asks" : "bids",
    );

    // if price is not available and type is market, means the user want on the spot execution, so will cancel the order
    if (!availablePrice && type === "MARKET") {
      // reset lock
      this.refreshLocks(userId);

      return {
        clientId: parsedResponse.clientId,
        ok: false,
        error: "available price not found",
        type: "ERROR",
      };
    }

    // here the type will be LIMI, so we will add it in the orderBook
    if (!availablePrice) {
      this.addNewAsksOrBidsInOrderBook(
        side === "SELL" ? "asks" : "bids",
        price,
        userId,
        "AXIS",
        qty,
        parsedResponse.data.orderId,
      );

      const existing = this.getOrder(parsedResponse.data.orderId, userId);
      const order: Order = existing ?? {
        id: parsedResponse.data.orderId,
        userId,
        status: "OPEN",
        market: "AXIS",
        side,
        type,
        price,
        qty,
        filledQty: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      if (existing) existing.price = price;
      else this.createOrder(order);

      this.pushOrderAndFillToQueue(order, [], []);
      this.sendOrderbook()

      return {
        clientId: parsedResponse.clientId,
        ok: true,
        data: {
          message: "Order added in the order book",
          data: {
            status: "OPEN",
            filledQty: 0,
            averagePrice: null,
            fills: [],
          },
        },
        type: "ORDER_IN_ORDERBOOK",
      };
    }

    // returning the avilable qty for the further processing
    return {
      clientId: parsedResponse.clientId,
      ok: true,
      data: {
        message: "available price found",
        data: availablePrice,
      },
      type: "AVAILABLE_PRICE",
    };
  };

  getLastTradingPrice() {
    // return this.ORDERBOOK["AXIS"].lastTradedPrice
    return this.USERORDERBOOK["AXIS"].lastTradedPrice;
  }

  getUserInvolvedInSwap = (
    orderBookKey: number,
    totalQuantity: number,
    side: orderSide,
  ) => {
    let startQty = 0;
    const users: UserInOrderBook[] = [];

    const orderBook =
      this.USERORDERBOOK["AXIS"][side === "BUY" ? "asks" : "bids"][
        orderBookKey
      ]!;



    for (const val of orderBook.users) {
      if (startQty >= totalQuantity) break;
      startQty += val.qty;
      users.push(val);
    }

    return users;
  };

  backupData = () => {
    fs.writeFileSync("./orderbook.json", JSON.stringify(this.USERORDERBOOK));
    fs.writeFileSync("./balances.json", JSON.stringify(this.BALANCES));
    fs.writeFileSync("./orders.json", JSON.stringify(this.ORDERS));
    fs.writeFileSync("./fills.json", JSON.stringify(this.FILLS));
    fs.writeFileSync("./positions.json", JSON.stringify(this.POSITIONS));
    fs.writeFileSync("./positions-maps.json", JSON.stringify(this.POSITIONS_MAPS));
  };

  readBackupData = () => {
    try {
      const USERORDERBOOK = JSON.parse(
        fs.readFileSync("./orderbook.json").toString(),
      );
      const BALANCES = JSON.parse(
        fs.readFileSync("./balances.json").toString(),
      );
      const ORDERS = JSON.parse(
        fs.readFileSync("./orders.json").toString(),
      );
      const FILLS = JSON.parse(
        fs.readFileSync("./fills.json").toString(),
      );
      const POSITIONS = JSON.parse(
        fs.readFileSync("./positions.json").toString(),
      );
      const POSITIONS_MAPS = JSON.parse(
        fs.readFileSync("./positions-maps.json").toString(),
      );

      return { USERORDERBOOK, BALANCES, ORDERS, FILLS, POSITIONS, POSITIONS_MAPS };
    } catch {
      return {
        USERORDERBOOK: {
          AXIS: { bids: {}, asks: {}, lastTradedPrice: 0 },
          TATA: { bids: {}, asks: {}, lastTradedPrice: 0 },
        },
        BALANCES: {},
        ORDERS: [],
        FILLS: [],
        POSITIONS: [],
        POSITIONS_MAPS: {
          LONG: {},
          SHORT: {},
        }
      };
    }
  };

  testfn = () => {
    return null;
  };

  getTrades = () => {
    // Report each trade once, from the incoming order's side.
    const takers = new Set(this.FILLS.map(fill => fill.takerOrderId));
    return this.ORDERS.filter(order => takers.has(order.id));
  }
}

export const engineStore = EngineStore.getInstance();
