# Arcline

**A paper trading platform by [afrdbaig7](https://github.com/afrdbaig7)**

I wanted a place to try a trade and see exactly what happens on the other side of the order book. Arcline lets you start with virtual funds, place a limit order, and follow the fill from the chart to your account. Open Arc Console to inspect the same market from a terminal.

[Quick start](#start-locally) · [Trading desk](apps/client/README.md) · [Architecture](#architecture)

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
- Use Ctrl+K or ⌘K to find a page from the home, desk or console header. Use the arrow keys and Enter to open a result.
- Open [Arc Console](http://localhost:3000/console). **Sample data** runs the native CLI with the bundled public sample responses. **Arcline account** shows current INR/AXIS depth. Sign in to Arcline to see your own orders, fills and INR funds. Use the number keys to switch views, then select **Table** or **JSON**. Refresh to get a new snapshot.
- Stop all demo services with Ctrl+C or `bun run local:stop` in a second terminal.

The launcher binds the website, API and WebSocket server to loopback on ports 3000, 4000 and 8080. It creates separate PostgreSQL and Redis instances on 15432 and 16379, applies the committed migrations, and keeps the database, secrets and engine snapshots in `.local/demo/`. Keep that folder private. On an empty local exchange the launcher seeds two synthetic counterparties, 32 sample trades across 16 hourly candles and seven bid and ask levels. Existing books are skipped. New local accounts get ₹1,00,000 and 1,000 AXIS. Deposit adds more virtual cash. Buy one unit at the lowest ask or sell one at the highest bid using a limit order. Orders are finite.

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
| `bun run test` | Check the integration against the upstream samples and a local CEX test server |
| `bun run test:exchange` | With the demo stopped, start a temporary exchange, match test orders, check both accounts and verify cancellation |
| `bun run kite:test` | Run the original Rust suite with its bundled fixtures |

The normal launcher installs Kite 0.3.2 from [Zerodha’s release](https://github.com/zerodha/kite-cli/releases/tag/v0.3.2). Its release configuration includes defaults for interactive sign-in. Custom source builds need their own configuration as explained in [Kite development](apps/kite-cli/CONTRIBUTING.md). See the [terminal guide](apps/kite-cli/docs/guide/tui.md) and [CLI reference](apps/kite-cli/docs/CLI_REFERENCE.md).

## How Arc Console works

The web client uses `/api/kite` and the shell uses `scripts/kite-demo.ts`. Both call the same [adapter](apps/client/src/kite/bridge.ts). It supplies one response at a time to the native Kite process through a temporary authenticated loopback server. CEX session tokens are used only for CEX requests. The child process receives a one-time demo token. Private output is never shared between requests. Kite uses a dash for unavailable fields such as the previous close and order counts.

## Matching and settlement

The HTTP service queues orders in Redis. The matching engine updates its in-memory order book and publishes depth changes to connected browsers over WebSockets. A worker records orders, fills and positions in PostgreSQL.

## Features

- User authentication (bcrypt-hashed passwords)
- Place, match, and cancel orders in real time
- Live order book and trade execution via an in-memory matching engine
- Live order book updates and interactive price and volume charts
- Asynchronous trade/order persistence — writes never block matching
- Interactive trading UI with live charts (lightweight-charts)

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

![Architecture](./architecture.png)

## Project Structure

```
Arcline/
├── apps/
│   ├── client/         # Next.js trading UI
│   ├── kite-cli/       # Native Rust terminal, tests and sample responses
│   ├── http/           # Express API — auth, enqueues orders
│   ├── engine/         # In-memory order-matching engine
│   ├── ws/             # WebSocket server — live updates via Redis pub/sub
│   └── db-worker/      # Consumes Redis events, persists to Postgres
├── packages/
│   ├── db/             # Prisma schema + client
│   ├── redis/          # Shared Redis pub/sub + queue client
│   └── common/         # Shared types/constants
├── ops/                # Deployment/infra configs
```

## Development with your own local services

For hot reloading, start your own PostgreSQL and Redis instances. Use a dedicated development database and export `DATABASE_URL`, `REDIS_URL` and `JWT_SECRET` in the shell. The example file uses Docker hostnames. Set `CEX_HTTP_URL` for the Next.js server if the API is elsewhere. The default is `http://127.0.0.1:4000`. **Deployment warning.** The original production settings reference upstream domains and container images. Keep the demo local. Review the hosts in `apps/client/src/utils.ts`, API origins, GitHub Actions, Docker images, and proxy configuration before using your own production infrastructure.

```sh
bun install --frozen-lockfile
bun run db:generate
(cd packages/db && bunx prisma migrate deploy)
bun run dev
```

For Docker development, run `docker compose -f ops/dev.docker-compose.yml up --build`. Use the native CLI on the host for interactive sign-in.

## Notices

[Third-party sources and licenses](THIRD_PARTY_NOTICES.md)
