"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import axios from "axios";
import { HTTP_URL } from "@/utils";
import Energy from "@/components/energy";
import Logo from "@/components/logo";
import { toast } from "sonner";
import Image from "next/image";
import Link from "next/link";

type mode = "signin" | "signup";

import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
} from "lucide-react";
import styles from "./auth.module.css";

export default function Auth() {
  const [visible, setVisible] = useState(false);
  const [mode, setMode] = useState<mode>("signup");
  const [email, setEmail] = useState<string>("");
  const [password, setPassword] = useState<string>("");

  const router = useRouter();

  const toggleMode = () => {
    setMode((p) => (p === "signin" ? "signup" : "signin"));
  };

  const signup = async () => {
    const res = await axios.post(
      `${HTTP_URL}/signup`,
      { email, password },
      { validateStatus: () => true },
    );

    if (res.status > 201) {
      toast.error(res.data.message);
      return false;
    }
    return true;
  };

  const signin = async () => {
    const res = await axios.post(
      `${HTTP_URL}/signin`,
      { email, password },
      { validateStatus: () => true },
    );

    if (res.status <= 201) {
      localStorage.setItem("token", res.data.token);
      router.push("/trade/INR-AXIS");
      return;
    }

    toast.error(res.data.message);
  };

  const handleAuth = async () => {
    if (mode === "signup") {
      const res = await signup();
      if (res) signin();
      else return;
    } else {
      signin();
    }
  };

  const login = mode === "signin";
  return (
    <main className={styles.auth}>
      <section className={styles.cover}>
        <Logo />
        <Image
          src="/arcline-bull.png"
          alt=""
          width={1536}
          height={1024}
          sizes="55vw"
          preload
        />
        <div className={styles.orbit}>
          <Energy />
        </div>
        <div className={styles.caption}>
          <span className="eyebrow">
            <i className="dot" />
            Paper trading
          </span>
          <h2>
            Build your skills.
            <br />
            <em>Trade with Arcline.</em>
          </h2>
        </div>
      </section>
      <section className={styles.panel}>
        <Link className={styles.back} href="/">
          <ArrowLeft size={16} /> Back home
        </Link>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void handleAuth();
          }}
        >
          <span className="eyebrow">
            <i className="dot" />
            Paper account
          </span>
          <h1 key={mode}>{login ? "Welcome back" : "Create account"}</h1>
          <p>
            {login
              ? "Log in to your Arcline trading desk."
              : "Your practice wallet comes with virtual funds."}
          </p>
          {!login && (
            <div className={styles.wallet}>
              <div>
                Starting cash<b>₹1,00,000</b>
              </div>
              <div>
                Starting position<b>1,000 AXIS</b>
              </div>
            </div>
          )}
          <label htmlFor="email">Email address</label>
          <div className={styles.field}>
            <Mail size={18} />
            <input
              id="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              type="email"
              name="email"
              placeholder="you@example.com"
              autoComplete="email"
            />
          </div>
          <label htmlFor="password">Password</label>
          <div className={styles.field}>
            <LockKeyhole size={18} />
            <input
              id="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type={visible ? "text" : "password"}
              autoComplete={login ? "current-password" : "new-password"}
              name="password"
              placeholder={login ? "Enter password" : "Choose a password"}
            />
            <button
              type="button"
              className="icon-btn"
              aria-label={visible ? "Hide password" : "Show password"}
              onClick={() => setVisible(!visible)}
            >
              {visible ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>

          <button className="btn primary w-full mt-7" type="submit">
            {login ? "Log in" : "Create account"} <ArrowRight size={18} />
          </button>
          <p className={styles.swap}>
            {login ? "New to Arcline?" : "Already have an account?"}{" "}
            <button
              type="button"
              onClick={() => {
                toggleMode();
                setVisible(false);
              }}
            >
              {login ? "Create account" : "Log in"}
            </button>
          </p>
        </form>
      </section>
    </main>
  );
}
