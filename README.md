# Arcline

**A paper trading platform by [afrdbaig7](https://github.com/afrdbaig7)**

I wanted a place to try a trade and see exactly what happens on the other side of the order book. Arcline lets you start with virtual funds, place a limit order, and follow the fill from the chart to your account. Open Arc Console to inspect the same market from a terminal.

[Quick start](#start-locally) · [Trading desk](apps/client/README.md) · [Monitoring](#monitoring) · [Performance](#performance) · [Architecture](#architecture)

![Arcline](apps/client/public/arcline-bull.png)

## Start locally

Use Node.js 22.12 or newer, Bun 1.3.11, PostgreSQL 15 or newer with its command-line tools, and `tar`. Set `PGBIN` to your PostgreSQL bin directory if its tools are outside PATH and the usual Windows installation location. Windows x64 gets a portable Redis automatically. On other systems install Redis with `redis-server` on PATH. Set `REDIS_SERVER` to use a particular executable.

```sh
bun install --frozen-lockfile
bun run local
```

The first start builds the website and downloads checksum-verified binaries into `.local/`. Internet access is needed for the downloads and Next.js fonts. Later starts reuse the build. After changing the web code, stop the demo, run `bun run build`, then `bun run local`.

- Open [Arcline](http://localhost:3000) and choose Bull or Bear to control the animated scene. The pause button stops autoplay. The scene also respects your device’s reduced motion preference.
- [Instant practice](http://localhost:3000/#practice) starts with ₹1,00,000 and 1,000 AXIS. Move the slider to preview a buy or sell against the latest depth snapshot. Each practice trade changes only this temporary wallet. Reset the wallet or reload the page to start over.
- Register a demo account for the [trading desk](http://localhost:3000/trade/INR-AXIS). Click an ask to prepare a limit buy or a bid to prepare a limit sell. Review the price and quantity before submitting. Toggle between candlestick and area charts, or expand the chart and press Escape to return.
- Use **Ledger** on the trading desk to inspect cash, inventory, order holds and releases for both markets.
- Use Ctrl+K or ⌘K to find a page from the home, desk or console header. Use the arrow keys and Enter to open a result.
- Review [portfolio analytics and strategy comparisons](docs/portfolio.md) in the Portfolio tab.
- Open [Arc Console](http://localhost:3000/console) to trade in a sandbox or inspect your paper account. Try [Market simulation](docs/simulation.md) for seeded scenarios and adjustable liquidity.
- The [legacy console](http://localhost:3000/kite) remains available for sample responses.
- Stop all demo services with Ctrl+C or `bun run local:stop` in a second terminal.

The launcher binds the website, API and WebSocket server to loopback on ports 3000, 4000 and 8080. It creates separate PostgreSQL and Redis instances on 15432 and 16379, applies the committed migrations, and keeps the database, secrets and any earlier engine snapshots in `.local/demo/`. Keep that folder private. For each empty market, the launcher seeds two synthetic counterparties, 32 sample trades across 16 hourly candles and seven bid and ask levels. Existing books are skipped. New demo accounts get ₹1,00,000, 1,000 AXIS and 1,000 TATA. Deposit adds more virtual cash. Buy one unit at the lowest ask or sell one at the highest bid using a limit order. Orders are finite.

## Arc Console and the native CLI

```sh
bun run arc --help
bun run kite
```

The second command launches Kite's full terminal UI. It handles Zerodha sign-in and uses Kite's own configuration. **Trading in the native terminal can place real brokerage orders.** No Zerodha login is needed for the CEX website. Browser requests use a fixed list of read-only commands. CEX orders stay on the CEX engine.

| Command | Purpose |
| --- | --- |
| `bun run kite <arguments>` | Forward arguments to Zerodha’s release binary, including `auth login`, `portfolio holdings` and `market quote NSE:INFY` |
| `bun run kite:demo quote` | Run the sample quote in your shell. Other sample views are `orders`, `positions`, `holdings` and `margins`. |
| `bun run kite:demo cex --json` | Query the running CEX engine through Kite without a broker session |
| `bun run kite:demo cex-orders` | Read CEX orders if a CEX session token is already set in the shell as `CEX_TOKEN`. The other private views are `cex-fills` and `cex-funds`. |
| `bun run kite:build` | Compile the included Rust source with Cargo and the pinned rustup toolchain |
| `bun run kite:source --help` | Run the local Rust debug build |
| `bun run test` | Run execution regressions, seeded randomized checks and terminal integration tests |
| `bun run test:exchange` | Start an isolated exchange and check both markets, concurrent retries, the WebSocket feed, settlement, Arc Console and database candles |
| `bun run kite:test` | Run the original Rust suite with its bundled fixtures |

The normal launcher installs Kite 0.3.2 from [Zerodha’s release](https://github.com/zerodha/kite-cli/releases/tag/v0.3.2). Its release configuration includes defaults for interactive sign-in. Custom source builds need their own configuration as explained in [Kite development](apps/kite-cli/CONTRIBUTING.md). See the [terminal guide](apps/kite-cli/docs/guide/tui.md) and [CLI reference](apps/kite-cli/docs/CLI_REFERENCE.md).

## How Arc Console works

The web client uses `/api/kite` and the shell uses `scripts/kite-demo.ts`. Both call the same [adapter](apps/client/src/kite/bridge.ts). It supplies one response at a time to the native Kite process through a temporary authenticated loopback server. CEX session tokens are used only for CEX requests. The child process receives a one-time demo token. Private output is never shared between requests. Kite uses a dash for unavailable fields such as the previous close and order counts.

## Matching and settlement

The engine processes one command at a time. The best price wins, then the oldest order at that price. Trades execute at the resting order’s price. Each account sees its own side, order ID, filled units and maker or taker role. Limit prices and average execution prices stay separate.

- Prices have up to two decimal places. Quantities are whole units. The engine settles INR in integer paise and PostgreSQL stores prices as decimals.
- A quantity-based market order fills completely or is rejected by default. Choose **Immediate or cancel** to allow a partial fill. Cash buys spend up to a cap. Cash sells target at least the requested proceeds.
- Limit orders reserve only the remaining units or their limit value. The desk supports good till cancelled, immediate or cancel, fill or kill and post only. Replacing a standard limit order loses queue priority. If the replacement fails, the original order stays in place.
- **Stop-loss** queues a market order. **Stop-limit** queues a limit order. A buy triggers at or above its threshold and a sell at or below, based on executed prices. A sell reserves units, a stop-limit buy reserves its limit value and a stop-market buy checks available cash at activation. An unfillable stop-market cancels.
- **Iceberg** reserves the whole order and displays one slice at a time. A refreshed slice joins the end of its price level. Each order supports up to 1,000 slices.
- A match against your own order rejects the incoming order before it changes any balances. Cancel an open order from **Orders** to release its remaining reservation.

### Reproduce a multi-price fill

On an empty market, post sells for two units at ₹181 and three at ₹182 from one account. Buy five units at a limit of ₹182 from a second account. Both accounts should show two fills, a total of ₹908 and an average price of ₹181.60. The buyer’s original limit stays at ₹182.

For API clients, reuse the same `Idempotency-Key` header and request body after a timeout on `POST /order`, `PATCH /order/:orderId`, `DELETE /order/:orderId` or `POST /balance`. A replay returns the original accepted receipt. A different order under that account and key returns HTTP 409. Use `GET /order/:orderId` for current status. Order options include `timeInForce` (GTC, IOC, FOK, POST_ONLY), `triggerPrice` for a stop and `displayQty` for an iceberg.

### Verification and recovery

Run `bun run lint`, `bun run typecheck`, `bun run test`, `bun run build` and `bun run test:exchange`. [GitHub Actions](.github/workflows/ci.yml) runs these checks on pull requests and pushes to main. The temporary stack uses ports 13000, 14000, 18080, 25432 and 26379 and removes its own test data on exit.

PostgreSQL stores the append-only journal, double-entry ledger, orders, fills and retry receipts. The engine calls `arcline_commit` to persist a command and its effects together, then confirms the write after the transaction commits. On startup it replays accepted commands, restores price-time priority and checks the resulting balances and orders. Redis delivers requests and live updates. The database worker runs independent reconciliation every minute.

With the demo running, use `bun run replay --local` to rebuild the book in memory or `bun run reconcile --local` to compare it with the stored orders and fills. Both commands are read-only. The exchange test also interrupts the engine, PostgreSQL and Redis on a disposable cluster. See [recovery and reconciliation](docs/recovery.md) for upgrade instructions, expected test results and limitations.

Use a single matching process. Keep PostgreSQL backups. Full replay time grows with history. Arcline is for paper trading only.

## Monitoring

Open [Status](http://localhost:3000/status) to check six services, inspect the last minute of orders and fills, and compare queue depth with processing latency. To follow one order through submission, execution and settlement, select its status under **Orders** on the trading desk.

The API exposes `/health/live`, `/health/ready`, `/status` and `/metrics`. The [monitoring guide](docs/monitoring.md) covers the optional Prometheus, Grafana and Jaeger stack, OpenTelemetry trace IDs, reconciliation alerts and a local failure drill.

![Live system health](docs/monitoring/status.png)

## Performance

On a local Windows machine with eight requests in flight, the exchange confirmed **460.6 orders/s** compared with 128.5 before the changes. The p95 response time fell from 81.83 ms to 22.50 ms. With one request in flight, throughput rose from 64.0 to 69.2 orders/s. Both runs reconciled 1,376 orders, 688 fills and 2,758 ledger transfers.

Run `bun run bench:report --recorded` and open `.local/bench/report.html` to compare throughput and latency or export the trials. The [benchmark guide](docs/performance.md) includes the [recorded results](docs/benchmarks/), workloads, hardware and limits of these short local measurements.

To measure your own checkout, run `bun run bench`, `bun run bench:exchange` and `bun run bench:report` in order. The exchange benchmark uses the same disposable services and ports as the integration test.

## Tech Stack

- **Next.js 16** + **React 19** + **Tailwind CSS** — client
- **Express** — HTTP API
- **Bun** — runtime for the engine, WebSocket, and worker services
- **Redis** — message queue + pub/sub between services
- **PostgreSQL** + **Prisma** — persistence layer
- **Turborepo** — monorepo structure
- **Docker** + **Nginx** — containerized deployment and reverse proxy
- **GitHub Actions** — CI/CD

## Architecture

```mermaid
flowchart LR
  Desk[Trading desk] --> API[HTTP API]
  Console[Arc Console] --> API
  API -->|Commands| Redis
  Redis --> Engine[Matching engine]
  Engine -->|Atomic commit| DB[(PostgreSQL)]
  DB -->|Replay at startup| Engine
  Engine -->|Receipts and depth| Redis
  Redis -->|Receipts| API
  Redis --> WS[WebSocket server]
  WS --> Desk
  API -->|Ledger and candles| DB
  Audit[Reconciliation worker] -->|Read-only checks| DB
```

## Project Structure

```
Arcline/
├── apps/
│   ├── client/         # Next.js trading UI
│   ├── kite-cli/       # Native Rust terminal, tests and sample responses
│   ├── http/           # Express API — auth, enqueues orders
│   ├── engine/         # Matching, settlement, journal and recovery
│   ├── ws/             # WebSocket server — live updates via Redis pub/sub
│   └── db-worker/      # Replays the journal and reconciles the database
├── packages/
│   ├── db/             # Prisma schema + client
│   ├── redis/          # Shared Redis pub/sub + queue client
│   └── common/         # Shared types/constants
├── ops/                # Deployment/infra configs
```

## Development with your own local services

For hot reloading, start your own PostgreSQL and Redis instances. Use a dedicated development database and export `DATABASE_URL`, `REDIS_URL` and `JWT_SECRET` in the shell. The example file uses Docker hostnames. Set `CEX_HTTP_URL` for the Next.js server if the API is elsewhere. The default is `http://127.0.0.1:4000`. Configure `NEXT_PUBLIC_HTTP_URL`, `NEXT_PUBLIC_WS_URL` and `NEXT_PUBLIC_SITE_URL` before building the web client. Set `WEB_ORIGINS` to a comma-separated list of allowed origins on the API. Deployment runs manually. Configure your own `IMAGE_NAMESPACE`, `HTTP_URL`, registry and SSH secrets and proxy hostnames before using it.

```sh
bun install --frozen-lockfile
bun run db:generate
(cd packages/db && bunx prisma migrate deploy)
bun run dev
```

For Docker development, run `docker compose -f ops/dev.docker-compose.yml up --build`. Use the native CLI on the host for interactive sign-in.
