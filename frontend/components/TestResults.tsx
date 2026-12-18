"use client";
/**
 * The Test results tab: every condition tested (one test each), grouped by the function it
 * tests, with whether the code works in it (docs/UI-DESIGN.md 3e). Rows expand in place to what
 * the test expected, what the code did, and how the test was fixed.
 */
import { useState } from "react";
import { checksIn } from "@/lib/checks";
import { byFunction, countTests, inFilter, STATUS_LABEL, type ResultFilter, type RunState, type TestState, type TestStatus } from "@/lib/run-state";

/** Colour means blame: only a possible bug in the code gets a hue. A pass is ink with a check. */
const MARK: Record<TestStatus, { mark: string; className: string }> = {
  waiting: { mark: "○", className: "text-ink-muted" },
  passed: { mark: "✓", className: "text-ink" },
  repaired: { mark: "✓", className: "text-ink" },
  failed: { mark: "●", className: "text-ink" },
  "possible-bug": { mark: "✗", className: "text-carmine font-medium" },
  broken: { mark: "–", className: "text-ink-muted" },
  "not-run": { mark: "!", className: "text-ink-muted" },
};

const FILTERS: Array<{ id: ResultFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "works", label: "Works" },
  { id: "fails", label: "Doesn't work" },
];

export function TestResults({ run, onOpenBug }: { run: RunState; onOpenBug: (testId: string) => void }) {
  const [filter, setFilter] = useState<ResultFilter>("all");
  const [open, setOpen] = useState<string | null>(null);
  const counts = countTests(run);
  const count: Record<ResultFilter, number> = { all: counts.conditions, works: counts.works, fails: counts.fails };

  if (run.tests.length === 0) {
    return <p className="text-ink-muted">No tests yet. They appear here as soon as the first round writes them.</p>;
  }
  const shown = run.tests.filter((t) => inFilter(t.status, filter));
  // Only groups with a test in the current filter are shown.
  const groups = byFunction(run.tests).filter((g) => g.tests.some((t) => inFilter(t.status, filter)));
  const broken = run.tests.filter((t) => t.status === "broken");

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
                Condition tested
              </th>
              <th scope="col" className="hidden w-16 px-4 py-2 font-normal sm:table-cell">
                Type
              </th>
              <th scope="col" className="hidden w-20 px-4 py-2 font-normal sm:table-cell">
                Round
              </th>
            </tr>
          </thead>
          {shown.length === 0 ? (
            <tbody>
              <tr>
                <td colSpan={4} className="px-4 py-4 text-ink-muted">
                  No conditions in this group.
                </td>
              </tr>
            </tbody>
          ) : (
            groups.map((g) => (
              <tbody key={g.name} data-testid={`group-${g.name}`}>
                <tr className="border-b border-rule bg-paper">
                  <th scope="rowgroup" colSpan={4} className="px-4 py-2 text-left font-normal">
                    <span className="font-mono font-medium">{g.name}</span>{" "}
                    <span className={g.decided > g.works ? "text-carmine" : "text-ink-muted"} data-testid="group-summary">
                      {g.decided === 0
                        ? "not checked yet"
                        : g.works === g.decided
                          ? `works in all ${g.decided} ${g.decided === 1 ? "condition" : "conditions"}`
                          : `works in ${g.works} of ${g.decided} conditions`}
                    </span>
                  </th>
                </tr>
                {g.tests
                  .filter((t) => inFilter(t.status, filter))
                  .map((t) => (
                    <Row key={t.id} test={t} open={open === t.id} onToggle={() => setOpen(open === t.id ? null : t.id)} onOpenBug={onOpenBug} />
                  ))}
              </tbody>
            ))
          )}
        </table>
      </div>

      {broken.length > 0 && (
        <details className="rounded-input border border-rule bg-surface" data-testid="broken-tests">
          <summary className="cursor-pointer px-3 py-2 text-ink-muted">Removed broken tests ({broken.length})</summary>
          <p className="px-3 text-ink-muted">These tests crashed by themselves, even after 2 fixes, so they never tested your code.</p>
          <ul className="list-disc px-8 pb-3">
            {broken.map((t) => (
              <li key={t.id}>
                {t.name}: <span className="font-mono text-[13px]">{(t.message ?? "").split("\n")[0]}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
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
          <Checks test={test} />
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
          <span className="font-medium text-carmine">Doesn't work (possible bug): </span>
          the test still failed after {test.repairs} {test.repairs === 1 ? "fix" : "fixes"}.{" "}
          <button type="button" onClick={() => onOpenBug(test.id)} className="text-cobalt hover:underline">
            See it in Possible bugs
          </button>
        </p>
      )}

      {repair?.before !== undefined && repair.after !== undefined && (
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

/** "input → expected" for each check the test makes, read from its code; for a failure, what the code gave. */
function Checks({ test }: { test: TestState }) {
  const target = test.targets?.[0];
  const checks = checksIn(test.code, target && !target.includes(".") ? target : undefined);
  if (checks.length === 0) return null;
  const failed = test.status === "possible-bug" || test.status === "failed";
  return (
    <ul className="mt-1 flex flex-col gap-0.5 pl-[1.125rem] font-mono text-[13px] text-ink-muted" data-testid="checks">
      {checks.map((c, i) => (
        <li key={i} className="break-words">
          <span className="text-ink">{c.input}</span> <span aria-label="should give">→</span> {c.expected}
          {failed && i === 0 && test.assertion && (
            <span className="text-carmine">
              {" "}
              · got {test.assertion.actual}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
