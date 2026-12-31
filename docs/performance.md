# Measuring Arcline

With eight local HTTP requests in flight, the exchange confirmed **460.6 orders per second** in Phase 3, up from 128.5 in Phase 2. The p95 response time fell by 72.5%. With a single request in flight, median latency stayed close to 15.6 ms. The biggest improvement shows up when the engine has work waiting in its queue.

![Arcline dashboard comparing HTTP throughput and latency on the same local machine](benchmarks/overview.png)

## Reproduce the comparison

From the repository root, run `bun run bench:report --recorded` and open `.local/bench/report.html` in a browser. The standalone HTML contains all the measurements. Switch between HTTP and engine results, inspect p50, p95 or p99, or export the 84 individual trial rows as CSV. The recorded report only needs Node and Bun.

For fresh measurements, follow the [local prerequisites](../README.md#start-locally), close other heavy workloads and run these steps in order.

```sh
bun install --frozen-lockfile
bun run db:generate
bun run bench
bun run bench:exchange
bun run bench:report
```

The final command compares your new `.local/bench/engine.json` and `exchange.json` with the recorded Phase 2 results. It checks workloads, counts and checksums before writing the report. Results across different machines are useful for inspection, but a fair comparison requires the same hardware and software. These commands leave the recorded data untouched.

The exchange benchmark uses a disposable PostgreSQL cluster, Redis, the actual engine, API and WebSocket server, and two new accounts. Leave ports 13000, 14000, 18080, 25432 and 26379 free. No live account credentials or external exchange connection are needed. The launcher applies migrations, runs the benchmark and shuts down its own services. Run `bun run test:exchange` separately because it uses the same ports.

| Recorded trials | Phase 2 | Phase 3 |
| --- | --- | --- |
| Local HTTP, PostgreSQL and WebSocket | [exchange.json](benchmarks/phase2/exchange.json) | [exchange.json](benchmarks/phase3/exchange.json) |
| In-memory matching | [engine.json](benchmarks/phase2/engine.json) | [engine.json](benchmarks/phase3/engine.json) |

## What an order confirmation costs

The [exchange driver](../scripts/bench/exchange.mjs) measures each request through HTTP response decoding. The path includes authentication, Redis dispatch, matching and the PostgreSQL commit. Each order has a unique idempotency key. A resting sell counts as a confirmed order even while it waits for a buyer.

| Requests in flight | Orders/s, before → after | p50 ms | p95 ms | p99 ms |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 64.0 → 69.2 | 15.62 → 15.61 | 24.25 → 17.28 | 29.92 → 19.40 |
| 8 | 128.5 → 460.6 | 57.65 → 16.92 | 81.83 → 22.50 | 87.58 → 25.11 |

After 16 warm-up sells and 16 buys, each trial posts one-unit AXIS limit sells at ₹10.00 to ₹10.07, then submits the same number of market buys. A serial trial uses 64 of each. A concurrent trial uses 160 of each with up to eight outstanding requests. A worker sends its next request after the previous response arrives, so the load falls when responses slow down. This setup measures performance with a bounded number of clients.

Both runs reconciled **1,376 orders, 688 fills and 2,758 ledger transfers** including warm-up and opening balances. The driver checks every receipt, total consideration, remaining holdings, released reservations, final depth and candle volume. The separate hourly candle workload makes 60 reads per trial after all fills. Its p95 fell from 23.83 ms to 16.58 ms.

Two WebSocket clients subscribed to AXIS and TATA respectively. AXIS received 1,376 depth messages in both runs. TATA received 1,376 unrelated messages in Phase 2 and zero in Phase 3. The combined depth payload fell from 398,455 to 302,135 bytes, about 24%. This counts application payloads and excludes transport overhead. Both benchmark clients leave optional account notifications disabled.

## Isolating matching costs

The [engine benchmark](../scripts/bench/engine.mjs) calls `SpotEngine` directly with a fixed clock and deterministic IDs. These rates exclude the HTTP, Redis, journal and database work that contributes to order confirmation time. One match-and-refill cycle submits **two** orders, a one-unit market buy and a new sell to keep book size steady.

| Operation | Phase 2 operations/s | Phase 3 operations/s |
| --- | ---: | ---: |
| Match and refill, 128 asks | 30,618 | 112,287 |
| Match and refill, 4,096 asks | 913 | 107,323 |
| Match and refill, 128 asks plus 4,096 dormant stops | 10,177 | 142,064 |
| Sweep 16 makers | 1,398 | 34,131 |
| Place and cancel a limit | 7,332 | 445,794 |
| Read 128 price levels | 5,516 | 240,262 |
| Read one maker's open orders | 7,704 | 337,546 |

Each trial starts with a fresh book of one-unit asks from 32 makers. The default has 4,096 orders at 128 prices and 1,600 timed operations. Sweeps start at 1,024 prices and consume 16 makers per request for 224 requests without replenishment. Setup, warm-up and final checks occur outside timed intervals.

## What changed

- **Order book.** The [price index](../apps/engine/book.ts) sorts distinct prices and keeps orders in arrival order at each price. Matching visits the levels it needs. Each level tracks visible quantity, replenished iceberg slices rejoin at the back, and a separate trigger index skips dormant stops.
- **Durable writes.** The [PostgreSQL function](../packages/db/prisma/migrations/20261230000400_exchange_fast_path/migration.sql) applies the journal, sequence check, ledger, orders and fills in one call per accepted command. Retry lookup stays separate. The [Redis consumer](../packages/redis/index.ts) reads up to 32 available messages at once, processes them sequentially and groups each reply, publication and acknowledgement after the commit.
- **Reads.** The engine indexes account orders, account fills and market trades. Authenticated `GET /account` returns balances, orders and fills from one engine read. `GET /trades?market=AXIS&limit=1` loads the latest trade. The optional limit accepts 1 through 1,000. Omitting it preserves the complete market history. PostgreSQL computes [candles](../apps/http/routes/get-klines.ts) with a deterministic tie-breaker.
- **Live desk.** The WebSocket server only sends depth for the subscribed market. A slow client can skip intermediate snapshots. The desk renders the latest book once per animation frame and groups background reads over 200 ms. It opts into account refresh hints for changes in the other market because the two markets share INR.

## Checks and limits

Run `bun run test` for matching and WebSocket regressions and `bun run test:exchange` for end-to-end and [failure recovery tests](recovery.md). CI also runs `bun run bench --quick` and `bun run bench:exchange --quick`. Those smaller runs check correctness and write separate `*-quick.json` files. Wall-clock speed varies on shared runners, so CI has no timing threshold.

An additional [comparison script](../scripts/bench/parity.mjs) can run against a trusted local copy of Phase 2. Pass the directory containing the previous `spot.ts` and `ledger.ts` modules, for example `bun run bench:parity ../Arcline-phase2/apps/engine`. It imports that code and runs both engines on identical inputs. The recorded check matched across 5,000 commands, including 747 rejections, 643 cancellations, 2,805 fills and 20 snapshot restores.

The recorded runs used Windows x64, an Intel Core i5-12500H, Bun 1.3.9, Node 24.18.0, PostgreSQL 18.4 and Redis 8.12.2. The repository pins Bun 1.3.11 for CI. Each result is the median of three warmed trials. The [statistics code](../scripts/bench/metrics.mjs) divides the completed operation count by elapsed wall time and computes nearest-rank latency percentiles per trial. Short microbenchmarks are sensitive to timer overhead, just-in-time compilation and garbage collection.

These measurements cover a single local engine and short runs. They do not establish sustained production capacity, remote network latency or failover performance. Adding or deleting a distinct price can still move other prices in the sorted array. Retained history consumes memory, and full startup replay grows with the journal.
