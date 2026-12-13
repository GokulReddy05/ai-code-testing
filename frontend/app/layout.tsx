import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { Suspense } from "react";
import { Sidebar } from "@/components/Sidebar";
import "./globals.css";

const plexSans = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-plex-sans" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-plex-mono" });

export const metadata: Metadata = {
  title: "TestingTool",
  description: "Writes tests for your code and decides, for every failing test, whether the test or the code is wrong.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${plexSans.variable} ${plexMono.variable}`}>
      <body className="min-h-dvh bg-paper text-ink antialiased">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-50 focus:rounded-input focus:bg-white focus:px-3 focus:py-1"
        >
          Skip to content
        </a>
        <div className="flex min-h-dvh flex-col lg:flex-row">
          {/* The ink column fills the page height; the sidebar inside it stays in view while the page scrolls. */}
          <div className="bg-ink lg:w-60 lg:shrink-0">
            <Suspense fallback={<div className="h-14 lg:h-dvh" />}>
              <Sidebar />
            </Suspense>
          </div>
          <main id="main" className="flex min-w-0 flex-1 flex-col">
            {children}
          </main>
        </div>
      </body>
    </html>
  );
}
