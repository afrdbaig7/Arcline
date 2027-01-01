import { spawnSync } from "node:child_process";
for (const app of [
  "packages/common",
  "packages/db",
  "packages/redis",
  "apps/engine",
  "apps/http",
  "apps/db-worker",
  "apps/ws",
  "packages/terminal",
  "apps/client",
]) {
  const result = spawnSync(
    "bun",
    ["x", "--no-install", "tsc", "--noEmit", "-p", app],
    { stdio: "inherit", windowsHide: true },
  );
  if (result.status !== 0) process.exit(result.status ?? 1);
}
