import type { Metadata } from "next";
import { isView } from "@/kite/catalog";
import KiteTerminal from "./terminal";

export const metadata: Metadata = { title: "Arc Console" };

export default async function KitePage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const { view } = await searchParams;
  return (
    <KiteTerminal
      key={String(view)}
      initial={typeof view === "string" && isView(view) ? view : "quote"}
    />
  );
}
