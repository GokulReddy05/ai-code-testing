"use client";
/** All runs: every test run, newest first. */
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { RunsTable, useRuns } from "@/components/RunsTable";

export default function AllRuns() {
  const { runs, error } = useRuns();
  return (
    <>
      <PageHeader
        title="All runs"
        lead="Every test run, newest first. Open one to see its tests and the bugs it found."
        action={
          <Link href="/new" className="rounded-input bg-cobalt px-5 py-2 font-medium text-white hover:bg-[#2148a9]">
            New test run
          </Link>
        }
      />
      <div className="px-4 py-6 sm:px-3">
        {error && (
          <p role="alert" className="mb-3 text-carmine">
            {error}
          </p>
        )}
        {runs === null ? (
          <p className="text-ink-muted">Loading runs…</p>
        ) : runs.length === 0 ? (
          <p className="text-ink-muted">No runs yet.</p>
        ) : (
          <RunsTable runs={runs} />
        )}
      </div>
    </>
  );
}
