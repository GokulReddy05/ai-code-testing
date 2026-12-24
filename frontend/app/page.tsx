"use client";
/** Home: what TestingTool does and the latest runs (docs/UI-DESIGN.md 3c, 3j). */
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { RunsTable, useRuns } from "@/components/RunsTable";

export default function Home() {
  const { runs, error } = useRuns();
  return (
    <>
      <PageHeader
        title="Test your code"
        lead="TestingTool writes tests for your JavaScript or TypeScript, runs them safely round after round, and tells you which failures are possible bugs in your code."
        action={
          <Link href="/new" className="rounded-input bg-cobalt px-5 py-2 font-medium text-white hover:bg-[#2148a9]">
            New test run
          </Link>
        }
      />
      <div className="flex flex-col gap-8 px-4 py-6 sm:px-3">
        <section aria-labelledby="recent-title" className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-4">
            <h2 id="recent-title" className="text-section font-semibold">
              Recent runs
            </h2>
            <Link href="/runs" className="text-cobalt hover:underline">
              See all runs
            </Link>
          </div>
          {error && (
            <p role="alert" className="text-carmine">
              {error}
            </p>
          )}
          {runs === null ? (
            <p className="text-ink-muted">Loading runs…</p>
          ) : runs.length === 0 ? (
            <p className="rounded-panel border border-dashed border-rule bg-surface p-6 text-ink-muted">
              No runs yet. Start a{" "}
              <Link href="/new" className="text-cobalt hover:underline">
                new test run
              </Link>{" "}
              to see its results here.
            </p>
          ) : (
            <RunsTable runs={runs} limit={5} />
          )}
        </section>
      </div>
    </>
  );
}
