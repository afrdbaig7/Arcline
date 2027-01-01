import Header from "@/components/header";
import Terminal from "./terminal";

export const metadata = {
  title: "Arc Console",
  description:
    "Inspect both paper markets, preview orders and follow settlement in Arcline.",
};
export default async function ConsolePage({
  searchParams,
}: {
  searchParams: Promise<{ symbol?: string; view?: string }>;
}) {
  const { symbol, view } = await searchParams;
  return (
    <>
      <Header wide />
      <Terminal
        key={String(symbol) + ":" + String(view)}
        initial={symbol === "TATA" ? "TATA" : "AXIS"}
        view={
          view === "orders" ||
          view === "funds" ||
          view === "portfolio" ||
          view === "depth" ||
          view === "simulation"
            ? view
            : undefined
        }
      />
    </>
  );
}
