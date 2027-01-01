import simPorts from "../packages/terminal/ports.json" with { type: "json" };
import { createRequire } from "node:module";
// Run a private Arcline demo on this computer. Never connect to an existing database.
import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  statSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, createConnection } from "node:net";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { downloadArchive } from "./releases.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const benchmarking = process.argv[2] === "bench";
const testing = benchmarking || process.argv[2] === "test";
const testSimulation = process.argv[2] === "sim-test";
const sim = testSimulation || process.argv[2] === "sim";
const ports = sim
  ? simPorts
  : testing
    ? { web: 13000, api: 14000, ws: 18080, pg: 25432, redis: 26379 }
    : { web: 3000, api: 4000, ws: 8080, pg: 15432, redis: 16379 };
const work =
  testing || sim
    ? mkdtempSync(join(tmpdir(), sim ? "arcline-sim-" : "arcline-test-"))
    : join(root, ".local", "demo");
const pgData = join(work, "postgres");
const host = "127.0.0.1";
const stopFile =
  sim || process.argv[2] === "sim-stop"
    ? join(root, ".local", "simulation.stop")
    : join(work, "stop");
const windows = process.platform === "win32";
const children = new Set();
let pgStarted = false;
let stopping = false;
let receiver;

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

function start(cmd, args, cwd, env, finite = false) {
  const child = spawn(cmd, args, {
    cwd,
    stdio: "inherit",
    env: { ...process.env, ...env },
    windowsHide: true,
  });
  children.add(child);
  child.once("error", fail);
  child.once("exit", (code) => {
    if (!children.delete(child)) return;
    if (finite && code === 0) return;
    if (!stopping) fail(new Error(`${cmd} stopped (${code})`));
  });
  return child;
}

function stop() {
  if (stopping) return;
  stopping = true;
  receiver?.close();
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
  if (sim && process.argv.includes("--help")) {
    run("bun", ["scripts/liquidity.ts", "--help"]);
    return;
  }
  await Promise.all(Object.values(ports).map(checkFree));
  if (sim) mkdirSync(join(root, ".local"), { recursive: true });
  mkdirSync(work, { recursive: true, mode: 0o700 });
  if (existsSync(stopFile)) unlinkSync(stopFile);
  run(ctl, ["--version"]);
  const redis = await redisBin();
  run(redis, ["--version"]);
  const buildId = join(root, "apps/client/.next/BUILD_ID");
  if (
    !benchmarking &&
    (!existsSync(buildId) ||
      statSync(join(root, "apps/client/src/app/console/page.tsx")).mtimeMs >
        statSync(buildId).mtimeMs ||
      !existsSync(join(root, "apps/client/.next/server/app/console/page.js")))
  )
    run("bun", ["run", "build"]);
  const role =
    testing || sim ? "arcline" : process.env.ARCLINE_DB_USER || "arcline";

  const password = secret("postgres.pass");
  if (!existsSync(join(pgData, "PG_VERSION"))) {
    run(join(pg, "initdb"), [
      "-D",
      pgData,
      "-U",
      role,
      "--pwfile=" + join(work, "postgres.pass"),
      "--auth=scram-sha-256",
      "--no-locale",
      "-E",
      "UTF8",
    ]);
  }
  const startPostgres = () => {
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
  };
  startPostgres();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  if (testing && !benchmarking)
    receiver = await (await import("./monitor-receiver.mjs")).receiver();
  const services = {
    ...(sim
      ? {
          WEB_ORIGINS:
            "http://127.0.0.1:" + ports.web + ",http://localhost:" + ports.web,
          OTEL_SDK_DISABLED: "true",
          ARCLINE_ALERT_WEBHOOK: "",
        }
      : {}),
    ...(testing
      ? (receiver?.env ?? {
          OTEL_SDK_DISABLED: "true",
          ARCLINE_ALERT_WEBHOOK: "",
        })
      : {}),
    DATABASE_URL: `postgresql://${encodeURIComponent(role)}:${password}@${host}:${ports.pg}/postgres`,
    REDIS_URL: "redis://" + host + ":" + ports.redis,
    ARCLINE_BIND_HOST: host,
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

  const startRedis = () =>
    start(
      redis,
      [
        "--bind",
        host,
        "--port",
        String(ports.redis),
        "--loglevel",
        "warning",
        ...(testing || sim ? ["--save", "", "--appendonly", "no"] : []),
      ],
      work,
    );
  let cache = startRedis();
  await ready(ports.redis);
  const startApp = (app) =>
    start(
      "bun",
      ["run", join(root, "apps", app, app === "http" ? "bin.ts" : "index.ts")],
      work,
      services,
    );
  let engine = startApp("engine");
  for (const app of ["ws", "db-worker", "http"]) startApp(app);
  await Promise.all([ready(ports.api), ready(ports.ws)]);
  if (benchmarking) {
    const { benchmark } = await import("./bench/exchange.mjs");
    await benchmark(ports, services, root);
    stop();
    return;
  }
  if (!testing && !sim) {
    const { seedPractice } = await import("./practice.mjs");
    await seedPractice(work, join(pg, "psql"), password, ports, role);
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
    {},
  );
  await ready(ports.web);
  if (sim) {
    const worker = start(
      "bun",
      [
        join(root, "scripts/liquidity.ts"),
        ...(testSimulation
          ? ["block", "--steps", "24", "--interval", "500"]
          : process.argv.slice(3)),
      ],
      work,
      { ...services, ARCLINE_SIM_WORKER: "1" },
      true,
    );
    if (testSimulation) {
      const [status] = await once(worker, "exit", {
        signal: AbortSignal.timeout(180000),
      });
      if (status !== 0) throw Error("Simulation worker failed.");
      run("bun", ["scripts/verify-simulation.ts"]);
      run("bun", ["apps/engine/audit.ts"], {
        env: { ...process.env, ...services },
      });
      stop();
      return;
    }
    console.log(
      "Disposable simulation at http://127.0.0.1:" +
        ports.web +
        "/trade/INR-AXIS",
    );
    console.log(
      "Stop with bun run local:sim:stop or Ctrl+C. Accounts and data expire on shutdown.",
    );
    while (!stopping) {
      if (existsSync(stopFile)) {
        stop();
        break;
      }
      await wait(300);
    }
    return;
  }
  if (testing) {
    const { verifyExchange } = await import("./verify-exchange.mjs");
    // All process handles below belong to this disposable test cluster.
    const crash = async (child) => {
      const exited = once(child, "exit");
      children.delete(child);
      if (!child.kill("SIGKILL"))
        throw new Error("Failed to interrupt test service");
      await exited;
    };
    const capture = (binary, args, env = {}) =>
      spawnSync(binary, args, {
        cwd: root,
        env: { ...process.env, ...services, ...env },
        encoding: "utf8",
        windowsHide: true,
        timeout: 30000,
      });
    const controls = {
      receiver,
      async redeliver(command) {
        await crash(engine);
        // Model the Redis pending list after a database commit but before XACK.
        const { createClient } = createRequire(
          join(root, "packages/redis/package.json"),
        )("redis");
        const client = createClient({ url: services.REDIS_URL });
        await client.connect();
        try {
          const stream = "order-engine-stream";
          const id = await client.xAdd(stream, "*", {
            data: JSON.stringify(command),
          });
          const batch = await client.xReadGroup(
            "order-engine-group",
            "primary",
            { key: stream, id: ">" },
            { COUNT: 1 },
          );
          if (batch?.[0].messages[0].id !== id)
            throw new Error("Test command was not pending");
        } finally {
          client.destroy();
        }
        engine = startApp("engine");
      },
      async restartEngine() {
        await crash(engine);
        engine = startApp("engine");
      },
      async stopRedis() {
        await crash(cache);
      },
      async restartRedis() {
        cache = startRedis();
        await ready(ports.redis);
      },
      stopDatabase() {
        run(ctl, ["-D", pgData, "-m", "immediate", "-w", "stop"]);
        pgStarted = false;
      },
      startDatabase: startPostgres,
      audit: (replay = false) =>
        capture("bun", [
          "apps/engine/audit.ts",
          ...(replay ? ["--replay"] : []),
        ]),
      sql(query, expectFailure = false) {
        const r = capture(
          join(pg, "psql"),
          [
            "-X",
            "-qAt",
            "-v",
            "ON_ERROR_STOP=1",
            "-h",
            host,
            "-p",
            String(ports.pg),
            "-U",
            role,
            "-d",
            "postgres",
            "-c",
            query,
          ],
          { PGPASSWORD: password },
        );
        if (!expectFailure && r.status !== 0) throw new Error(r.stderr);
        if (
          expectFailure &&
          (r.status === 0 || !r.stderr.includes("append-only"))
        )
          throw new Error("Append-only protection failed: " + r.stderr);
        return r.stdout.trim();
      },
    };
    await verifyExchange(ports, controls);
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

if (process.argv[2] === "stop" || process.argv[2] === "sim-stop") {
  if (existsSync(dirname(stopFile))) writeFileSync(stopFile, "");
} else {
  await main().catch(fail);
  if (testing || sim) {
    // Only the randomly named, disposable cluster belongs to this run.
    rmSync(work, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 250,
    });
  }
}
