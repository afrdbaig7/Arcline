import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";

async function request(port, path, body, token) {
  const response = await fetch("http://127.0.0.1:" + port + "/" + path, {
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

async function participant(port, asset) {
  const account = {
    email: "practice-" + randomUUID() + "@example.invalid",
    password: randomUUID(),
  };
  await request(port, "signup", account);
  const { token } = await request(port, "signin", account);
  const { profile } = await request(port, "profile", undefined, token);
  if (!/^[a-f0-9-]{36}$/i.test(profile.id))
    throw Error("Unexpected practice account");
  await request(port, "balance", { amount: 200000 }, token);
  return {
    id: profile.id,
    order: (side, price, qty) =>
      request(
        port,
        "order",
        {
          side,
          price,
          qty,
          market: "SPOT",
          type: "LIMIT",
          symbol: "INR/" + asset,
        },
        token,
      ),
  };
}

// Only called by the local launcher before the site opens. Never cross a user's order.
export async function seedPractice(
  work,
  psql,
  password,
  ports,
  role = "arcline",
) {
  await seedMarket(work, psql, password, ports, "AXIS", role);
  await seedMarket(work, psql, password, ports, "TATA", role);
}
async function seedMarket(work, psql, password, ports, asset, role) {
  const port = ports.api;
  const marker = join(
    work,
    asset === "AXIS" ? "practice-v1" : "practice-tata-v1",
  );
  if (existsSync(marker)) return;
  await wait(600);
  const book = (await request(port, "depth/INR-" + asset)).orderbookToSend;
  if (book.asks.length || book.bids.length || book.lastTradedPrice) return;
  const buyer = await participant(port, asset),
    seller = await participant(port, asset);
  const prices =
    asset === "TATA"
      ? [
          76.4, 75.8, 76, 77.25, 76.5, 75, 77.4, 78.5, 76.2, 75.75, 74.8, 76.6,
          75.1, 74, 75, 75.55, 76.4, 77, 77.75, 76, 77.1, 78.5, 79.1, 80, 79.65,
          79.2, 80.8, 79.9, 81, 80, 79.4, 80.15,
        ]
      : [
          152, 155, 154, 158, 157, 154, 151, 153, 157, 162, 159, 161, 164, 168,
          165, 162, 166, 169, 167, 171, 174, 170, 168, 165, 169, 173, 177, 175,
          171, 174, 178, 180,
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
    await buyer.order(
      "BUY",
      asset === "AXIS" ? 179 - i : (8010 - i * 5) / 100,
      qty,
    );
    await seller.order(
      "SELL",
      asset === "AXIS" ? 181 + i : (8020 + i * 5) / 100,
      qty + 6,
    );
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
        String(ports.pg),
        "-U",
        role,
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
  sql(`WITH samples AS (SELECT id,row_number() OVER (ORDER BY "createdAt","sequence") AS n FROM "Fill" WHERE ${filter})
    UPDATE "Fill" f SET "chartTime" = date_trunc('hour',now() AT TIME ZONE 'UTC') - ((${prices.length}-samples.n)/2+1)*interval '1 hour' + (1-samples.n%2)*interval '30 minutes'
    FROM samples WHERE f.id=samples.id`);
  writeFileSync(marker, "Practice liquidity initialized\n");
  console.log("Practice orders ready on INR/" + asset);
}
