"use client";
/**
 * The Tests tab: every generated test, grouped by round. Opening one shows its code,
 * expected vs. actual, the stack trace, its verdict and its repair history.
 */
import { STATUS_LABEL, type RunState, type TestState, type TestStatus } from "@/lib/run-state";
import { VERDICT_TEXT } from "./VerdictCard";

/** Colour means blame: only verdict states get a hue. Passed is ink with a check. */
const STATUS_STYLE: Record<TestStatus, { mark: string; className: string }> = {
  waiting: { mark: "○", className: "text-ink-muted" },
  passed: { mark: "✓", className: "text-ink" },
  failed: { mark: "●", className: "text-ink" },
  "code-bug": { mark: "●", className: "text-carmine" },
  "test-bug": { mark: "●", className: "text-cobalt" },
  repaired: { mark: "●", className: "text-cobalt" },
  unsure: { mark: "◌", className: "text-ochre" },
  dropped: { mark: "–", className: "text-ink-muted" },
};

export function TestsPanel({
  run,
  selectedId,
  onSelect,
  onOpenVerdict,
}: {
  run: RunState;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpenVerdict: (id: string) => void;
}) {
  const selected = run.tests.find((t) => t.id === selectedId);
  if (selected) {
    return (
      <TestDetail
        test={selected}
        onBack={() => onSelect(null)}
        onOpenVerdict={onOpenVerdict}
      />
    );
  }

  if (run.tests.length === 0) {
    return <p className="text-ink-muted">No tests yet. They appear here as soon as the first round writes them.</p>;
  }

  const rounds = [...new Set(run.tests.map((t) => t.round))];
  return (
    <div className="flex flex-col gap-5">
      {rounds.map((round) => {
        const tests = run.tests.filter((t) => t.round === round);
        return (
          <section key={round} aria-labelledby={`tests-round-${round}`}>
            <h3 id={`tests-round-${round}`} className="mb-2 flex items-baseline gap-2 font-medium">
              Round {round}
              <span className="text-caption font-normal text-ink-muted">
                {tests.length} {tests.length === 1 ? "test" : "tests"}
              </span>
            </h3>
            <table className="w-full table-fixed border-collapse">
              <thead>
                <tr className="border-y border-rule bg-paper text-left text-caption text-ink-muted">
                  <th scope="col" className="w-8 py-1.5 pl-2 font-normal">
                    <span className="sr-only">Status mark</span>
                  </th>
                  <th scope="col" className="py-1.5 font-normal">
                    Test
                  </th>
                  <th scope="col" className="w-36 py-1.5 pr-2 text-right font-normal">
                    Result
                  </th>
                </tr>
              </thead>
              <tbody>
                {tests.map((t) => {
                  const s = STATUS_STYLE[t.status];
                  return (
                    <tr
                      key={t.id}
                      data-testid={`test-${t.id}`}
                      data-status={t.status}
                      className="cursor-pointer border-b border-rule hover:bg-paper"
                      onClick={() => onSelect(t.id)}
                    >
                      <td aria-hidden className={`py-2 pl-2 align-top ${s.className}`}>
                        {s.mark}
                      </td>
                      <td className="py-2 pr-3 align-top">
                        <button onClick={() => onSelect(t.id)} className="text-left break-words hover:underline">
                          {t.name}
                        </button>
                      </td>
                      <td className={`py-2 pr-2 text-right align-top ${s.className}`}>{STATUS_LABEL[t.status]}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        );
      })}
    </div>
  );
}

function TestDetail({
  test,
  onBack,
  onOpenVerdict,
}: {
  test: TestState;
  onBack: () => void;
  onOpenVerdict: (id: string) => void;
}) {
  const v = test.verdict;
  return (
    <article aria-labelledby="test-detail-title" className="flex flex-col gap-5" data-testid="test-detail">
      <nav aria-label="Test breadcrumb">
        <button onClick={onBack} className="w-fit text-caption text-cobalt underline-offset-4 hover:underline">
          All tests
        </button>
      </nav>

      <div className="flex flex-col gap-1">
        <h3 id="test-detail-title" className="text-section font-medium">
          {test.name}
        </h3>
        <p className="text-ink-muted">
          Written in round {test.round}. Status: <span className={STATUS_STYLE[test.status].className}>{STATUS_LABEL[test.status]}</span>.
        </p>
      </div>

      <section aria-label="Test code" className="flex flex-col gap-1">
        <h4 className="text-ink-muted">Test code{test.repairs > 0 ? " (after repair)" : ""}</h4>
        <pre tabIndex={0} aria-label="Test code" className="overflow-x-auto rounded-input border border-rule bg-surface p-3 font-mono text-[13px] whitespace-pre-wrap break-words">
          {test.code}
        </pre>
      </section>

      {test.assertion && (
        <section aria-label="Expected and actual" className="grid gap-3 sm:grid-cols-2" data-testid="assertion">
          <div className="flex flex-col gap-1 border-t border-rule pt-2">
            <span className="text-ink-muted">Expected by the test</span>
            <span className="font-mono text-[15px]">{test.assertion.expected}</span>
          </div>
          <div className="flex flex-col gap-1 border-t border-rule pt-2">
            <span className="text-ink-muted">Actual from the code</span>
            <span className="font-mono text-[15px]">{test.assertion.actual}</span>
          </div>
        </section>
      )}
      {!test.assertion && test.message && (
        <p className="font-mono text-[13px]" data-testid="failure-message">
          {test.message}
        </p>
      )}

      {test.stack && (
        <details className="rounded-input border border-rule bg-surface">
          <summary className="cursor-pointer px-3 py-2 text-ink-muted">Stack trace</summary>
          <pre tabIndex={0} aria-label="Stack trace" className="overflow-x-auto px-3 pb-3 font-mono text-[12px] whitespace-pre-wrap">
            {test.stack}
          </pre>
        </details>
      )}

      {v && (
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span>
            Verdict: <span className="font-medium">{VERDICT_TEXT[v.verdict]}</span>, {v.votes.filter((x) => x.verdict === v.verdict).length} of 3 votes.
          </span>
          <button onClick={() => onOpenVerdict(test.id)} className="text-cobalt underline-offset-4 hover:underline">
            Open in Bugs
          </button>
        </p>
      )}

      {test.repairHistory.length > 0 && (
        <section aria-labelledby="repair-title" className="flex flex-col gap-2" data-testid="repair-history">
          <h4 id="repair-title" className="text-ink-muted">
            Repair history
          </h4>
          {test.repairHistory.map((r) => (
            <div key={r.attempt} className="flex flex-col gap-1">
              <p>
                Repair {r.attempt}: {r.outcome === "fixed" ? "fixed" : r.outcome === "dropped" ? "dropped after 2 tries" : "still failing"}
              </p>
              {r.before !== undefined && r.after !== undefined && (
                <div className="grid gap-2 font-mono text-[13px]">
                  <div className="overflow-x-auto rounded-input border border-rule bg-surface px-3 py-2 break-all">
                    <span className="mr-2 font-sans text-caption text-ink-muted">Before</span>
                    {r.before}
                  </div>
                  <div className="overflow-x-auto rounded-input border border-ink bg-surface px-3 py-2 break-all">
                    <span className="mr-2 font-sans text-caption text-ink-muted">After</span>
                    {r.after}
                  </div>
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      {test.coveredLines && test.coveredLines.length > 0 && (
        <p className="border-t border-rule pt-3 text-ink-muted">
          Ran {test.coveredLines.length === 1 ? "line" : "lines"} {test.coveredLines.join(", ")} of the file.
        </p>
      )}
    </article>
  );
}
