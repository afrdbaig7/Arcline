import { readFileSync } from "node:fs";

async function main() {
  if (process.argv.includes("--local")) {
    const password = readFileSync(
      new URL("../../.local/demo/postgres.pass", import.meta.url),
      "utf8",
    ).trim();
    process.env.DATABASE_URL =
      "postgresql://" +
      encodeURIComponent(process.env.ARCLINE_DB_USER || "arcline") +
      ":" +
      encodeURIComponent(password) +
      "@127.0.0.1:15432/postgres";
  }
  if (!process.env.DATABASE_URL)
    throw new Error("Set DATABASE_URL or use --local with the running demo.");
  const { prisma } = await import("@repo/db/db");
  const { recover, report } = await import("./journal");
  const replayOnly = process.argv.includes("--replay");
  try {
    const state = await recover(!replayOnly);
    console.log(
      JSON.stringify({
        ok: true,
        mode: replayOnly ? "replay" : "reconcile",
        ...report(state),
        depth: {
          AXIS: state.engine.depth("AXIS"),
          TATA: state.engine.depth("TATA"),
        },
      }),
    );
  } finally {
    await prisma.$disconnect();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
