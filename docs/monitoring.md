# Monitoring Arcline

The trading desk shows what happened to a single account. The [status page](http://localhost:3000/status) shows the health of the whole paper exchange. It works with the regular local launcher. Grafana, Prometheus and Jaeger are optional.

![Arcline status page during an isolated test run](monitoring/status.png)

## Try it locally

From the project root, follow the [local prerequisites](../README.md#start-locally). Stop any previous Arcline demo before starting this build. Run the following after upgrading an existing checkout.

```sh
bun install --frozen-lockfile
bun run db:generate
bun run build
bun run local
```

The launcher runs migrations, including the [index on journal orders](../packages/db/prisma/migrations/20261230000500_order_history/migration.sql). For manually managed services, run `bunx prisma migrate deploy` from `packages/db` first. The index speeds up historical lookups and does not rewrite the journal.

1. Open **Status** from the site header or search for **System health** with Ctrl+K. The first audit and service heartbeats can take several seconds.
2. Open the [trading desk](http://localhost:3000/trade/INR-AXIS) in a second tab, sign in and place a one-unit limit buy below the best ask.
3. Under **Orders**, select its status in **Status / Timeline**. Cancel the open order, then open its timeline again. Each entry has a journal sequence, timestamp and cumulative fill count. A single command can fill at several prices. Its timeline entry shows the combined settled value and number of executions.
4. Return to **Status**. Switch between committed orders, fills and latency. The chart shows 60 complete one-second intervals. During quiet periods it reports no recent activity. A queue depth of zero is normal when the engine catches up.

The [order timeline](monitoring/timeline.png) uses committed history, including the opening snapshot for imported orders. It groups each command's effects on the selected order, newest first. Rejected requests and retries without a new commit produce no extra event. Settled amounts are gross INR values. See **Ledger** for individual reservation, release and settlement entries.

## HTTP endpoints

The local API listens on port 4000. Monitoring probes share a snapshot for 1.5 seconds per API process. The browser polls every two seconds and marks the last snapshot stale on a failed request.

| Endpoint | Meaning |
| --- | --- |
| `GET /health/live` | The HTTP process can respond. Independent of the database, Redis and worker. |
| `GET /health/ready` | HTTP 200 when all six checks pass. HTTP 503 when a check fails, expires or has yet to report. |
| `GET /status` | Aggregate service checks, journal head, audit result, clients, queue depth and rolling order metrics. |
| `GET /metrics` | Prometheus text exposition. A failed Redis probe omits unavailable counters and histograms. |
| `GET /order/:orderId/timeline` | Requires the account's bearer token. Up to 30 journal events, then use `?before=` with the returned `next` cursor. Missing and other accounts' orders both return 404. |

The aggregate endpoints require no sign-in. Restrict access at your proxy if operational metrics are private. The timeline checks ownership before querying the journal and only returns the requested order's fields. It excludes counterparty IDs, raw commands, tokens and retry keys.

### Interpret the numbers

- **Availability.** Probes read the PostgreSQL journal head and Redis. The engine reports progress when its stream reader returns, including after an idle read. The feed reports its live socket count while its Redis subscriber is connected. Both use expiring heartbeats. A recent successful audit is required for readiness.
- **Throughput.** `arcline_orders_total` counts newly committed submissions and replacements. `arcline_fills_total` counts their executions. `arcline_order_requests_total` counts dispatched submissions by accepted, rejected or failed outcome. An accepted retry increases the request count only. Authentication and schema validation happen before dispatch.
- **Latency.** `arcline_duration_seconds` has four stages. `order` measures API dispatch through receipt, `queue` measures stream insertion through handling, `engine` measures command execution including persistence, and `commit` measures successful journal commits. Engine and queue samples cover reads too. These intervals overlap. The browser displays mean order latency per second and percentile bucket upper bounds for the whole minute. Grafana estimates percentiles from histogram rates. The [benchmark](performance.md) separately measures client response time.
- **Delivery.** Services flush counter deltas about once per second through a separate Redis connection. Clients may see a short delay. Samples can be lost during a restart or disconnection. Redis resets can reset cumulative counters. The ledger and journal remain the authoritative source for balances, fills and orders. Scrape one HTTP target per exchange because its metrics already include all API workers.
- **Queue.** Stream length includes commands being processed until they are acknowledged and removed. Queue time uses the Redis entry timestamp, so clocks should agree across hosts.

## Grafana, Prometheus and tracing

For an isolated Docker development stack, set `ARCLINE_GRAFANA_PASSWORD` in your shell to a local password. Free the development ports first. The Compose overlay starts HTTP migrations before the engine and worker. Keep both Compose files in the same order when stopping the stack.

```sh
docker compose -f ops/dev.docker-compose.yml -f ops/monitoring.yml up --build
```

Open [Grafana](http://127.0.0.1:3100) as `admin` with that password. The **Arcline** folder contains [Exchange](http://127.0.0.1:3100/d/arcline-exchange) and [Reliability](http://127.0.0.1:3100/d/arcline-integrity). [Prometheus targets](http://127.0.0.1:9090/targets) should show `http:4000`. Inspect the [five alert rules](http://127.0.0.1:9090/alerts) and place orders to populate the charts. Rates need at least two scrapes.

The overlay sends OpenTelemetry traces to [Jaeger](http://127.0.0.1:16686). For a separate OTLP HTTP receiver, set `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` in both the API and engine environments to its complete HTTP trace URL, including `/v1/traces`. In local mode, set it before running the launcher. An unset endpoint leaves export off.

1. Submit, replace or cancel an order. Inspect the `X-Trace-Id` response header.
2. Paste the ID into Jaeger or use **Explore → Exchange traces** in Grafana. The service names are `arcline-http` and `arcline-engine`.
3. Follow the HTTP span through `redis.request` and `engine.command` into `engine.apply` and `postgres.commit`. The committed sequence links the trace to the order timeline. A replayed receipt skips re-execution and the commit. The exporter batches asynchronously and the demo collector keeps traces in memory.

Stop the Docker stack with `docker compose -f ops/dev.docker-compose.yml -f ops/monitoring.yml down`.

## Handling failures

The worker attempts its first reconciliation after two seconds, then waits `ARCLINE_AUDIT_MS` between checks. The default is 60,000 ms and the monitoring overlay uses 10,000 ms. A result expires after three intervals with a five-second minimum. Full replay takes longer as the journal grows. Choose an interval that leaves room for the check to complete.

A failed audit logs an incident and changes the dashboard and readiness response. The worker can also send a JSON POST to `ARCLINE_ALERT_WEBHOOK`. Leave it unset to keep alerts local. A failed check sends `{"alert":"ArclineReconciliationFailed","status":"firing"}`. A successful check after failure sends `resolved`. Repeated identical results stay quiet. Delivery has a three-second timeout. The worker retries pending notifications on the next check. Pending notifications and deduplication state are in memory.

The [Prometheus rules](../ops/monitoring/alerts.yml) also cover a missing scrape, stale services, sustained backlog and high latency. The worker webhook only covers audit transitions. Connect an Alertmanager separately for routing Prometheus alerts.

If reconciliation fails, suspend order entry, keep the database and logs intact, and follow the [recovery guide](recovery.md). Compare `bun run replay --local` with `bun run reconcile --local` on the same sequence. Readiness reports degradation. It does not freeze trading automatically.

## Verification

`bun run test` covers histogram boundaries, missing data, notification retry order and dashboard series. After the production build, `bun run test:exchange` starts disposable services and a local OTLP and webhook receiver. It verifies linked spans, retries, owner isolation, stops, multi-price fills and cancellation history. It deliberately alters one stored order in the test database, checks the failure alert and HTTP 503, restores the order and checks recovery. No configured external webhook or trace collector is used in these tests.

The [CI monitoring check](../scripts/check-monitoring.sh) starts only the three monitoring containers under a temporary project name. It inspects the provisioned data sources and dashboards, validates Prometheus rules and evaluates each panel query. It needs Bash, Docker Compose, curl, jq and OpenSSL. Live exchange traffic is covered separately by the exchange test.
