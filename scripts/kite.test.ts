import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { GET } from "../apps/client/src/app/api/kite/route";
import { runDemo } from "../apps/client/src/kite/bridge";
import { sampleViews } from "../apps/client/src/kite/catalog";
import { cexQuote } from "../apps/client/src/kite/cex";

function get(view: string, token?: string, format = "json") {
  return GET(
    new Request(`http://localhost/api/kite?view=${view}&format=${format}`, {
      headers: token ? { Authorization: "Bearer " + token } : {},
    }),
  );
}

describe("native Kite sample responses", () => {
  for (const view of sampleViews) {
    test(view + " matches the upstream CLI in both formats", async () => {
      const fixture = "apps/kite-cli/tests/fixtures/cli-output/";
      const expected = await Bun.file(fixture + view + ".stdout").text();
      const expectedJSON = await Bun.file(
        fixture + "json-" + view + ".stdout",
      ).json();
      expect((await runDemo(view)).replaceAll("\r\n", "\n")).toBe(
        expected.replaceAll("\r\n", "\n").trimEnd(),
      );
      expect(JSON.parse(await runDemo(view, true))).toEqual(expectedJSON);
    });
  }

  test("only accepts listed read commands and output formats", async () => {
    for (const view of [
      "",
      "__proto__",
      "toString",
      "orders place",
      "quote --help",
      "auth",
    ]) {
      expect((await get(view)).status).toBe(400);
    }
    expect((await get("quote", undefined, "--confirm")).status).toBe(400);
  });
});

describe("CEX account adapter", () => {
  const oldBase = process.env.CEX_HTTP_URL;
  const backend = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      const token = request.headers.get("authorization");
      if (path === "/depth/INR-AXIS" && !token) {
        return Response.json({
          orderbookToSend: {
            bids: [{ price: 82, qty: 3 }],
            asks: [{ price: 85, qty: 2 }],
            lastTradedPrice: 83,
          },
        });
      }
      if (token !== "Bearer buyer" && token !== "Bearer seller")
        return new Response(null, { status: 401 });
      const buyer = token === "Bearer buyer";
      const id = buyer ? "A" : "B";
      if (path === "/profile") return Response.json({ profile: { id } });
      if (path === "/balance")
        return Response.json({
          data: { INR: { total: buyer ? 300 : 500, locked: 50 } },
        });
      if (path === "/orders")
        return Response.json({
          data: [
            {
              id: id + "23",
              userId: id,
              status: "FILLED",
              price: 83,
              side: buyer ? "BUY" : "SELL",
              type: "LIMIT",
              market: "AXIS",
              qty: 2,
              filledQty: 2,
              createdAt: "2026-01-01T07:00:00Z",
            },
          ],
        });
      if (path === "/fills")
        return Response.json({
          data: [
            {
              id: "abc",
              makerId: "A",
              takerId: "B",
              makerOrderId: "A23",
              takerOrderId: "B23",
              side: "SELL",
              price: 83,
              filledQty: 2,
              asset: "AXIS",
              createdAt: "2026-01-01T07:01:00Z",
            },
          ],
        });
      return new Response(null, { status: 404 });
    },
  });

  beforeAll(() => {
    process.env.CEX_HTTP_URL = backend.url.href;
  });
  afterAll(() => {
    backend.stop(true);
    if (oldBase === undefined) delete process.env.CEX_HTTP_URL;
    else process.env.CEX_HTTP_URL = oldBase;
  });

  async function data(view: string, user?: string) {
    const res = await get(view, user);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    return JSON.parse(body.output);
  }

  test("aggregates all quantities before choosing best five levels", () => {
    const levels = [2, 1, 5, 3, 6, 4].map((price) => ({ price, qty: price }));
    const quote = cexQuote({ bids: levels, asks: levels, lastTradedPrice: 4 })[
      "CEX:AXIS"
    ];
    expect(quote.buy_quantity).toBe(21);
    expect(quote.sell_quantity).toBe(21);
    expect(quote.depth.buy.map((l) => l.price)).toEqual([6, 5, 4, 3, 2]);
    expect(quote.depth.sell.map((l) => l.price)).toEqual([1, 2, 3, 4, 5]);
  });

  test("delivers public CEX depth through Kite without sending account credentials", async () => {
    const quote = (await data("cex", "buyer"))["CEX:AXIS"];
    expect(quote.last_price).toBe(83);
    expect(quote.depth.buy).toEqual([{ price: 82, quantity: 3 }]);
    expect(quote.depth.sell).toEqual([{ price: 85, quantity: 2 }]);
    expect(await runDemo("cex")).toContain("CEX:AXIS");
  });

  test("rejects missing and expired CEX logins", async () => {
    for (const view of ["cex-funds", "cex-orders", "cex-fills"]) {
      expect((await get(view)).status).toBe(401);
      expect((await get(view, "expired")).status).toBe(401);
    }
  });

  test("does not share data across simultaneous account requests", async () => {
    const [buyer, seller] = await Promise.all([
      data("cex-funds", "buyer"),
      data("cex-funds", "seller"),
    ]);
    expect(buyer.net).toBe(250);
    expect(seller.net).toBe(450);
    expect(buyer.utilised.debits).toBe(50);
    expect(await runDemo("cex-funds", false, "Bearer buyer")).toContain(
      "250.00",
    );
  });

  test("shows each side its own CEX order and fill, in IST", async () => {
    for (const [user, order_id, transaction_type] of [
      ["buyer", "A23", "BUY"],
      ["seller", "B23", "SELL"],
    ]) {
      const [order] = await data("cex-orders", user);
      const [fill] = await data("cex-fills", user);
      expect(order).toMatchObject({
        order_id,
        transaction_type,
        status: "COMPLETE",
        order_timestamp: "2026-01-01 12:30:00",
      });
      expect(fill).toMatchObject({
        order_id,
        transaction_type,
        quantity: 2,
        average_price: 83,
        fill_timestamp: "2026-01-01 12:31:00",
      });
      expect(order.userId).toBeUndefined();
      expect(fill.makerId).toBeUndefined();
      expect(fill.takerId).toBeUndefined();
    }
  });
});
