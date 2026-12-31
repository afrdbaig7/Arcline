import { cpus } from "node:os";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const quick = process.argv.includes("--quick");
export const rounds = quick ? 1 : 3;

// Nearest rank, including the slow tail. Retain individual trials so a noisy
// machine cannot hide a slow run behind the best score.
export function summary(latencyMs, elapsedMs) {
  if (!latencyMs.length || !(elapsedMs > 0))
    throw Error("Missing benchmark samples");
  const sorted = [...latencyMs].sort((a, b) => a - b);
  const percentile = (p) => sorted[Math.ceil(sorted.length * p) - 1];
  return {
    count: sorted.length,
    elapsedMs,
    opsPerSecond: (sorted.length * 1000) / elapsedMs,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
    maxMs: sorted.at(-1),
  };
}
export function median(rows, key) {
  const values = rows.map((row) => row[key]).sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
}
export function group(name, runs) {
  const result = { name, runs };
  for (const key of ["opsPerSecond", "p50Ms", "p95Ms", "p99Ms"])
    result[key] = median(runs, key);
  return result;
}
export function report(suite, cases, details) {
  const file = fileURLToPath(new URL("../../.local/bench/", import.meta.url));
  const name = suite + (quick ? "-quick" : "") + ".json";
  mkdirSync(file, { recursive: true });
  const result = {
    suite,
    version: 1,
    quick,
    rounds,
    platform: process.platform,
    arch: process.arch,
    cpu: cpus()[0]?.model,
    runtime: process.versions.bun
      ? "Bun " + process.versions.bun
      : "Node " + process.version,
    cases,
    details,
  };
  writeFileSync(file + name, JSON.stringify(result, null, 2) + "\n");
  console.log(
    "Workload                         ops/s     p50 ms    p95 ms    p99 ms",
  );
  for (const c of cases) {
    console.log(
      c.name.padEnd(30),
      c.opsPerSecond.toFixed(1).padStart(8),
      ...[c.p50Ms, c.p95Ms, c.p99Ms].map((n) => n.toFixed(5).padStart(10)),
    );
  }
  console.log("Verified results saved to .local/bench/" + name);
  return result;
}
