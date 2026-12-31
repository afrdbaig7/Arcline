# Arcline web interface

The [local setup guide](../../README.md#start-locally) starts the exchange, trading desk and Arc Console together.

| Path | View |
| --- | --- |
| `/` | Animated market overview and instant practice |
| `/trade/INR-AXIS` | INR / AXIS order entry, order book, charts and balances |
| `/trade/INR-TATA` | INR / TATA order entry with the same INR wallet |
| `/console` | Arc Console with table and JSON views |
| `/kite` | Compatibility route for existing bookmarks |
| `/auth` | Sign up or sign in |

The [logo](src/components/logo.tsx) and [favicon](src/app/icon.svg) share the same geometry. The bull and bear are generated artwork in `public/`. Shared styles are in [globals.css](src/app/globals.css).

The trading chart only renders candles returned by the exchange. The terminal offers sample fixtures and account data. Local quote symbols are `CEX:AXIS` and `CEX:TATA`. The browser terminal is read-only. The standalone broker CLI requires separate sign-in and can submit real orders.

The **Ledger** tab shows the signed-in account’s cash and inventory movements across both markets. Amounts are split into available and reserved changes. Use **Older movements** to page back through the account history.
