import { runDemo } from "../../../kite/bridge";
import { DemoError } from "../../../kite/cex";
import { isView, needsAccount } from "../../../kite/catalog";

export const runtime = "nodejs";

// Coalesce only public data. Account requests must never share results.
const active = new Map<string, Promise<string>>();

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const view = params.get("view");
  const format = params.get("format") ?? "text";
  if (!isView(view) || !["text", "json"].includes(format)) {
    return Response.json(
      { error: "Unknown Kite view or format." },
      { status: 400 },
    );
  }
  const key = view + "/" + format;
  const personal = needsAccount(view);
  let result = personal
    ? runDemo(
        view,
        format === "json",
        request.headers.get("authorization") ?? undefined,
      )
    : active.get(key);
  if (!result) {
    result = runDemo(view, format === "json").finally(() => active.delete(key));
    active.set(key, result);
  }
  try {
    const output = await result;
    return Response.json(
      { output },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    const message =
      error instanceof DemoError
        ? error.message
        : "Kite could not load this view. Try again.";
    return Response.json(
      { error: message },
      { status: error instanceof DemoError ? error.status : 503 },
    );
  }
}
