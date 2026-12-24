"use client";
/**
 * The Test results tab, as a test report (docs/UI-DESIGN.md 3f): every test the AI wrote, grouped by
 * the function it tests, with its input, the expected output, the actual output and PASS / FAIL.
 * Click a test to open its full code, how it was fixed, and the stack trace.
 */
import { useState } from "react";
import { actualsFor, checksIn, type Actual, type Check } from "@/lib/checks";
import { ChangedExpectationNote, WhatToDo, WhyFailed } from "@/components/WhyFailed";
import { changedExpectations } from "@/lib/why-failed";
import { byFunction, countTests, inFilter, type ResultFilter, type RunState, type TestState, type TestStatus } from "@/lib/run-state";

/** The Result badge. Colour means blame: only a failure (a possible bug in the code) is carmine. */
const BADGE: Record<TestStatus, { text: string; mark: string; className: string }> = {
  passed: { text: "PASS", mark: "✓", className: "border-ink text-ink" },
  repaired: { text: "PASS", mark: "✓", className: "border-ink text-ink" },
  "possible-bug": { text: "FAIL", mark: "✗", className: "border-carmine bg-carmine text-white" },
  failed: { text: "CHECKING", mark: "◌", className: "border-rule text-ink-muted" },
  "not-run": { text: "NOT RUN", mark: "!", className: "border-rule text-ink-muted" },
  waiting: { text: "WAITING", mark: "○", className: "border-rule text-ink-muted" },
  broken: { text: "REMOVED", mark: "–", className: "border-rule text-ink-muted" },
};

const FILTERS: Array<{ id: ResultFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "works", label: "Passed" },
  { id: "fails", label: "Failed" },
];

/** The test's checks, or one placeholder line when its code uses a style we cannot read. */
function linesOf(test: TestState): Array<{ check: Check; actual: Actual }> {
  const target = test.targets?.[0];
  const found = checksIn(test.code, target && !target.includes(".") ? target : undefined);
  const checks: Check[] = found.length > 0 ? found : [{ input: "see the test code", expected: "see the test code", kind: "other" }];
  const status = test.status === "passed" || test.status === "repaired" ? "passed" : test.status === "possible-bug" || test.status === "failed" ? "failed" : test.status === "not-run" ? "not-run" : "waiting";
  const actuals = actualsFor(checks, { status, ...(test.assertion ? { assertion: test.assertion } : {}), ...(test.message !== undefined ? { message: test.message } : {}) });
  return checks.map((check, i) => ({ check, actual: actuals[i]! }));
}

export function TestResults({ run, onOpenBug, initialOpen = null }: { run: RunState; onOpenBug: (testId: string) => void; initialOpen?: string | null }) {
  const [filter, setFilter] = useState<ResultFilter>("all");
  const [open, setOpen] = useState<string | null>(initialOpen);
  const counts = countTests(run);
  const count: Record<ResultFilter, number> = { all: counts.conditions, works: counts.works, fails: counts.fails };

  if (run.tests.length === 0) {
    return <p className="text-ink-muted">No tests yet. They appear here as soon as the first round writes them.</p>;
  }
  const shown = run.tests.filter((t) => inFilter(t.status, filter));
  // Only groups with a test in the current filter are shown.
  const groups = byFunction(run.tests).filter((g) => g.tests.some((t) => inFilter(t.status, filter)));
  // Numbered down the page, in the order the groups show them.
  const number = new Map(byFunction(run.tests).flatMap((g) => g.tests).map((t, i) => [t.id, i + 1]));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p data-testid="report-summary">
          <span className="font-semibold">{counts.conditions} tests</span>
          <span className="text-ink-muted"> · </span>✓ {counts.works} passed<span className="text-ink-muted"> · </span>
          <span className={counts.fails > 0 ? "font-medium text-carmine" : ""}>✗ {counts.fails} failed</span>
          {counts.notRun > 0 && <span className="text-ink-muted"> · ! {counts.notRun} could not run</span>}
        </p>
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
      </div>

      <div className="overflow-x-auto rounded-panel border border-rule bg-surface">
        <table className="w-full min-w-[760px] border-collapse text-left" data-testid="test-results">
          <thead>
            <tr className="border-b border-rule bg-paper text-caption text-ink-muted">
              <th scope="col" className="w-10 px-3 py-2 font-normal">#</th>
              <th scope="col" className="w-[26%] px-3 py-2 font-normal">Test</th>
              <th scope="col" className="px-3 py-2 font-normal">Input</th>
              <th scope="col" className="w-[16%] px-3 py-2 font-normal">Expected</th>
              <th scope="col" className="w-[16%] px-3 py-2 font-normal">Actual output</th>
              <th scope="col" className="w-24 px-3 py-2 font-normal">Result</th>
            </tr>
          </thead>
          {shown.length === 0 ? (
            <tbody>
              <tr>
                <td colSpan={6} className="px-3 py-4 text-ink-muted">
                  No tests in this group.
                </td>
              </tr>
            </tbody>
          ) : (
            groups.map((g) => (
              <tbody key={g.name} data-testid={`group-${g.name}`}>
                <tr className="border-b border-rule bg-paper">
                  <th scope="rowgroup" colSpan={6} className="px-3 py-2 text-left font-normal">
                    <span className="font-mono font-medium">{g.name}</span>{" "}
                    <span className={g.decided > g.works ? "text-carmine" : "text-ink-muted"} data-testid="group-summary">
                      {g.decided === 0 ? "not run yet" : `${g.works} of ${g.decided} passed`}
                    </span>
                  </th>
                </tr>
                {g.tests
                  .filter((t) => inFilter(t.status, filter))
                  .map((t) => (
                    <Row key={t.id} n={number.get(t.id) ?? 0} test={t} open={open === t.id} onToggle={() => setOpen(open === t.id ? null : t.id)} onOpenBug={onOpenBug} />
                  ))}
              </tbody>
            ))
          )}
        </table>
      </div>
    </div>
  );
}

const ACTUAL_CLASS: Record<Actual["state"], string> = { pass: "text-ink", fail: "font-medium text-carmine", unknown: "text-ink-muted" };

function Row({ n, test, open, onToggle, onOpenBug }: { n: number; test: TestState; open: boolean; onToggle: () => void; onOpenBug: (id: string) => void }) {
  const b = BADGE[test.status];
  const lines = linesOf(test);
  const span = lines.length;
  const failed = test.status === "failed" || test.status === "possible-bug" || test.status === "not-run";
  const hasNote = failed || changedExpectations(test).length > 0;
  const edge = (i: number) => (i === span - 1 && !hasNote ? "border-b border-rule" : "");
  // Every check comes from the same call (e.g. authMiddleware(req, res, next)): show the input once.
  const oneInput = lines.every((l) => l.check.input === lines[0]!.check.input);
  const label = (check: Check, text: string) => (check.subject ? `${check.subject}: ${text}` : text);
  return (
    <>
      {lines.map(({ check, actual }, i) => (
        <tr
          key={i}
          {...(i === 0 ? { "data-testid": `test-${test.id}`, "data-status": test.status } : {})}
          className={`align-top ${edge(i)} ${open ? "bg-paper" : ""}`}
        >
          {i === 0 && (
            <>
              <td rowSpan={span} className={`${hasNote ? "" : "border-b border-rule"} px-3 py-2.5 text-ink-muted`}>
                {n}
              </td>
              <td rowSpan={span} className={`${hasNote ? "" : "border-b border-rule"} px-3 py-2.5`}>
                <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={`detail-${test.id}`} className="text-left break-words hover:underline">
                  <span aria-hidden className="mr-1 inline-block w-3 text-ink-muted">
                    {open ? "▾" : "▸"}
                  </span>
                  {test.name}
                </button>
                <span className="mt-0.5 block pl-4 text-caption text-ink-muted">
                  {test.kind === "api" ? "API" : "Unit"} test · round {test.round}
                  {test.repairs > 0 && test.status !== "possible-bug" && ` · test fixed ${test.repairs === 1 ? "once" : `${test.repairs} times`}`}
                </span>
              </td>
            </>
          )}
          {(i === 0 || !oneInput) && (
            <td rowSpan={oneInput ? span : 1} className={`px-3 py-2.5 font-mono text-[13px] break-words ${oneInput && !hasNote ? "border-b border-rule" : ""}`} data-testid="check-input">
              {check.input}
              {check.setup?.map((line) => (
                <span key={line} className="mt-0.5 block text-ink-muted">
                  {line}
                </span>
              ))}
            </td>
          )}
          <td className="px-3 py-2.5 font-mono text-[13px] break-words" data-testid="check-expected">
            {label(check, check.expected)}
          </td>
          <td className={`px-3 py-2.5 font-mono text-[13px] break-words ${ACTUAL_CLASS[actual.state]}`} data-testid="check-actual">
            {actual.state === "pass" && actual.text !== "as expected" && <span aria-hidden>✓ </span>}
            {actual.state === "unknown" ? actual.text : label(check, actual.text)}
          </td>
          {i === 0 && (
            <td rowSpan={span} className={`${hasNote ? "" : "border-b border-rule"} px-3 py-2.5`}>
              <span className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-caption font-semibold tracking-wide ${b.className}`} data-testid="result-badge">
                <span aria-hidden>{b.mark}</span>
                {b.text}
              </span>
            </td>
          )}
        </tr>
      ))}
      {hasNote && (
        <tr className={`border-b border-rule ${open ? "bg-paper" : ""}`}>
          <td />
          <td colSpan={5} className="px-3 pb-3">
            <div className={`sticky left-3 w-fit max-w-[calc(100vw-5rem)] border-l-4 lg:w-full lg:max-w-none bg-paper px-3 py-2 ${test.status === "possible-bug" ? "border-carmine" : "border-rule"}`}>
              <WhyFailed test={test} />
              <ChangedExpectationNote test={test} />
              {test.status === "failed" && <p className="mt-1 text-ink-muted">The AI is now checking whether the test is wrong.</p>}
              <WhatToDo test={test} />
            </div>
          </td>
        </tr>
      )}
      {open && (
        <tr id={`detail-${test.id}`} className="border-b border-rule bg-paper">
          <td colSpan={6} className="px-4 pt-1 pb-4">
            <Detail test={test} onOpenBug={onOpenBug} />
          </td>
        </tr>
      )}
    </>
  );
}

function Detail({ test, onOpenBug }: { test: TestState; onOpenBug: (id: string) => void }) {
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

      {test.status === "possible-bug" && (
        <p>
          <span className="font-medium text-carmine">Possible bug in your code: </span>
          the AI tried to fix this test {test.repairs} {test.repairs === 1 ? "time" : "times"} and it still failed.{" "}
          <button type="button" onClick={() => onOpenBug(test.id)} className="text-cobalt hover:underline">
            See it in Possible bugs
          </button>
        </p>
      )}

      {repair?.before !== undefined && repair.after !== undefined && !repair.rejectedFor?.length && (
        <div className="flex flex-col gap-2" data-testid="repair-history">
          <p className="font-medium">How the test was {repair.outcome === "fixed" ? "fixed" : "changed"}</p>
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

      <details open className="rounded-input border border-rule bg-surface">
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
