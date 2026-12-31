# Recovery and reconciliation

Arcline is a single-engine paper exchange. PostgreSQL holds the authoritative history. Redis carries requests, replies and live depth. A successful write returns only after the journal, receipt, ledger transfers, orders, fills and sequence cursor commit together.

## Inspect a running demo

1. Start the demo with `bun run local`. Sign in, place a limit order below the best ask and open **Ledger**.
2. Check that the available INR decrease equals the reserved INR increase. Cancel the order and check the release. A trade has one INR movement and one inventory movement for each participant.
3. Run the two checks from a second terminal in the repository root.

```sh
bun run replay --local
bun run reconcile --local
```

With a separate exchange, export `DATABASE_URL` and omit `--local`. Both commands are read-only. They print the last sequence, wallet count, order count, fill count, transfer count and both books. A mismatch exits with a nonzero status. The replay check executes the journal and validates the recorded outputs. Reconciliation also compares the replayed book against the saved order and fill tables. To compare two reports directly, pause incoming requests or check that both reports have the same sequence.

### Automated failure drill

Run `bun run test:exchange`. The launcher creates a separate temporary cluster and stops only its own processes. It never uses the demo database or a supplied production connection. The test covers the following failures.

| Scenario | Verification |
| --- | --- |
| Engine killed with partial fills and 100 same-price orders | Balances, holds, receipts, both books and FIFO priority survive. |
| Committed deposit placed back in the Redis pending list before acknowledgement | An internal request ID prevents a second credit. |
| Database trigger rejects a fill during settlement | The sequence, orders, wallet changes and ledger entries roll back. A retry succeeds once. |
| Immediate PostgreSQL shutdown and a fresh empty Redis instance | Committed fills and cash survive. An accepted request returns its saved receipt. |
| Attempted journal or transfer edit | PostgreSQL rejects UPDATE, DELETE and TRUNCATE statements on those tables. |
| Deliberately altered order projection | The verifier reports a mismatch. The test restores the original value and verifies again. |

The test intentionally produces database and Redis error messages while services are interrupted. Check the final exit status and the recovery assertions.

## What gets persisted

- Sequence zero records the opening snapshot and starting cash policy. The engine assigns each committed command a contiguous sequence number. A conditional update to the sequence cursor rejects stale writers.
- First wallet access creates three paper balances. Opening funds and deposits move from the practice issuer. Holds move between available and reserved subaccounts. A fill transfers INR from buyer to seller and units from seller to buyer. Every transfer contains its source and destination in a single row with one positive integer amount. INR uses paise. AXIS and TATA use whole units.
- Each accepted command records its version, timestamp, owner, request key, inputs, receipt, changed orders and fills. Replay uses the recorded fill IDs and time. It checks each generated result against its recorded counterpart, recalculates balances and validates reservations against the outstanding quantities.
- The worker runs the same checks against a consistent PostgreSQL snapshot every 60 seconds. Set `ARCLINE_AUDIT_MS` to change the interval. Monitor worker logs for `RECONCILIATION FAILED`. The worker only reports differences. It cannot rewrite history.
- The desk reads `GET /ledger` with the signed-in account's bearer token. Pages contain up to 30 movements, newest first. Use `?before=<next>` with the returned cursor. Both change fields are signed integer minor units. The response omits other account IDs and idempotency keys.

## Client retries

Send a unique `Idempotency-Key` of 1–128 characters on each new order, replacement, cancellation or deposit. On timeout or HTTP 503/504, retry the same request with exactly the same key. A repeated accepted request returns its original receipt even after a restart. Different inputs under a used key for that account return HTTP 409. Check the order endpoint to see later fills. Without an explicit key, separate HTTP requests are separate instructions. Redis redelivery of the same internal request is still deduplicated.

## Upgrading and operating

For an existing Phase 2 database, stop the old writer and back up PostgreSQL. Apply the [Phase 3 migration](../packages/db/prisma/migrations/20261230000400_exchange_fast_path/migration.sql) before starting the new engine. The local launcher runs migrations automatically. For a separate database, run `bunx prisma migrate deploy` from `packages/db` with the correct `DATABASE_URL`. This installs `arcline_commit` and a candle query index. Restart one engine and run reconciliation to confirm the existing journal replays cleanly.

### Upgrading from Phase 1

1. Stop all Phase 1 writers and allow their worker to finish. Keep a backup of the database and matching engine directory together. Apply the committed migrations with `bunx prisma migrate deploy` from `packages/db` or use the local launcher.
2. Keep the matching Phase 1 `spot-v1.json` in `ARCLINE_ENGINE_DIR` for the first start. The local launcher supplies its demo directory. Earlier split snapshot files are also supported. The importer checks saved orders, fills and holds before committing the opening record. Cash movements before this point are represented by opening balances. An incomplete old snapshot cannot reconstruct missing pre-upgrade activity.
3. Subsequent starts replay PostgreSQL and ignore local snapshots. Keep one engine process per database and Redis command stream. Back up PostgreSQL regularly. A lost database needs a database backup.
4. If recovery stops on a mismatch, suspend order entry. Preserve the database and logs. Run replay and reconciliation against the same database to identify the first failing check. Verify the configured database, deployment version and backup before restoring. Never delete history to clear a failed check.

Full replay time grows with history. Redis delivery and WebSocket notifications can be interrupted. Refresh the desk after reconnecting. The durability guarantee covers committed commands under normal PostgreSQL durability settings. This design has no automatic failover or protection against loss of the database itself.
