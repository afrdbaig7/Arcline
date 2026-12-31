import { notFound } from "next/navigation";
import { TradePage } from "@/screens/tradepage";

export const metadata = { title: "Trade" };
export default async function trade({
  params,
}: {
  params: Promise<{ symbol: string }>;
}) {
  const symbol = (await params).symbol;

  if (symbol !== "INR-AXIS" && symbol !== "INR-TATA") notFound();
  return <TradePage key={symbol} symbol={symbol} />;
}
