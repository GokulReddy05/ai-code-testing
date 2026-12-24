"use client";
/**
 * The Possible bugs tab: every test that still failed after 2 fixes, and the bug report export
 * (docs/UI-DESIGN.md 3d).
 */
import { bugReportMarkdown } from "@/lib/bug-report";
import { WhatToDo, WhyFailed } from "@/components/WhyFailed";
import { possibleBugs, type RunState, type TestState } from "@/lib/run-state";

export function BugsPanel({ run }: { run: RunState }) {
  const bugs = possibleBugs(run);

  function exportMarkdown() {
    const blob = new Blob([bugReportMarkdown(run)], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bug-report-${run.runId ?? "run"}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-[72ch] text-ink-muted">
        When a test fails, the AI first assumes the test is wrong and tries to fix it, at most twice. A test that still fails after
        that is listed here: it most likely shows a bug in your code.
      </p>

      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 className="text-section font-medium">Possible bugs in your code ({bugs.length})</h3>
        <button
          onClick={exportMarkdown}
          disabled={bugs.length === 0}
          className="rounded-input bg-cobalt px-4 py-2 font-medium text-white hover:bg-[#2148a9] disabled:cursor-not-allowed disabled:bg-rule disabled:text-ink-muted"
        >
          Download bug report
        </button>
      </div>

      {bugs.length === 0 ? (
        <p className="text-ink-muted">No possible bugs. Tests that still fail after 2 fixes appear here.</p>
      ) : (
        bugs.map((t) => <BugCard key={t.id} test={t} />)
      )}
    </div>
  );
}

function BugCard({ test }: { test: TestState }) {
  return (
    <article
      aria-labelledby={`bug-title-${test.id}`}
      id={`bug-${test.id}`}
      data-testid={`bug-${test.id}`}
      className="flex scroll-mt-4 flex-col gap-4 rounded-panel border border-rule border-t-4 border-t-carmine bg-surface p-5"
    >
      <h3 id={`bug-title-${test.id}`} className="text-section font-medium">
        {test.name}
      </h3>

      <div className="max-w-[90ch]">
        <WhyFailed test={test} />
        <WhatToDo test={test} />
      </div>

      {test.assertion ? (
        <dl className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <dt className="text-ink-muted">The test expects</dt>
            <dd className="font-mono text-[15px] break-all">{test.assertion.expected}</dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-ink-muted">Your code gave</dt>
            <dd className="font-mono text-[15px] font-medium break-all text-carmine">{test.assertion.actual}</dd>
          </div>
        </dl>
      ) : null}

      <p className="text-ink-muted" data-testid="repair-summary">
        The AI tried to fix the test {test.repairs} {test.repairs === 1 ? "time" : "times"} and it still failed.
      </p>

      {test.repairHistory.some((r) => r.before !== undefined && r.after !== undefined) && (
        <details className="rounded-input border border-rule">
          <summary className="cursor-pointer px-3 py-2">The fixes that were tried</summary>
          <div className="flex flex-col gap-2 px-3 pb-3">
            {test.repairHistory.map((r) => (
              <pre key={r.attempt} className="overflow-x-auto bg-paper p-3 font-mono text-[13px] whitespace-pre-wrap break-all">
                <span className="mr-2 font-sans text-caption text-ink-muted">Fix {r.attempt}</span>
                {r.rejectedFor?.length ? `Rejected: it changed what is being tested (${r.rejectedFor.join("; ")}).` : r.after}
              </pre>
            ))}
          </div>
        </details>
      )}

      <details className="rounded-input border border-rule">
        <summary className="cursor-pointer px-3 py-2">Test code</summary>
        <pre tabIndex={0} aria-label="Test code" className="overflow-x-auto px-3 pb-3 font-mono text-[13px] whitespace-pre-wrap break-words">
          {test.code}
        </pre>
      </details>
      {test.message && (
        <details className="rounded-input border border-rule">
          <summary className="cursor-pointer px-3 py-2">Failure output</summary>
          <pre tabIndex={0} aria-label="Failure output" className="overflow-x-auto px-3 pb-3 font-mono text-[13px] whitespace-pre-wrap">
            {test.message}
          </pre>
        </details>
      )}
    </article>
  );
}
