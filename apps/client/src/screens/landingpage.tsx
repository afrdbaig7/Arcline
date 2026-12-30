"use client";
import Footer from "@/components/footer";
import Header from "@/components/header";
import Hero from "@/components/hero";
import TerminalLinks from "@/components/terminal-links";
import Guide from "@/components/guide";
import { useSnapshot } from "@/components/market";

export default function Landing() {
  const snapshot = useSnapshot();
  return (
    <div id="top">
      <Header />
      <main>
        <Hero snapshot={snapshot} />
        <TerminalLinks snapshot={snapshot} />
        <Guide />
      </main>
      <Footer />
    </div>
  );
}
