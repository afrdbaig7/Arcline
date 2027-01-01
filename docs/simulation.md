# Market simulation

The simulator generates synthetic orders in AXIS and TATA. Two venues use the same [participant logic](../packages/terminal/simulation.ts) and [spot matching engine](../apps/engine/spot.ts). Trades, holds, cancellations and price changes come from order execution. The simulator has no live market data or brokerage connection.

![Flash crash in the simulation console](simulation/desktop.png)

## Run an experiment

Open [Simulation](http://localhost:3000/console?view=simulation) on the [local website](../README.md#start-locally), or use Ctrl+K and search for **Market simulation**. The browser runs the book locally with a fresh ₹1,00,000 wallet, 1,000 AXIS, 1,000 TATA and 80 minutes of synthetic price history. No sign-in is required.

1. Select **Flash crash**. At around tick 31 of a 90-tick run, inspect the spread, volume and bid depth as the sell wave starts.
2. Pause, advance one tick and click an ask to prepare a limit buy. You can also enter `buy AXIS 5 market`. The clock pauses during order review. Confirm or discard the preview.
3. Open **Fills** and **Ledger** to inspect settlement, then **Verify** to check the temporary wallet. The watchlist shows the return over up to 32 bars. The return marked **run** compares the last tick close with the opening reference.
4. Expand **5 agents** to inspect individual decisions, order counts, fills, cancellations and rejections. Select **Settings** to change the seed, run length, first-level size and participating agents.
5. Restart with the same settings to reproduce the sequence. Applying settings, selecting another scenario, restarting or leaving the session creates a fresh book and wallet. The console asks before restarting a simulation with manual orders.

A browser tick advances the market by one simulated minute. The default speed is one tick per second. Use 0.5×, 1×, 2× or 4× playback, pause, resume or single-step. Background tabs suspend the timer. When a run completes, the final book stays available for inspection and manual trading. Restart for another run.

[Mobile layout](simulation/mobile.png) · [Agent activity](simulation/agents.png)

## Participants

| Participant    | Decision on each tick                                                                                                                                                              |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Market maker   | Targets up to four post-only bid and ask levels per side. Keeps suitable quotes in place to preserve queue priority, cancels its own stale quotes and replenishes depleted levels. |
| Retail         | Submits a seeded mix of small buys and sells. Volatility increases size, and shock scenarios change the buy probability.                                                           |
| Institution    | Alternates buying and selling over groups of ticks. During a large-order run it follows a cumulative schedule, subtracts actual fills and carries outstanding quantity forward.    |
| Momentum       | Compares the last price with the close four observations back and follows a move of at least 0.2% of the opening reference.                                                        |
| Mean reversion | Trades in the opposite direction when price departs from the opening reference by at least 0.4%.                                                                                   |

Each enabled participant has a separate paper account per instrument. Incoming bot orders are immediate-or-cancel. Partial fills are possible. The maker uses passive limits and cannot cancel a manual order. A run without the maker can have no trades until you supply liquidity. Agents use finite cash and inventory. A rejected order cannot create an execution. Bot volume counts units taken by the four aggressive strategies and excludes manual taker volume. A matching fill counts once.

## Scenarios

| CLI name   | Behavior                                                                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `normal`   | Small seeded changes around the opening reference, with two-sided quotes and mixed order flow.                                                                           |
| `volatile` | Ten times the baseline random shock amplitude, wider spreads and larger retail orders.                                                                                   |
| `crash`    | Roughly one third into the run, a downward shock reaches 18% of the reference. The maker reduces depth, sellers become more active and the reference partially recovers. |
| `shortage` | From 25% through 78% of the run, the maker targets one small level on each side with a wider spread. Normal depth returns afterward.                                     |
| `block`    | A 300-unit buy per instrument is divided into slices of up to 36 units. Only fills advance the progress counter.                                                         |
| `recovery` | An initial 13% downward shock is followed by a rapid upward adjustment and increased buying.                                                                             |

The percentages describe scenario inputs. Actual execution prices depend on the resting book, liquidity and competing orders. The market maker follows a seeded, mean-reverting quote reference with scenario adjustments. Only matched orders update the last price. A trade from a manual account can change subsequent decisions.

## Run from the command line

Install the workspace dependencies with `bun install --frozen-lockfile`. These commands require no running server.

```sh
bun run simulate normal
bun run simulate crash --seed 42 --steps 90 --json
bun run simulate shortage --size 30 --agents maker,retail --trace
bun run simulate block --seed 7 --steps 120 --trace > block.json
```

`--json` returns settings and a summary for each market. `--trace` includes all tick reports in the JSON. High, low and spread are sampled at tick close. A one-sided book has no measured spread. With unchanged settings and no manual intervention, repeat runs reproduce prices, quantities, decisions and fills. IDs and wall-clock timestamps can differ.

| Option       | Default  | Allowed values                                                                        |
| ------------ | -------- | ------------------------------------------------------------------------------------- |
| `--seed`     | 42       | 1 to 2,147,483,647                                                                    |
| `--steps`    | 90       | 24 to 480                                                                             |
| `--size`     | 20       | 5 to 40 base units per top level                                                      |
| `--agents`   | All five | Any nonempty, comma-separated subset of `maker,retail,institution,momentum,reversion` |
| `--interval` | 2000     | 500 to 30,000 milliseconds between ticks in the shared exchange                       |

## Start a disposable exchange

Use the [local setup prerequisites](../README.md#start-locally) and start the shared simulation from the repository root.

```sh
bun run local:sim block --seed 42 --steps 90 --interval 1000
```

Open the [isolated trading desk](http://127.0.0.1:23000/trade/INR-AXIS) or choose **Exchange** in its [console](http://127.0.0.1:23000/console). Register a temporary paper account. Automated participants use the HTTP API and trade with any users on this instance. The server records actual timestamps, so multiple ticks may share a one-minute candle. **Simulation** in the console always opens a private browser experiment.

The launcher creates a new temporary PostgreSQL cluster and a separate Redis process. All services bind to loopback. Ports are defined in [ports.json](../packages/terminal/ports.json).

| Web   | HTTP  | WebSocket | PostgreSQL | Redis |
| ----- | ----- | --------- | ---------- | ----- |
| 23000 | 24000 | 28080     | 35432      | 36379 |

After the last tick the worker exits, leaving the book and journal available. Run `bun run local:sim:stop` in another terminal or press Ctrl+C in the launcher. Normal shutdown removes temporary accounts, orders and journal data. The ordinary `bun run local` demo keeps its existing database and finite seed orders.

## Verification

- `bun run test` checks repeatability, participant controls, quote replenishment, user-order ownership, wallet consistency, stress behavior, partial execution, the maximum run length and serial tick execution.
- `bun run test:simulation` runs a 24-tick large-order scenario through the HTTP API. It compares both books, total fills, executed volume and the recent tape against an independent in-memory run. A separate paper account buys from the maker, then journal replay and reconciliation check the results.
- `bun run test:exchange` runs the regular exchange, recovery and monitoring tests.

An unexpected transport or integrity error halts the simulation. The simulator avoids resending a partially executed tick. Inspect the book and start a fresh session to retry.
