# Portfolio and strategy comparison

Open [Arc Console](http://localhost:3000/console?view=simulation), choose **High volatility** and let a few ticks run. Type `buy AXIS 15 market`, review the depth and confirm. Try `sell AXIS 3 market`. Choose **Portfolio** to inspect the two orders. You can pause the simulation, move across the performance chart or use the left and right arrow keys to inspect individual marks.

![Equity, allocation, holdings and a comparison of three strategies](portfolio/desktop.png)

The [portfolio link](http://localhost:3000/console?view=portfolio) opens the paper exchange for a signed-in trader and a temporary sandbox for a guest on the regular local site. For a running simulation, use the **Portfolio** tab in that session. Leaving the session discards its temporary wallet. The trading desk also links to the signed-in account’s portfolio.

## Read the report

- **Equity** includes all INR and both inventories at their last execution prices. Order reservations stay in equity. Quantities are whole units. Settlement amounts are tracked in integer paise.
- **Starting cost** uses the price at wallet opening for the gifted units. If an asset has never traded, the first later fill establishes its basis. Equity and return wait for a price for every held asset. An imported wallet starts a new history from the imported balances and marks.
- **Average cost** adds purchase value to the remaining cost and divides by total units held. Sales release a proportional share, rounded to the nearest paise. The final sale releases the remainder. Realized P&L equals sale proceeds minus released cost. Unrealized P&L equals current market value minus remaining cost.
- **Win rate** counts profitable sell orders divided by all sell orders with at least one execution. A partial sale counts once and its result updates with later fills. A break-even exit contributes to the denominator. The rate stays blank until a sale executes.
- **Return** compounds changes in equity between marks. Deposits increase equity and leave P&L unchanged. The calculation removes each deposit from that step’s return. Drawdown measures the percentage drop from the peak of this return index. The dashboard shows the largest drop and the current drop.
- **Allocation** shows asset weights and the share of equity invested in both instruments. The exposure slider applies a hypothetical percentage move to both holdings while keeping cash fixed.
- **Execution quality** shows traded value, maker share of that value, actual fees and the extra cost of walking the order book. The fee slider estimates a charge on turnover at a chosen rate. One basis point is 0.01%. Arcline currently charges zero paper fees.

For example, a market buy of 15 units that fills 10 at ₹181.50 and 5 at ₹181.60 costs ₹2,723. Buying all 15 at the first fill would cost ₹2,722.50. The ₹0.50 difference is **sweep cost**. Sales use the opposite sign. The basis point figure divides that cost by taker turnover. This measures slippage across levels within the order. It excludes price changes before the first fill. The actual fill prices already include this cost.

## Journal and downloads

**Report** downloads JSON with the opening time, summary, holdings, sampled curve and private fill journal. Use **CSV** in Holdings or Trade journal to export the selected table. The journal filters by asset and side and exports every matching row, including older rows outside the current page. [View the mobile journal](portfolio/mobile.png).

The authenticated `GET /performance` endpoint derives the account from the session and returns `Cache-Control: private, no-store`. It includes the caller’s order IDs and roles. Other accounts’ trades can update market prices. Only fills involving the caller appear in the journal. The engine checks reconstructed cash and quantities against the wallet before returning a report. A restart replays recorded wallet openings, fills and deposits in event order.

Each report scans executions since wallet opening. It computes drawdown before sampling. Long charts keep the first and last points and local return extremes, up to 502 points. Points follow event order, so horizontal distances can represent different lengths of time. Large histories will take longer to read. The journal in the response contains all personal fills since the baseline.

## Chart studies

![Bollinger Bands above a MACD pane in Arc Console](portfolio/indicators.png)

In the trading desk or Arc Console, select **BB 20** to overlay Bollinger Bands. Select **RSI 14** or **MACD** to open the lower pane. Hover over a candle to inspect the values for that bar. Both interfaces and the `chart` command use [one calculation module](../packages/terminal/indicators.ts).

| Study                | First value | Calculation                                                                                |
| -------------------- | ----------- | ------------------------------------------------------------------------------------------ |
| RSI                  | 15 closes   | Average gains and losses over 14 changes, then Wilder smoothing. Flat windows start at 50. |
| Bollinger Bands      | 20 closes   | Mean close plus and minus two population standard deviations                               |
| MACD                 | 26 closes   | 12-period EMA minus 26-period EMA, each seeded by its first full mean                      |
| Signal and histogram | 34 closes   | Nine-period EMA of MACD and the difference between MACD and signal                         |

Insufficient history produces a blank readout and `null` in JSON. A newly seeded shared exchange has limited history. For a populated chart immediately, use hourly bars in Sandbox or minute bars in Simulation.

## Run a comparison

In Strategy comparison, choose an instrument and one of the six [scenarios](simulation.md), then select **Run backtest**. With Simulation open, the comparison inherits the seed, tick count, liquidity and participants. In other modes it uses the simulation defaults. It runs locally in three independent paper markets, each with ₹1,00,000, 1,000 AXIS and 1,000 TATA. It never submits to the current wallet or calls a brokerage.

| Rule           | Decision                                                  |
| -------------- | --------------------------------------------------------- |
| Hold           | Keep both opening inventories unchanged                   |
| Momentum       | Buy 20 units above the ten-tick mean and sell 20 below it |
| Mean reversion | Sell 20 units above the mean and buy 20 below it          |

Starting at tick 10, the two active rules decide every five ticks. On equality they wait. An order reaches the next tick’s book after the simulated traders have acted. It uses the same immediate-or-cancel market order path, liquidity, balance checks and settlement as a manual paper order. The engine can reject an order or fill only part of it. Each rule can change subsequent prices in its own market. Final equity marks both assets at their last trade. The comparison uses zero fees and excludes the dashboard sliders.

```sh
bun run backtest AXIS crash --seed 42 --steps 90
bun run backtest TATA shortage --size 8 --seed 19 --steps 120 --trace --json
```

The comparison JSON includes settings, attempts, filled quantities, average prices, execution records, open inventory and equity curves. CLI `--json` alone gives a compact summary. Add `--trace` for the detailed report. The inputs are seeded synthetic markets and three fixed strategies. Historical market imports and user-defined rules are outside this version.

## Checks

Run `bun run test` for indicator fixtures, portfolio accounting, partial fills, wallet isolation and repeatable comparisons. Run `bun run test:exchange` for authenticated API and CLI checks, including full report equality after recovery. Run `bun run test:simulation` for the simulated participants, live order book and ledger reconciliation.
