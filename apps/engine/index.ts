import {
  ORDER_ENGINE_STREAM_CONFIGS,
  type RedisQueueData,
  type RedisDbQueueData,
} from "@repo/common/common";
import { consume, persist, publish } from "@repo/redis/redis";
import { execute } from "./lib";
import { SpotEngine } from "./spot";
import { checkpoint, restore } from "./engine-store";

let events: RedisDbQueueData[] = [];
const engine = new SpotEngine({
  initialCash: process.env.ARCLINE_PRACTICE === "1" ? 100000 : 10000,
  snapshot: restore(),
  publish: (event) => events.push(event),
});
let dirty = false;
function save() {
  if (dirty) {
    checkpoint(engine.snapshot());
    dirty = false;
  }
}
setInterval(save, 5000);
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    save();
    process.exit(0);
  });

// Retain the result across transient Redis errors so each command mutates state once.
function prepare(cmd: RedisQueueData) {
  events = [];
  const result = execute(engine, cmd);
  const changed = events.length > 0;
  if (changed || cmd.type === "add_user_balance") dirty = true;
  return { result, changes: events, changed };
}
let inFlight: ReturnType<typeof prepare> | undefined;
await consume<RedisQueueData>(ORDER_ENGINE_STREAM_CONFIGS, async (cmd) => {
  inFlight ??= prepare(cmd);
  while (inFlight.changes.length) {
    await persist(inFlight.changes[0]!);
    inFlight.changes.shift();
  }
  if (inFlight.changed) {
    await publish("arcline:depth", {
      AXIS: engine.depth("AXIS"),
      TATA: engine.depth("TATA"),
    });
  }
  await publish(cmd.responseStream, inFlight.result);
  inFlight = undefined;
});
