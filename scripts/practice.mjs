import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";

async function request(path, body, token) {
  const response = await fetch("http://127.0.0.1:4000/" + path, {
    method: body ? "POST" : "GET",
    body: JSON.stringify(body),
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok)
    throw Error(
      "Practice setup failed at " + path + " (" + response.status + ")",
    );
  return response.json();
}

async function participant() {
  const account = {
    email: "practice-" + randomUUID() + "@example.invalid",
    password: randomUUID(),
  };
  await request("signup", account);
  const { token } = await request("signin", account);
  const { profile } = await request("profile", undefined, token);
  if (!/^[a-f0-9-]{36}$/i.test(profile.id))
    throw Error("Unexpected practice account");
  await request("balance", { amount: 200000 }, token);
  return {
    id: profile.id,
    order: (side, price, qty) =>
      request(
        "order",
        { side, price, qty, market: "SPOT", type: "LIMIT", symbol: "INR/AXIS" },
        token,
      ),
  };
}

// Only called by the local launcher before the site opens. Never cross a user's order.
export async function seedPractice(work, psql, password) {
  const marker = join(work, "practice-v1");
  if (existsSync(marker)) return;
  await wait(600);
  const book = (await request("depth/INR-AXIS")).orderbookToSend;
  if (book.asks.length || book.bids.length || book.lastTradedPrice) return;
  const buyer = await participant(),
    seller = await participant();
  const prices = [
    152, 155, 154, 158, 157, 154, 151, 153, 157, 162, 159, 161, 164, 168, 165,
    162, 166, 169, 167, 171, 174, 170, 168, 165, 169, 173, 177, 175, 171, 174,
    178, 180,
  ];
  for (const [index, price] of prices.entries()) {
    const qty = 1 + (index % 4);
    const bids = () => buyer.order("BUY", price, qty);
    const asks = () => seller.order("SELL", price, qty);
    if (index % 2) {
      await bids();
      await asks();
    } else {
      await asks();
      await bids();
    }
  }
  for (const [i, qty] of [90, 48, 72, 115, 36, 84, 64].entries()) {
    await buyer.order("BUY", 179 - i, qty);
    await seller.order("SELL", 181 + i, qty + 6);
  }
  // Spread only these two synthetic participants' fills over earlier hourly buckets.
  const sql = (query) =>
    execFileSync(
      psql,
      [
        "-X",
        "-At",
        "-v",
        "ON_ERROR_STOP=1",
        "-h",
        "127.0.0.1",
        "-p",
        "15432",
        "-U",
        "cex",
        "-d",
        "postgres",
        "-c",
        query,
      ],
      {
        env: { ...process.env, PGPASSWORD: password },
        encoding: "utf8",
        windowsHide: true,
      },
    ).trim();
  const ids = "'" + buyer.id + "','" + seller.id + "'";
  const filter = '"makerId" IN (' + ids + ') AND "takerId" IN (' + ids + ")";
  for (let i = 0; i < 20; i++) {
    await wait(500);
    if (
      Number(sql('SELECT count(*) FROM "Fill" WHERE ' + filter)) ===
      prices.length
    )
      break;
  }
  sql(`WITH samples AS (SELECT id,row_number() OVER (ORDER BY "createdAt",id) AS n FROM "Fill" WHERE ${filter})
    UPDATE "Fill" f SET "createdAt" = date_trunc('hour',now() AT TIME ZONE 'UTC') - ((${prices.length}-samples.n)/2+1)*interval '1 hour' + (1-samples.n%2)*interval '30 minutes'
    FROM samples WHERE f.id=samples.id`);
  await wait(5100);
  writeFileSync(marker, "Practice liquidity initialized\n");
  console.log("Practice orders ready on INR/AXIS");
}
