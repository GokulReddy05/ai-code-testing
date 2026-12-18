"use client";
/**
 * The app's navigation (docs/UI-DESIGN.md 3b): product name, New run, Recent runs, and today's
 * AI calls left. On wide screens a dark column on the left; on narrow screens a top bar whose
 * "Runs" button opens the same list.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { runSource, type RunSummary } from "@/lib/run-source";
import { useRun } from "@/lib/run-store";
import { formatCount } from "@/lib/format";

const NAV = [
  { href: "/", label: "Home", icon: "⌂" },
  { href: "/new", label: "New test run", icon: "+" },
  { href: "/runs", label: "All runs", icon: "≡" },
];

/** The mark and one short fact for a run row. Colour means blame: only a possible bug is carmine. */
function describe(r: RunSummary): { mark: string; markClass: string; fact: string } {
  if (r.state === "running") return { mark: "◌", markClass: "text-sidebar-text", fact: "Running" };
  if (r.state === "failed") return { mark: "!", markClass: "text-sidebar-text", fact: "Failed to finish" };
  if (r.tested === 0) return { mark: "!", markClass: "text-sidebar-text", fact: "Nothing tested" };
  if (r.bugs > 0) return { mark: "●", markClass: "text-[#f0738c]", fact: `${r.bugs} possible ${r.bugs === 1 ? "bug" : "bugs"}` };
  return { mark: "✓", markClass: "text-sidebar-text", fact: "No bugs found" };
}

/** "19:07" today, "12 Dec" before. */
function shortTime(iso: string): string {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false }) : d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function useRecentRuns(current: string | null, currentDone: boolean): RunSummary[] | null {
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      runSource
        .list()
        .then((r) => alive && setRuns(r))
        .catch(() => alive && setRuns([]));
    void load();
    // Refresh while a run is going, so its row updates.
    const id = current && !currentDone ? setInterval(load, 4000) : undefined;
    return () => {
      alive = false;
      if (id) clearInterval(id);
    };
  }, [current, currentDone]);
  return runs;
}

export function Sidebar() {
  const pathname = usePathname();
  const match = /^\/runs\/([^/]+)$/.exec(pathname);
  const current = match ? decodeURIComponent(match[1]!) : null;
  const run = useRun(current);
  const done = run.stopped !== undefined || run.failed !== undefined;
  const runs = useRecentRuns(current, done);
  const [open, setOpen] = useState(false);
  const callsLeft = run.budget?.dailyCallsRemaining ?? null;

  const list = (
    <nav aria-label="Recent runs" className="flex min-h-0 flex-1 flex-col">
      <h2 className="px-4 pb-1 text-caption text-sidebar-text">Recent runs</h2>
      {runs === null ? (
        <p className="px-4 py-2 text-caption text-sidebar-text">Loading…</p>
      ) : runs.length === 0 ? (
        <p className="px-4 py-2 text-caption text-sidebar-text">No runs yet. Start one to see it here.</p>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto pb-2 [scrollbar-color:var(--color-sidebar-hover)_transparent] [scrollbar-width:thin]" data-testid="recent-runs">
          {runs.map((r) => {
            const d = describe(r);
            const isCurrent = r.runId === current;
            return (
              <li key={r.runId}>
                <Link
                  href={`/runs/${encodeURIComponent(r.runId)}`}
                  aria-current={isCurrent ? "page" : undefined}
                  onClick={() => setOpen(false)}
                  className="grid grid-cols-[1rem_1fr] gap-x-2 px-4 py-1.5 hover:bg-sidebar-hover aria-[current=page]:bg-sidebar-hover"
                >
                  <span aria-hidden className={`${d.markClass} leading-5`}>
                    {d.mark}
                  </span>
                  <span className="min-w-0 truncate font-medium text-white">{r.fileName}</span>
                  <span className="col-start-2 flex justify-between gap-2 text-caption text-sidebar-text">
                    <span>{d.fact}</span>
                    <time dateTime={r.startedAt}>{shortTime(r.startedAt)}</time>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </nav>
  );

  return (
    <aside className="flex shrink-0 flex-col bg-ink text-white lg:sticky lg:top-0 lg:h-dvh lg:w-60" aria-label="Navigation">
      <div className="flex items-center justify-between gap-3 px-4 py-3 lg:py-4">
        <Link href="/" className="text-section font-semibold tracking-tight">
          TestingTool
        </Link>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls="sidebar-menu"
          className="rounded-input border border-sidebar-text/40 px-3 py-1.5 lg:hidden"
        >
          Menu
        </button>
      </div>
      <div id="sidebar-menu" className={`${open ? "flex" : "hidden"} min-h-0 flex-1 flex-col lg:flex`}>
        <nav aria-label="Main" className="px-2 pb-3">
          <ul className="flex flex-col gap-0.5">
            {NAV.map((n) => {
              const active = n.href === "/" ? pathname === "/" : n.href === "/runs" ? pathname === "/runs" : pathname.startsWith(n.href);
              return (
                <li key={n.href}>
                  <Link
                    href={n.href}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-2.5 rounded-input px-2 py-1.5 text-sidebar-text hover:bg-sidebar-hover hover:text-white aria-[current=page]:bg-sidebar-hover aria-[current=page]:font-medium aria-[current=page]:text-white"
                  >
                    <span aria-hidden className="w-4 text-center">
                      {n.icon}
                    </span>
                    {n.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="flex max-h-[45dvh] min-h-0 flex-col border-t border-sidebar-hover pt-3 lg:max-h-none lg:flex-1">{list}</div>
      </div>
      {callsLeft !== null && (
        <p className="hidden border-t border-sidebar-hover px-4 py-3 text-caption text-sidebar-text lg:block" data-testid="calls-left">
          {formatCount(callsLeft)} AI calls left today
        </p>
      )}
    </aside>
  );
}
