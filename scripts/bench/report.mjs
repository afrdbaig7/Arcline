import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const local = join(root, ".local", "bench");
const recorded = join(root, "docs", "benchmarks");
const reference = process.argv.includes("--recorded");
const load = (folder, suite) =>
  JSON.parse(readFileSync(join(folder, suite + ".json"), "utf8"));
const data = { label: reference ? "Phase 3" : "Local run" };
for (const suite of ["engine", "exchange"]) {
  const old = load(join(recorded, "phase2"), suite);
  const current = load(reference ? join(recorded, "phase3") : local, suite);
  for (const key of ["suite", "version", "rounds", "quick"])
    assert.equal(current[key], old[key], suite + " " + key + " mismatch");
  assert.deepEqual(
    current.cases.map((c) => c.name),
    old.cases.map((c) => c.name),
  );
  if (suite === "engine")
    assert.deepEqual(current.details.workloads, old.details.workloads);
  else
    for (const key of ["orders", "fills", "sequence", "transfers"])
      assert.equal(current.details[key], old.details[key], key + " changed");
  for (const [i, c] of current.cases.entries()) {
    const baseline = old.cases[i];
    assert.equal(c.runs.length, baseline.runs.length);
    for (const [index, run] of c.runs.entries()) {
      for (const key of ["checksum", "executions", "count"])
        assert.equal(
          run[key],
          baseline.runs[index][key],
          key + " differs in " + c.name,
        );
      assert.ok(
        run.opsPerSecond > 0 &&
          run.p50Ms <= run.p95Ms &&
          run.p95Ms <= run.p99Ms,
        "Invalid sample",
      );
    }
  }
  data[suite] = { old, current };
}
const html = readFileSync(new URL("report.html", import.meta.url), "utf8");
const payload = JSON.stringify(data).replaceAll("<", "\\u003c");
mkdirSync(local, { recursive: true });
writeFileSync(
  join(local, "report.html"),
  html.replace("__DATA__", () => payload),
);
console.log("Saved .local/bench/report.html");
