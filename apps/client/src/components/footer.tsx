import Link from "next/link";
import { ArrowUp } from "lucide-react";
import Logo from "./logo";
import { tradePath } from "@/utils";

export default function Footer() {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="footer-row">
          <Logo />
          <nav aria-label="Footer">
            <Link href={tradePath}>Markets</Link>
            <Link href="/console">Arc Console</Link>
            <Link href="/#guide">How it works</Link>
          </nav>
          <a className="round-btn" href="#top" aria-label="Back to top">
            <ArrowUp size={18} />
          </a>
        </div>
        <div className="footer-note">
          <span>© {new Date().getFullYear()} Arcline</span>
          <span>All web trades use virtual funds.</span>
        </div>
      </div>
    </footer>
  );
}
