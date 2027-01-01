import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

// Called only by the isolated test launcher. Never points at the demo database.
export async function verifyRecovery({
  controls,
  base,
  api,
  buyer,
  seller,
  order,
  sweep,
  key,
  first,
}) {
  const { sql } = controls;
  const read = async (path, token = buyer) =>
    (await api(path, undefined, token)).data;
  const inspect = async () => ({
    buyer: await read("/balance"),
    seller: await read("/balance", seller),
    orders: await read("/orders"),
    fills: await read("/fills"),
    performance: await read("/performance"),
    axis: (await api("/depth/INR-AXIS")).orderbookToSend,
    tata: (await api("/depth/INR-TATA")).orderbookToSend,
  });
  const audit = (replay = false) => {
    const r = controls.audit(replay);
    assert.equal(r.status, 0, r.stderr);
    const result = JSON.parse(r.stdout);
    assert.equal(result.ok, true);
    return result;
  };
  const send = (path, body, requestKey, method = "POST") =>
    fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + buyer,
        "Idempotency-Key": requestKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(9000),
    });
  const ready = async () => {
    let last;
    for (let i = 0; i < 20; i++) {
      try {
        await read("/balance");
        return;
      } catch (e) {
        last = e;
        await wait(250);
      }
    }
    throw last;
  };
  const head = () => sql('SELECT "sequence" FROM "ExchangeHead"');
  const depositKey = crypto.randomUUID(),
    id = crypto.randomUUID();
  const prior = await read("/balance");
  await api("/balance", { amount: 20000 }, buyer, depositKey);
  const limit = { ...order, side: "BUY", price: 102.05, qty: 5 };
  const open = await api("/order", limit, buyer, id);
  await api(
    "/order",
    { ...order, side: "SELL", price: 102.05, qty: 2 },
    seller,
  );
  const before = await inspect();
  assert.equal(before.buyer.INR.locked, 306.15);
  assert.equal(before.performance.summary.deposits, 20000);
  assert.equal(before.performance.summary.reservedCash, 306.15);
  assert.equal(
    before.performance.summary.profit,
    before.performance.curve.at(-1).profit,
  );
  assert.equal(
    before.buyer.INR.total,
    Math.round((prior.INR.total + 20000 - 204.1) * 100) / 100,
  );
  const ledger = await api("/ledger", undefined, buyer);
  assert.ok(
    ledger.entries.some((e) => e.reason === "RELEASE" && e.reserved === -20410),
  );
  const deposit = ledger.entries.find((e) => e.reason === "DEPOSIT");
  assert.equal(deposit.available, 2000000);
  assert.equal(deposit.reference, null);
  assert.ok(
    ledger.entries.every((e) => !("source" in e) && !("destination" in e)),
  );
  assert.equal((await fetch(base + "/ledger")).status, 401);
  assert.equal(
    (
      await fetch(base + "/ledger?before=wrong", {
        headers: { Authorization: "Bearer " + buyer },
      })
    ).status,
    400,
  );
  const sequence = head();
  await controls.restartEngine();
  await ready();
  assert.deepEqual(await inspect(), before);
  assert.deepEqual((await api("/order", sweep, buyer, key)).data, first);
  assert.deepEqual(await api("/order", limit, buyer, id), open);
  await api("/balance", { amount: 20000 }, buyer, depositKey);
  assert.equal(
    (await send("/balance", { amount: 30000 }, depositKey)).status,
    409,
  );
  assert.equal(head(), sequence);
  assert.deepEqual(await inspect(), before);
  const cancelKey = crypto.randomUUID(),
    path = "/order/" + open.data.orderId;
  const cancelled = await send(path, undefined, cancelKey, "DELETE");
  assert.equal(cancelled.status, 200);
  const receipt = await cancelled.json();
  const afterCancel = head();
  await controls.restartEngine();
  await ready();
  assert.deepEqual(
    await (await send(path, undefined, cancelKey, "DELETE")).json(),
    receipt,
  );
  assert.equal(head(), afterCancel);
  assert.equal((await read("/balance")).INR.locked, 0);
  console.log(
    "Recovery: engine crashes preserve partial fills, held funds, cancellations, deposits and receipts.",
  );

  // A client without an explicit key is still protected against stream redelivery.
  await api("/balance", { amount: 20000 }, seller);
  const record = JSON.parse(
    sql(
      `SELECT json_build_object('command',"command",'key',"requestKey") FROM "ExchangeEvent" ORDER BY "sequence" DESC LIMIT 1`,
    ),
  );
  assert.ok(record.key.startsWith("request:"));
  const current = await read("/balance", seller),
    last = head();
  await controls.redeliver({
    ...record.command,
    clientId: record.key.slice(8),
    responseStream: "test-replies",
    responseGroup: "test",
  });
  await ready();
  assert.deepEqual(await read("/balance", seller), current);
  assert.equal(head(), last);
  console.log(
    "Recovery: redelivered a committed deposit before acknowledgement without a second credit.",
  );

  // Leave a sizable queue at one price and verify it survives a hard stop.
  for (let batch = 0; batch < 10; batch++)
    await Promise.all(
      Array.from({ length: 10 }, () =>
        api(
          "/order",
          { ...limit, price: 1.05, qty: 1 },
          buyer,
          crypto.randomUUID(),
        ),
      ),
    );
  const book = await inspect();
  assert.equal(book.axis.bids.find((b) => b.price === 1.05).qty, 100);
  const entries = await api("/ledger", undefined, buyer);
  assert.equal(entries.entries.length, 30);
  const second = await api("/ledger?before=" + entries.next, undefined, buyer);
  assert.equal(second.entries.length, 30);
  assert.equal(
    new Set([...entries.entries, ...second.entries].map((e) => e.id)).size,
    60,
  );
  assert.ok(
    entries.entries.every(
      (e) =>
        e.reason === "RESERVE" && e.available === -105 && e.reserved === 105,
    ),
  );
  await controls.restartEngine();
  await ready();
  assert.deepEqual(await inspect(), book);
  const oldest = book.orders.find(
    (o) => o.status === "OPEN" && o.price === 1.05,
  );
  await api("/order", { ...order, price: 1.05, qty: 1, side: "SELL" }, seller);
  assert.equal((await read("/fills")).at(-1).orderId, oldest.id);
  console.log(
    "Recovery: 100 resting orders retained FIFO priority and ledger pagination.",
  );

  // Abort after the journal, postings and order rows have been written but before commit.
  await api(
    "/order",
    { ...order, side: "SELL", qty: 2, price: 121.05 },
    seller,
  );
  const incoming = { ...order, side: "BUY", price: 121.05, qty: 2 };
  const beforeAbort = await inspect(),
    cursor = head(),
    retry = crypto.randomUUID();
  sql(`CREATE FUNCTION test_abort_fill() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test rollback'; END $$;
 CREATE TRIGGER test_abort_fill BEFORE INSERT ON "Fill" FOR EACH ROW EXECUTE FUNCTION test_abort_fill();`);
  try {
    const failed = await send("/order", incoming, retry);
    assert.equal(failed.status, 503);
    assert.equal(head(), cursor);
    assert.deepEqual(await inspect(), beforeAbort);
  } finally {
    sql(
      'DROP TRIGGER test_abort_fill ON "Fill"; DROP FUNCTION test_abort_fill()',
    );
  }
  const committed = (await api("/order", incoming, buyer, retry)).data;
  assert.equal(committed.total, 242.1);
  assert.equal(BigInt(head()), BigInt(cursor) + 1n);
  const afterCommit = await inspect();
  assert.equal(afterCommit.fills.length, beforeAbort.fills.length + 1);
  console.log(
    "Recovery: forced fill insert failure rolled back the complete transaction.",
  );

  // Kill the isolated database, then lose the entire Redis instance. Neither can
  // turn a timed-out request into a second execution of the committed trade.
  controls.stopDatabase();
  try {
    const response = await send("/order", incoming, retry);
    assert.ok([503, 504].includes(response.status));
  } finally {
    controls.startDatabase();
  }
  await ready();
  assert.deepEqual(
    (await api("/order", incoming, buyer, retry)).data,
    committed,
  );
  await controls.stopRedis();
  try {
    const response = await send("/order", incoming, retry);
    assert.ok([503, 504].includes(response.status));
  } finally {
    await controls.restartRedis();
  }
  await ready();
  await controls.restartEngine();
  await ready();
  assert.deepEqual(await inspect(), afterCommit);
  assert.deepEqual(
    (await api("/order", incoming, buyer, retry)).data,
    committed,
  );
  console.log(
    "Recovery: database interruption and empty Redis restart preserved committed balances and fills.",
  );

  sql('DELETE FROM "ExchangeEvent" WHERE false', true);
  sql('UPDATE "LedgerTransfer" SET amount=amount WHERE false', true);
  const verified = audit(),
    replayed = audit(true);
  assert.deepEqual({ ...verified, mode: "replay" }, replayed);
  assert.equal(verified.sequence, head());
  assert.equal(
    verified.transfers,
    Number(sql('SELECT count(*) FROM "LedgerTransfer"')),
  );
  assert.deepEqual(verified.depth.AXIS, afterCommit.axis);
  assert.deepEqual(verified.depth.TATA, afterCommit.tata);
  const orderId = committed.orderId;
  assert.match(orderId, /^[0-9a-f-]{36}$/i);
  const change = (delta) =>
    sql(
      `UPDATE "Order" SET "filledQty"="filledQty"+(${delta}) WHERE id='${orderId}'`,
    );
  const monitor = controls.receiver;
  await monitor?.ready(base);
  if (monitor) monitor.alerts.length = 0;
  change(-1);
  try {
    const failure = controls.audit();
    assert.equal(failure.status, 1);
    assert.match(failure.stderr, /Order reconciliation failed/);
    await monitor?.checkAudit(base, false);
  } finally {
    change(1);
  }
  await monitor?.checkAudit(base, true);
  if (monitor) {
    assert.deepEqual(monitor.alerts, ["firing", "resolved"]);
    console.log(
      "Monitoring: drift alert fired once, readiness degraded, recovery delivered.",
    );
  }
  assert.deepEqual(audit(), verified);
  console.log(
    "Reconciliation: detected a changed order and verified",
    verified.sequence,
    "events,",
    verified.transfers,
    "transfers,",
    verified.fills,
    "fills.",
  );
}
