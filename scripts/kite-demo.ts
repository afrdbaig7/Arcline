import { runDemo } from "../apps/client/src/kite/bridge";
import { isView, views } from "../apps/client/src/kite/catalog";

const [view = "quote", format] = process.argv.slice(2);
if (!isView(view) || (format && format !== "--json")) {
  console.error(
    "Usage: bun run kite:demo [" + Object.keys(views).join("|") + "] [--json]",
  );
  process.exit(1);
}

try {
  const token = process.env.CEX_TOKEN;
  console.log(
    await runDemo(
      view,
      format === "--json",
      token ? "Bearer " + token : undefined,
    ),
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : "Kite demo failed");
  process.exitCode = 1;
}
