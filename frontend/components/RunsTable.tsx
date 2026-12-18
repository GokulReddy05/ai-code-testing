"use client";
/** A table of test runs (Home shows the latest few, All runs shows every one). */
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatPct } from "@/lib/format";
import { runSource, type RunSummary } from "@/lib/run-source";

export function useRuns(): { runs: RunSummary[] | null; error: string | null } {
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    runSource
      .list()
      .then((r) => alive && setRuns(r))
      .catch((e: unknown) => {
        if (!alive) return;
        setRuns([]);
        setError(`Could not load runs. ${e instanceof Error ? e.message : String(e)} Check that the TestingTool API is running.`);
      });
    return () => {
      alive = false;
    };
  }, []);
  return { runs, error };
}

export function RunStatus({ run }: { run: RunSummary }) {
  if (run.state === "running") return <span className="text-cobalt">◌ Running</span>;
  if (run.state === "failed") return <span className="text-ink-muted">! Did not finish</span>;
  if (run.tested === 0) return <span className="text-ink-muted">! Nothing tested</span>;
  if (run.bugs > 0)
    return (
      <span className="font-medium text-carmine">
        ● {run.bugs} possible {run.bugs === 1 ? "bug" : "bugs"}
      </span>
    );
  return <span>✓ No bugs found</span>;
}

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
}

export function RunsTable({ runs, limit }: { runs: RunSummary[]; limit?: number }) {
  const shown = limit ? runs.slice(0, limit) : runs;
  return (
    <div className="overflow-x-auto rounded-panel border border-rule bg-surface">
      <table className="w-full min-w-[560px] border-collapse text-left" data-testid="runs-table">
        <thead>
          <tr className="border-b border-rule bg-paper text-caption text-ink-muted">
            <th scope="col" className="px-4 py-2 font-normal">
              File tested
            </th>
            <th scope="col" className="px-4 py-2 font-normal">
              Result
            </th>
            <th scope="col" className="px-4 py-2 font-normal">
              Code tested
            </th>
            <th scope="col" className="px-4 py-2 font-normal">
              Started
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.runId} className="border-b border-rule last:border-0 hover:bg-paper">
              <td className="px-4 py-2.5">
                <Link href={`/runs/${encodeURIComponent(r.runId)}`} className="font-mono text-[13px] font-medium text-cobalt hover:underline">
                  {r.fileName}
                </Link>
              </td>
              <td className="px-4 py-2.5">
                <RunStatus run={r} />
              </td>
              <td className="px-4 py-2.5">{r.coverage ? `${formatPct(r.coverage.line)} of lines` : "–"}</td>
              <td className="px-4 py-2.5 text-ink-muted">{when(r.startedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
