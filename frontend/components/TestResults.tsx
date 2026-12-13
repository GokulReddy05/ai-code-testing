"use client";
/**
 * The Test results tab: every test the AI wrote, whether it passed, and for a failure what the
 * test expected, what the code did, and what the bug check decided. Rows expand in place.
 */
import { useState } from "react";
import { countTests, inFilter, STATUS_LABEL, type ResultFilter, type RunState, type TestState, type TestStatus } from "@/lib/run-state";

/** Colour means blame: only bug-check outcomes get a hue. A pass is ink with a check. */
const MARK: Record<TestStatus, { mark: string; className: string }> = {
  waiting: { mark: "○", className: "text-ink-muted" },
  passed: { mark: "✓", className: "text-ink" },
  repaired: { mark: "✓", className: "text-ink" },
  failed: { mark: "●", className: "text-ink" },
  "code-bug": { mark: "●", className: "text-carmine font-medium" },
  "test-bug": { mark: "●", className: "text-cobalt" },
  unsure: { mark: "◌", className: "text-ochre" },
  dropped: { mark: "–", className: "text-ink-muted" },
};

const FILTERS: Array<{ id: ResultFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "passed", label: "Passed" },
  { id: "failed", label: "Failed" },
  { id: "bugs", label: "Bugs" },
];

export function TestResults({ run, onOpenBug }: { run: RunState; onOpenBug: (testId: string) => void }) {
  const [filter, setFilter] = useState<ResultFilter>("all");
  const [open, setOpen] = useState<string | null>(null);
  const counts = countTests(run);
  const count: Record<ResultFilter, number> = { all: counts.total, passed: counts.passed, failed: counts.failed, bugs: counts.bugs };

  if (run.tests.length === 0) {
    return <p className="text-ink-muted">No tests yet. They appear here as soon as the first round writes them.</p>;
  }
  const shown = run.tests.filter((t) => inFilter(t.status, filter));

  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label="Show tests" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
            className="rounded-full border border-rule bg-surface px-3 py-1 hover:border-ink aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-white"
          >
            {f.label} {count[f.id]}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-panel border border-rule bg-surface">
        <table className="w-full border-collapse text-left sm:table-fixed" data-testid="test-results">
          <thead>
            <tr className="border-b border-rule bg-paper text-caption text-ink-muted">
              <th scope="col" className="hidden w-56 px-4 py-2 font-normal sm:table-cell">
                Result
              </th>
              <th scope="col" className="px-4 py-2 font-normal">
                Test
              </th>
              <th scope="col" className="hidden w-16 px-4 py-2 font-normal sm:table-cell">
                Type
              </th>
              <th scope="col" className="hidden w-20 px-4 py-2 font-normal sm:table-cell">
                Round
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-4 text-ink-muted">
                  No tests in this group.
                </td>
              </tr>
            ) : (
              shown.map((t) => <Row key={t.id} test={t} open={open === t.id} onToggle={() => setOpen(open === t.id ? null : t.id)} onOpenBug={onOpenBug} />)
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Row({ test, open, onToggle, onOpenBug }: { test: TestState; open: boolean; onToggle: () => void; onOpenBug: (id: string) => void }) {
  const m = MARK[test.status];
  return (
    <>
      <tr data-testid={`test-${test.id}`} data-status={test.status} className={`border-b border-rule align-top ${open ? "bg-paper" : "hover:bg-paper"}`}>
        <td className={`hidden px-4 py-2.5 sm:table-cell ${m.className}`}>
          <span aria-hidden className="mr-2 inline-block w-3">
            {m.mark}
          </span>
          {STATUS_LABEL[test.status]}
        </td>
        <td className="px-4 py-2.5">
          <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={`detail-${test.id}`} className="text-left break-words hover:underline">
            <span aria-hidden className="mr-1.5 inline-block w-3 text-ink-muted">
              {open ? "▾" : "▸"}
            </span>
            {test.name}
          </button>
          <span className={`mt-1 block pl-[1.125rem] text-caption sm:hidden ${m.className}`}>
            <span aria-hidden className="mr-1.5">
              {m.mark}
            </span>
            {STATUS_LABEL[test.status]}, round {test.round}
          </span>
        </td>
        <td className="hidden px-4 py-2.5 text-ink-muted sm:table-cell">{test.kind === "api" ? "API" : "Unit"}</td>
        <td className="hidden px-4 py-2.5 text-ink-muted sm:table-cell">{test.round}</td>
      </tr>
      {open && (
        <tr id={`detail-${test.id}`} className="border-b border-rule bg-paper">
          <td colSpan={4} className="px-4 pt-1 pb-4">
            <Detail test={test} onOpenBug={onOpenBug} />
          </td>
        </tr>
      )}
    </>
  );
}

function Detail({ test, onOpenBug }: { test: TestState; onOpenBug: (id: string) => void }) {
  const v = test.verdict;
  const repair = test.repairHistory.at(-1);
  return (
    <div className="flex flex-col gap-4 pl-5" data-testid="test-detail">
      {test.assertion && (
        <dl className="grid gap-3 sm:grid-cols-2" data-testid="assertion">
          <div className="flex flex-col gap-1 rounded-input border border-rule bg-surface p-3">
            <dt className="text-caption text-ink-muted">The test expected</dt>
            <dd className="font-mono text-[13px] break-all">{test.assertion.expected}</dd>
          </div>
          <div className="flex flex-col gap-1 rounded-input border border-rule bg-surface p-3">
            <dt className="text-caption text-ink-muted">Your code gave</dt>
            <dd className="font-mono text-[13px] break-all">{test.assertion.actual}</dd>
          </div>
        </dl>
      )}
      {!test.assertion && test.message && (
        <p className="font-mono text-[13px] break-words" data-testid="failure-message">
          {test.message}
        </p>
      )}

      {v && (
        <div className="flex flex-col gap-1">
          <p>
            <span className="font-medium">Bug check: </span>
            <span className={v.verdict === "code-bug" ? "font-medium text-carmine" : v.verdict === "test-bug" ? "text-cobalt" : "text-ochre"}>
              {v.verdict === "code-bug" ? "bug in your code" : v.verdict === "test-bug" ? "the test was wrong" : "not sure, please review"}
            </span>{" "}
            <span className="text-ink-muted">({v.votes.filter((x) => x.verdict === v.verdict).length} of 3 checks agreed)</span>
          </p>
          <p className="max-w-[80ch]">{v.evidence}</p>
          <button type="button" onClick={() => onOpenBug(test.id)} className="w-fit text-cobalt hover:underline">
            See the full bug check
          </button>
        </div>
      )}

      {repair?.before !== undefined && repair.after !== undefined && (
        <div className="flex flex-col gap-2" data-testid="repair-history">
          <p className="font-medium">How the wrong test was {repair.outcome === "fixed" ? "fixed" : repair.outcome === "dropped" ? "removed" : "changed"}</p>
          <pre className="overflow-x-auto rounded-input border border-rule bg-surface px-3 py-2 font-mono text-[13px] whitespace-pre-wrap break-all">
            <span className="mr-2 font-sans text-caption text-ink-muted">Before</span>
            {repair.before}
          </pre>
          <pre className="overflow-x-auto rounded-input border border-ink bg-surface px-3 py-2 font-mono text-[13px] whitespace-pre-wrap break-all">
            <span className="mr-2 font-sans text-caption text-ink-muted">After</span>
            {repair.after}
          </pre>
        </div>
      )}

      <details className="rounded-input border border-rule bg-surface">
        <summary className="cursor-pointer px-3 py-2">Test code</summary>
        <pre tabIndex={0} aria-label="Test code" className="overflow-x-auto px-3 pb-3 font-mono text-[13px] whitespace-pre-wrap break-words">
          {test.code}
        </pre>
      </details>
      {test.stack && (
        <details className="rounded-input border border-rule bg-surface">
          <summary className="cursor-pointer px-3 py-2">Stack trace</summary>
          <pre tabIndex={0} aria-label="Stack trace" className="overflow-x-auto px-3 pb-3 font-mono text-[12px] whitespace-pre-wrap">
            {test.stack}
          </pre>
        </details>
      )}
    </div>
  );
}
