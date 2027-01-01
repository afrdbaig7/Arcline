import SimulationNotice from "@/components/simulation-notice";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AuthContextProvider } from "@/context/auth";
import { Toaster } from "sonner";

const sans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

const title = "Arcline — Paper trading platform";
const description =
  "Practice trading with virtual funds, a real-time order book and a built-in command terminal.";

export const metadata: Metadata = {
  title: { default: title, template: "%s | Arcline" },
  applicationName: "Arcline",
  description,
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000",
  ),
  openGraph: {
    title,
    description,
    type: "website",
    siteName: "Arcline",
    images: "/arcline-bull.png",
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: "/arcline-bull.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#060707",
  colorScheme: "dark",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} antialiased`}>
      <body>
        <AuthContextProvider>
          <SimulationNotice />
          {children}
        </AuthContextProvider>
        <Toaster theme="dark" richColors closeButton />
      </body>
    </html>
  );
}
