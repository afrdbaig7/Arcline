import type {
  EngineResponse,
  RedisQueueData,
  OrderBookKey,
} from "@repo/common/common";
import { SpotEngine, OrderError } from "./spot";

export function execute(
  engine: SpotEngine,
  cmd: RedisQueueData,
): EngineResponse {
  const ok = (data: unknown, message = "OK") => ({
    ok: true,
    clientId: cmd.clientId,
    data: { data, message },
  });
  try {
    switch (cmd.type) {
      case "preview_order":
        return ok(engine.preview(cmd.data), "Indicative execution");
      case "create_order": {
        const receipt = engine.submit(cmd.data);
        return ok(
          receipt,
          "Order " + receipt.status.toLowerCase().replaceAll("_", " "),
        );
      }
      case "cancel_order":
        return ok(
          engine.cancel(cmd.data.userId, cmd.data.orderId),
          "Order cancelled",
        );
      case "get_order":
        return ok(engine.order(cmd.data.userId, cmd.data.orderId));
      case "get_orders":
        return ok(engine.orders(cmd.data.userId, cmd.data.open));
      case "get_fills":
        return ok(engine.fills(cmd.data.userId));
      case "get_trades":
        return ok(engine.trades(cmd.data.market, cmd.data.limit));
      case "get_depth":
        return ok(engine.depth(cmd.data.symbol.split("-")[1] as OrderBookKey));
      case "get_performance":
        return ok(engine.performance(cmd.data.userId));
      case "get_account": {
        const { userId } = cmd.data;
        return ok({
          balances: engine.balance(userId),
          orders: engine.orders(userId),
          fills: engine.fills(userId),
        });
      }
      case "get_user_balance":
        return ok(engine.balance(cmd.data.userId));
      case "add_user_balance":
        engine.deposit(cmd.data.userId, cmd.data.amount);
        return ok(true, "Virtual funds added");
    }
  } catch (e) {
    if (e instanceof OrderError)
      return {
        clientId: cmd.clientId,
        ok: false,
        error: e.message,
        status: e.status,
      };
    throw e;
  }
}
