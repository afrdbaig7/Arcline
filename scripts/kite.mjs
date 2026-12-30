import { existsSync, chmodSync } from "node:fs";
import { downloadArchive } from "./releases.mjs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Pinned release builds contain Zerodha's defaults for interactive sign-in.
// The unmodified Rust source is also buildable separately with kite:build.
const version = "0.3.2";
const releases = {
  "win32-x64": [
    "x86_64-pc-windows-msvc.zip",
    "59efbd0fd7c7054fbff2371207265307a289031b19488084280a9b2a3983de86",
  ],
  "darwin-x64": [
    "x86_64-apple-darwin.tar.gz",
    "9f0d577f70b29d6a147242fbd4684ba2e00562c0457845f996b242bc9c4ffe4e",
  ],
  "darwin-arm64": [
    "aarch64-apple-darwin.tar.gz",
    "68218ecf5bf31774bb868e5fc226e12cec7d6302f32e145f5c0187886af7a6de",
  ],
  "linux-x64": [
    "x86_64-unknown-linux-musl.tar.gz",
    "0c1af8335bed52de329b9d0e14f61eac15d3b6d59296f745361eb6b7ab9c3774",
  ],
  "linux-arm64": [
    "aarch64-unknown-linux-musl.tar.gz",
    "db161a0515e1ec9645a1ccf5523ff341a05000941ffef1464c4cc88bbb318aac",
  ],
};

const dir = fileURLToPath(new URL("../.local/kite/", import.meta.url));
const name = process.platform === "win32" ? "kite.exe" : "kite";
const binary = join(dir, name);

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

async function install() {
  if (existsSync(binary)) return;
  const release = releases[process.platform + "-" + process.arch];
  if (!release)
    throw new Error(
      "No matching release. Use bun run kite:build and bun run kite:source.",
    );
  const [suffix, hash] = release;
  const url = `https://github.com/zerodha/kite-cli/releases/download/v${version}/kite-${version}-${suffix}`;
  await downloadArchive(url, hash, dir);
  chmodSync(binary, 0o755);
}

const [mode, ...args] = process.argv.slice(2);
if (mode === "build" || mode === "test") {
  const cwd = fileURLToPath(new URL("../apps/kite-cli/", import.meta.url));
  process.exitCode = run("cargo", [mode, "--locked", ...args], {
    cwd,
    env: {
      CARGO_INCREMENTAL: "0",
      CARGO_PROFILE_DEV_DEBUG: "0",
      ...process.env,
    },
  });
} else if (mode === "source") {
  process.exitCode = run(
    join(dir, "../../apps/kite-cli/target/debug", name),
    args,
  );
} else {
  await install();
  process.exitCode = run(binary, mode === "install" ? ["--version"] : args);
}
