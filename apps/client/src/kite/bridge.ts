import { execFile } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { basename, resolve } from "node:path";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { cexResponse, DemoError } from "./cex";
import quote from "../../../kite-cli/mock_responses/quote.json";
import holdings from "../../../kite-cli/mock_responses/holdings.json";
import positions from "../../../kite-cli/mock_responses/positions.json";
import orders from "../../../kite-cli/mock_responses/orders.json";
import margins from "../../../kite-cli/mock_responses/margins.json";
import { isCex, views, type View } from "./catalog";

const fixtures = {
  quote: ["/quote", quote],
  holdings: ["/portfolio/holdings", holdings],
  positions: ["/portfolio/positions", positions],
  orders: ["/orders", orders],
  margins: ["/user/margins", margins],
} as const;

function kitePath() {
  const cwd = process.cwd();
  const root =
    basename(cwd) === "client"
      ? resolve(/* turbopackIgnore: true */ cwd, "../..")
      : cwd;
  const exe = process.platform === "win32" ? "kite.exe" : "kite";
  const source = resolve(root, "apps/kite-cli/target/debug", exe);
  const release = resolve(root, ".local/kite", exe);
  if (existsSync(release)) return release;
  if (existsSync(source)) return source;
  throw new DemoError(
    "Kite is missing. Run bun run kite:install in the project folder.",
  );
}

// Run the real CLI against one authenticated, short-lived loopback endpoint.
// Never forward a user's Kite config, credentials, proxy or commands.
export async function runDemo(
  view: View,
  json = false,
  authorization?: string,
) {
  const binary = kitePath();
  const [path, data] = isCex(view)
    ? await cexResponse(view, authorization)
    : fixtures[view];
  const payload = isCex(view) ? { status: "success", data } : data;
  const secret = randomUUID();
  const server = createServer((req, res) => {
    const requestPath = req.url?.split("?")[0];
    if (
      req.method !== "GET" ||
      requestPath !== path ||
      req.headers.authorization !== "token local-demo:" + secret
    ) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": "application/json",
      Connection: "close",
    });
    res.end(JSON.stringify(payload));
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Invalid address");
    const base = "127.0.0.1:" + address.port;
    const args = [...(json ? ["--json"] : []), ...views[view].args];
    const { stdout } = await promisify(execFile)(binary, args, {
      windowsHide: true,
      timeout: 8000,
      maxBuffer: 512 * 1024,
      env: {
        NODE_ENV: "production",
        SystemRoot: process.env.SystemRoot,
        KITE_API_ROOT: "http://" + base,
        KITE_TICKER_URL: "ws://" + base,
        KITE_API_KEY: "local-demo",
        KITE_USER_ID: "DEMO",
        KITE_ACCESS_TOKEN: secret,
        KITE_CONFIG: resolve(binary, "../cex-demo-config.json"),
        NO_COLOR: "1",
      },
    });
    return stdout.trimEnd();
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
