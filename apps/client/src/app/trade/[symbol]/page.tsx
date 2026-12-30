import { TradePage } from "@/screens/tradepage";

export const metadata = { title: "Trade" };
export default async function trade({
  params,
}: {
  params: Promise<{ symbol: string }>;
}) {
  const symbol = (await params).symbol;

  return <TradePage symbol={symbol} />;
}
