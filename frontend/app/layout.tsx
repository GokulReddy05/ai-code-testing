import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import Link from "next/link";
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
        <header className="border-b border-rule">
          <div className="mx-auto flex max-w-[1400px] items-baseline justify-between gap-4 px-4 py-3 sm:px-6">
            <Link href="/" className="text-section font-semibold tracking-tight">
              TestingTool
            </Link>
            <nav aria-label="Main">
              <Link href="/" className="text-ink-muted hover:text-ink">
                New run
              </Link>
            </nav>
          </div>
        </header>
        <main id="main" className="mx-auto max-w-[1400px] px-4 py-5 sm:px-6">
          {children}
        </main>
      </body>
    </html>
  );
}
