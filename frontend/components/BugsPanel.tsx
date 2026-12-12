"use client";
/**
 * The Bugs tab: the verdict face-off for every judged test, and the bug report export.
 */
import { bugReportMarkdown } from "@/lib/bug-report";
import { codeBugs, judgedTests, type RunState } from "@/lib/run-state";
import { VerdictCard } from "./VerdictCard";

export function BugsPanel({ run }: { run: RunState }) {
  const judged = judgedTests(run);
  const bugs = codeBugs(run);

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
        For every failing test, the oracle compares what the test expects with what the code did, using the intent taken from names,
        types and docs. It never reads the function body.
      </p>

      {judged.length === 0 ? (
        <p className="text-ink-muted">No failing tests yet. Verdicts appear here when a test fails.</p>
      ) : (
        judged.map((t) => <VerdictCard key={t.id} test={t} />)
      )}

      <section aria-labelledby="report-title" className="flex flex-col gap-3 border-t border-rule pt-5">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h3 id="report-title" className="text-section font-medium">
            Bug report ({bugs.length})
          </h3>
          <button
            onClick={exportMarkdown}
            disabled={bugs.length === 0}
            className="rounded-input bg-cobalt px-4 py-2 font-medium text-white hover:bg-[#2148a9] disabled:cursor-not-allowed disabled:bg-rule disabled:text-ink-muted"
          >
            Export Markdown
          </button>
        </div>
        {bugs.length === 0 ? (
          <p className="text-ink-muted">No code bugs found so far.</p>
        ) : (
          <ol className="list-decimal pl-6" data-testid="bug-report">
            {bugs.map((t) => (
              <li key={t.id} className="py-1">
                <span className="font-medium">{t.name}</span>: expected <span className="font-mono">{t.verdict!.expected}</span>, got{" "}
                <span className="font-mono">{t.verdict!.actual}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
