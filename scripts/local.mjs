// Run a private CEX demo on this computer. Never connect to an existing database.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, createConnection } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { downloadArchive } from "./releases.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const testing = process.argv[2] === "test";
const ports = testing
  ? { web: 13000, api: 14000, ws: 18080, pg: 25432, redis: 26379 }
  : { web: 3000, api: 4000, ws: 8080, pg: 15432, redis: 16379 };
const work = testing
  ? mkdtempSync(join(tmpdir(), "cex-test-"))
  : join(root, ".local", "demo");
const pgData = join(work, "postgres");
const host = "127.0.0.1";
const stopFile = join(work, "stop");
const windows = process.platform === "win32";
const children = new Set();
let pgStarted = false;
let stopping = false;

function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, {
    cwd: root,
    stdio: "inherit",
    windowsHide: true,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${cmd} exited with code ${result.status}`);
}

function pgBin() {
  if (process.env.PGBIN) return process.env.PGBIN;
  if (!windows) return "";
  const parent = join(process.env.ProgramFiles, "PostgreSQL");
  if (!existsSync(parent)) return "";
  const version = readdirSync(parent)
    .filter((v) => existsSync(join(parent, v, "bin", "pg_ctl.exe")))
    .sort((a, b) => Number(b) - Number(a))[0];
  return version ? join(parent, version, "bin") : "";
}

const pg = pgBin();
const ctl = join(pg, "pg_ctl");

async function redisBin() {
  if (process.env.REDIS_SERVER) return process.env.REDIS_SERVER;
  if (!windows || process.arch !== "x64") return "redis-server";
  const name = "Redis-8.12.2-Windows-x64-msys2";
  const dir = join(root, ".local", "redis");
  const binary = join(dir, name, "redis-server.exe");
  if (!existsSync(binary)) {
    await downloadArchive(
      "https://github.com/redis-windows/redis-windows/releases/download/8.12.2/" +
        name +
        ".zip",
      "885bbe7c561448d65b7330a74b173a215a9003ef6299eaf765d6e0f9f775c16a",
      dir,
    );
  }
  return binary;
}

function start(cmd, args, cwd, env) {
  const child = spawn(cmd, args, {
    cwd,
    stdio: "inherit",
    env: { ...process.env, ...env },
    windowsHide: true,
  });
  children.add(child);
  child.once("error", fail);
  child.once("exit", (code) => {
    children.delete(child);
    if (!stopping) fail(new Error(`${cmd} stopped (${code})`));
  });
}

function stop() {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  if (pgStarted) run(ctl, ["-D", pgData, "-m", "fast", "-w", "stop"]);
}

function fail(error) {
  if (stopping) return;
  console.error(error);
  process.exitCode = 1;
  stop();
}

function checkFree(port) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", () =>
      reject(
        new Error(
          `Local port ${port} is in use. Another instance may already be running.`,
        ),
      ),
    );
    server.listen(port, host, () => server.close(resolve));
  });
}

async function ready(port) {
  for (let i = 0; i < 120 && !stopping; ++i) {
    const connected = await new Promise((resolve) => {
      const socket = createConnection({ host, port });
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => resolve(false));
    });
    if (connected) return;
    await wait(250);
  }
  throw new Error(`Service on port ${port} did not start.`);
}

function secret(file) {
  const path = join(work, file);
  if (!existsSync(path))
    writeFileSync(path, randomBytes(32).toString("hex"), {
      mode: 0o600,
      flag: "wx",
    });
  return readFileSync(path, "utf8").trim();
}

async function main() {
  await Promise.all(Object.values(ports).map(checkFree));
  mkdirSync(work, { recursive: true, mode: 0o700 });
  if (existsSync(stopFile)) unlinkSync(stopFile);
  run(ctl, ["--version"]);
  const redis = await redisBin();
  run(redis, ["--version"]);
  run("bun", [
    "run",
    existsSync(join(root, "apps/client/.next/prerender-manifest.json")) &&
    existsSync(join(root, "apps/client/.next/BUILD_ID"))
      ? "kite:install"
      : "build",
  ]);

  const password = secret("postgres.pass");
  if (!existsSync(join(pgData, "PG_VERSION"))) {
    run(join(pg, "initdb"), [
      "-D",
      pgData,
      "-U",
      "cex",
      "--pwfile=" + join(work, "postgres.pass"),
      "--auth=scram-sha-256",
      "--no-locale",
      "-E",
      "UTF8",
    ]);
  }
  run(ctl, [
    "-D",
    pgData,
    "-l",
    join(work, "postgres.log"),
    "-o",
    "-p " + ports.pg + " -h " + host,
    "-w",
    "start",
  ]);
  pgStarted = true;
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const services = {
    DATABASE_URL: `postgresql://cex:${password}@${host}:${ports.pg}/postgres`,
    REDIS_URL: "redis://" + host + ":" + ports.redis,
    CEX_BIND_HOST: host,
    HTTP_PORT: String(ports.api),
    WS_PORT: String(ports.ws),
    ARCLINE_ENGINE_DIR: work,
    ARCLINE_PRACTICE: testing ? "0" : "1",
    JWT_SECRET: secret("jwt.key"),
    NODE_ENV: "development",
  };
  run("bun", ["x", "--no-install", "prisma", "migrate", "deploy"], {
    cwd: join(root, "packages/db"),
    env: { ...process.env, DATABASE_URL: services.DATABASE_URL },
  });

  start(
    redis,
    ["--bind", host, "--port", String(ports.redis), "--loglevel", "warning"],
    work,
  );
  await ready(ports.redis);
  for (const app of ["engine", "ws", "db-worker", "http"]) {
    start(
      "bun",
      ["run", join(root, "apps", app, app === "http" ? "bin.ts" : "index.ts")],
      work,
      services,
    );
  }
  await Promise.all([ready(ports.api), ready(ports.ws)]);
  if (!testing) {
    const { seedPractice } = await import("./practice.mjs");
    await seedPractice(work, join(pg, "psql"), password, ports);
  }
  start(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "-H",
      host,
      "-p",
      String(ports.web),
    ],
    join(root, "apps/client"),
    {
      CEX_HTTP_URL: "http://" + host + ":" + ports.api,
    },
  );
  await ready(ports.web);
  if (testing) {
    const { verifyExchange } = await import("./verify-exchange.mjs");
    await verifyExchange(ports);
    stop();
    return;
  }
  console.log("Arcline is ready at http://localhost:3000");
  console.log("Press Ctrl+C or use bun run local:stop to shut down this demo.");
  const timer = setInterval(() => {
    if (existsSync(stopFile)) stop();
  }, 750);
  timer.unref();
}

if (process.argv[2] === "stop") {
  if (existsSync(work)) writeFileSync(stopFile, "");
} else {
  await main().catch(fail);
  if (testing) {
    // Only the new, randomly named test cluster belongs to this run.
    rmSync(work, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 250,
    });
  }
}
