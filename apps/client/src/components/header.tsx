"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, ChevronDown, LogOut, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/context/auth";
import { tradePath } from "@/utils";
import Jump from "./jump";
import Logo from "./logo";
import { useHydrated } from "./use-hydrated";

const destinations = [
  ["Overview", "/"],
  ["Trading desk", tradePath],
  ["Arc Console", "/console"],
  ["Status", "/status"],
  ["How it works", "/#guide"],
];

export default function Header({
  action,
  wide = false,
  onLogout,
}: {
  action?: ReactNode;
  wide?: boolean;
  onLogout?: () => void;
}) {
  const path = usePathname();
  const auth = useAuth();
  const hydrated = useHydrated();
  const [menu, setMenu] = useState<"mobile" | "profile" | null>(null);
  const header = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    function outside(event: PointerEvent) {
      if (!header.current?.contains(event.target as Node)) setMenu(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenu(null);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);

  const toggle = (id: NonNullable<typeof menu>, button: HTMLButtonElement) => {
    trigger.current = button;
    setMenu(menu === id ? null : id);
  };

  return (
    <header className="site-header" ref={header}>
      <div className={wide ? "nav-shell workspace" : "nav-shell wrap"}>
        <Logo />
        <nav
          id="main-nav"
          aria-label="Main"
          className={menu === "mobile" ? "nav-links open" : "nav-links"}
        >
          {destinations.map(([label, href]) => (
            <Link
              key={href}
              href={href}
              aria-current={path === href ? "page" : undefined}
              onClick={() => setMenu(null)}
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="nav-actions">
          <Jump />
          {hydrated && auth?.isLoggedIn ? (
            <>
              {action}
              <button
                className="account-trigger"
                aria-label="Account menu"
                aria-expanded={menu === "profile"}
                onClick={(e) => toggle("profile", e.currentTarget)}
              >
                <span>
                  {auth.profile?.name?.charAt(0).toUpperCase() || "A"}
                </span>
                <ChevronDown size={15} />
              </button>
              {menu === "profile" && (
                <div className="profile-pop">
                  <b>{auth.profile?.name || "My account"}</b>
                  <small>{auth.profile?.id}</small>
                  <button
                    onClick={() => {
                      (onLogout ?? auth.logout)();
                      setMenu(null);
                    }}
                  >
                    <LogOut size={16} />
                    Log out
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <Link href="/#practice" className="nav-login">
                Practice
              </Link>
              <Link href="/auth" className="btn primary small">
                Register <ArrowUpRight size={16} />
              </Link>
            </>
          )}
          <button
            className="mobile-only nav-toggle"
            aria-label={
              menu === "mobile" ? "Close navigation" : "Open navigation"
            }
            aria-expanded={menu === "mobile"}
            aria-controls="main-nav"
            onClick={(e) => toggle("mobile", e.currentTarget)}
          >
            {menu === "mobile" ? <X /> : <Menu />}
          </button>
        </div>
      </div>
    </header>
  );
}
