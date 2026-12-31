import { join } from "node:path";
import {
  mkdirSync,
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
} from "node:fs";
import type { Balance, Order, Fill } from "@repo/common/common";
import type { Snapshot } from "./spot";
const directory = process.env.ARCLINE_ENGINE_DIR ?? ".local/engine";
function load<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8"), (key, value) =>
    (key === "createdAt" || key === "updatedAt" || key === "triggeredAt") &&
    typeof value === "string"
      ? new Date(value)
      : value,
  );
}

export function restore(dir = directory): Snapshot | undefined {
  const path = join(dir, "spot-v1.json");
  if (existsSync(path)) return load<Snapshot>(path);
  const legacy = ["orders.json", "fills.json", "balances.json"].map((file) =>
    join(dir, file),
  );
  if (!legacy.some((file) => existsSync(file))) return;
  // Rebuild levels and reservations from open orders. Leave legacy files untouched.
  return {
    orders: load<Order[]>(legacy[0]!),
    fills: load<Fill[]>(legacy[1]!),
    balances: load<Balance>(legacy[2]!),
  };
}

export function checkpoint(snapshot: Snapshot, dir = directory) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "spot-v1.json");
  writeFileSync(path + ".tmp", JSON.stringify(snapshot));
  renameSync(path + ".tmp", path);
}
