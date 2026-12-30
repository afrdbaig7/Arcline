import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import Header from "@/components/header";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <>
      <Header />
      <main className="wrap flex min-h-[70dvh] flex-col items-start justify-center gap-6">
        <span className="eyebrow">Error 404</span>
        <h1 className="text-5xl font-medium tracking-tighter sm:text-7xl">
          Page not found
        </h1>
        <p className="text-neutral-400">
          This page or market is unavailable on Arcline.
        </p>
        <Link className="btn primary" href="/">
          <ArrowLeft size={18} />
          Back to Arcline
        </Link>
      </main>
    </>
  );
}
