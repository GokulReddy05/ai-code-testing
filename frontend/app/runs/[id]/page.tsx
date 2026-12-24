"use client";
/**
 * Run results: the answer first (one sentence, then why the first possible bug failed), the counts, then the tabs:
 * Test results (default) | Possible bugs | Your code | How the run went.
 */
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { AgentGraph } from "@/components/AgentGraph";
import { BugsPanel } from "@/components/BugsPanel";
import { PageHeader } from "@/components/PageHeader";
import { ProgressPanel } from "@/components/ProgressPanel";
import { TestResults } from "@/components/TestResults";
import { WhyFailed } from "@/components/WhyFailed";
import { formatPct } from "@/lib/format";
import { runSource } from "@/lib/run-source";
import { countTests, possibleBugs, resultSentence, type RunState, type TestState } from "@/lib/run-state";
import { useRun } from "@/lib/run-store";
import { nextStep } from "@/lib/what-to-do";

const CodeEditor = dynamic(() => import("@/components/CodeEditor").then((m) => m.CodeEditor), {
  ssr: false,
  loading: () => <div className="h-full bg-surface" aria-hidden />,
});

type Tab = "results" | "checks" | "code" | "activity";

export default function RunPage() {
  const { id } = useParams<{ id: string }>();
  const runId = decodeURIComponent(id);
  const run = useRun(runId);
  const [tab, setTab] = useState<Tab>("results");
  const [shown, setShown] = useState<{ testId: string | null; times: number }>({ testId: null, times: 0 });

  const input = run.started?.input;
  const file = input ? (input.kind === "paste" ? input.fileName : input.filePath) : "…";
  const phase = run.failed ? "failed" : run.stopped ? "finished" : "running";
  const result = resultSentence(run);

  const bugs = possibleBugs(run);
  const firstBug = bugs[0];

  /** Open one test's row in the Test results tab, whatever filter was set there. */
  function seeTest(testId: string) {
    setTab("results");
    setShown((s) => ({ testId, times: s.times + 1 }));
    requestAnimationFrame(() => document.querySelector(`[data-testid="test-${CSS.escape(testId)}"]`)?.scrollIntoView({ block: "center" }));
  }

  function openBug(testId: string) {
    setTab("checks");
    requestAnimationFrame(() => document.getElementById(`bug-${testId}`)?.scrollIntoView({ block: "start" }));
  }

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono">{file}</span>
            <StatusPill phase={phase} />
          </span>
        }
        lead={
          input ? (
            input.kind === "paste" ? (
              "Pasted code"
            ) : (
              <>
                From <span className="font-mono">{input.url}</span>
                {input.ref ? ` (${input.ref})` : ""}
              </>
            )
          ) : undefined
        }
        action={
          <Link href="/new" className="rounded-input border border-rule bg-surface px-4 py-2 font-medium hover:border-ink">
            New test run
          </Link>
        }
        breadcrumb={
        <nav aria-label="Breadcrumb" className="mb-2">
          <ol className="flex items-center gap-1.5 text-caption text-ink-muted">
            <li>
              <Link href="/runs" className="hover:text-ink hover:underline">
                All runs
              </Link>
            </li>
            <li aria-hidden>/</li>
            <li aria-current="page" className="font-mono text-ink">
              {file}
            </li>
          </ol>
        </nav>
        }
      />

      <div className="flex flex-col gap-5 px-4 py-5 sm:px-3">
        <section
          aria-label="Result"
          className={`flex flex-col gap-1 rounded-panel border-l-4 bg-surface px-4 py-3 ${result.tone === "neutral" ? "border-ink" : "border-carmine"}`}
        >
          <p role="status" data-testid="result-sentence" className={`text-section font-semibold ${result.tone === "bug" ? "text-carmine" : "text-ink"}`}>
            {result.text}
          </p>
          {run.stopped && firstBug ? (
            <FirstBug test={firstBug} more={bugs.length - 1} onSeeTest={() => seeTest(firstBug.id)} onSeeAll={() => setTab("checks")} />
          ) : (
            <p data-testid="next-step">
              <span className="font-semibold">What to do next: </span>
              {nextStep(run)}
            </p>
          )}
        </section>

        <AgentGraph run={run} />

        <Counts run={run} />

        <Tabs run={run} tab={tab} setTab={setTab} />

        <div role="tabpanel" aria-label={TAB_LABEL[tab]} className="min-w-0">
          {tab === "results" && <TestResults key={shown.times} run={run} onOpenBug={openBug} initialOpen={shown.testId} />}
          {tab === "checks" && <BugsPanel run={run} />}
          {tab === "code" && <YourCode runId={runId} run={run} />}
          {tab === "activity" && (
            <div className="rounded-panel border border-rule bg-surface p-5">
              <ProgressPanel run={run} />
            </div>
          )}
        </div>
      </div>
    </>
  );
}

const TAB_LABEL: Record<Tab, string> = { results: "Test results", checks: "Possible bugs", code: "Your code", activity: "How the run went" };

function StatusPill({ phase }: { phase: "running" | "finished" | "failed" }) {
  const s = {
    running: { mark: "◌", text: "Running", className: "border-cobalt text-cobalt" },
    finished: { mark: "✓", text: "Finished", className: "border-ink text-ink" },
    failed: { mark: "!", text: "Did not finish", className: "border-carmine text-carmine" },
  }[phase];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-sans text-caption font-medium ${s.className}`} data-testid="status-pill">
      <span aria-hidden>{s.mark}</span>
      {s.text}
    </span>
  );
}

/** Why the first possible bug failed, in one sentence, and the way to its test. */
function FirstBug({ test, more, onSeeTest, onSeeAll }: { test: TestState; more: number; onSeeTest: () => void; onSeeAll: () => void }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1" data-testid="first-bug">
      <WhyFailed test={test} />
      <p className="flex flex-wrap gap-x-5 gap-y-1">
        <button type="button" onClick={onSeeTest} className="text-cobalt hover:underline">
          See the test
        </button>
        {more > 0 && (
          <button type="button" onClick={onSeeAll} className="text-cobalt hover:underline">
            See {more} more possible {more === 1 ? "bug" : "bugs"}
          </button>
        )}
      </p>
    </div>
  );
}

function Counts({ run }: { run: RunState }) {
  const c = countTests(run);
  const cov = run.coverage.at(-1);
  const fields: Array<{ label: string; value: string; hint?: string; testId?: string; className?: string }> = [
    { label: "Tests run", value: String(c.conditions) },
    { label: "Passed", value: String(c.works) },
    { label: "Failed", value: String(c.fails), ...(c.fails > 0 ? { className: "text-carmine" } : {}) },
    {
      label: "Code tested",
      value: cov ? `${formatPct(cov.line)} of lines` : "–",
      hint: cov ? `${formatPct(cov.branch)} of decisions (if/else branches)` : "Measured after each round",
      testId: "coverage-summary",
    },
  ];
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-panel border border-rule bg-rule sm:grid-cols-4" data-testid="summary-row">
      {fields.map((f) => (
        <div key={f.label} className="flex flex-col gap-0.5 bg-surface px-4 py-3" data-testid={f.testId}>
          <dt className="text-caption text-ink-muted">{f.label}</dt>
          <dd className={`text-page font-semibold ${f.className ?? ""}`}>{f.value}</dd>
          {f.hint && <dd className="text-caption text-ink-muted">{f.hint}</dd>}
        </div>
      ))}
    </dl>
  );
}

function Tabs({ run, tab, setTab }: { run: RunState; tab: Tab; setTab: (t: Tab) => void }) {
  const id = useId();
  const order: Tab[] = ["results", "checks", "code", "activity"];
  const refs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const label: Record<Tab, string> = {
    // The tests in the table: a removed broken test is not one of them.
    results: `Test results (${run.tests.filter((t) => t.status !== "broken").length})`,
    checks: `Possible bugs (${possibleBugs(run).length})`,
    code: "Your code",
    activity: "How the run went",
  };
  function onKey(e: KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const i = order.indexOf(tab);
    const next = order[(i + (e.key === "ArrowRight" ? 1 : order.length - 1)) % order.length]!;
    setTab(next);
    refs.current[next]?.focus();
  }
  return (
    <div role="tablist" aria-label="Run views" className="flex gap-6 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--color-rule)]" onKeyDown={onKey}>
      {order.map((t) => (
        <button
          key={t}
          ref={(el) => {
            refs.current[t] = el;
          }}
          role="tab"
          id={`${id}-${t}`}
          aria-selected={tab === t}
          tabIndex={tab === t ? 0 : -1}
          onClick={() => setTab(t)}
          className={`shrink-0 border-b-2 px-1 pb-2 ${tab === t ? "border-cobalt font-medium text-ink" : "border-transparent text-ink-muted hover:text-ink"}`}
        >
          {label[t]}
        </button>
      ))}
    </div>
  );
}

function YourCode({ runId, run }: { runId: string; run: RunState }) {
  const [src, setSrc] = useState<{ fileName: string; code: string } | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    runSource
      .source(runId)
      .then((s) => alive && setSrc(s))
      .catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [runId]);
  if (src === undefined) return <p className="text-ink-muted">Loading the code…</p>;
  if (src === null) return <p className="text-ink-muted">The code of this run was not saved.</p>;
  const mark = "inline-block h-3.5 w-[5px] rounded-[1px] align-middle";
  return (
    <div className="flex flex-col gap-2">
      <p className="text-ink-muted">The margin shows which lines the tests ran.</p>
      {/* No fixed height: the box is as tall as the code, so only the page scrolls. */}
      <div className="min-h-[320px] overflow-hidden rounded-panel border border-rule bg-surface" data-testid="editor">
        <CodeEditor value={src.code} onChange={() => {}} label={`Code of ${src.fileName}`} readOnly annotations={{ lineStatus: run.lineStatus }} />
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-caption text-ink-muted" aria-label="Editor legend" data-testid="editor-legend">
        <li className="flex items-center gap-1.5">
          <span aria-hidden className={`${mark} bg-ink-muted`} /> ran
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className={`${mark} shadow-[inset_0_0_0_1px_var(--color-ink-muted)] [background:linear-gradient(to_bottom,var(--color-ink-muted)_50%,transparent_50%)]`} /> ran, but one side of an if/else didn&apos;t
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className={`${mark} shadow-[inset_0_0_0_1px_var(--color-ink-muted)]`} /> never ran
        </li>
      </ul>
    </div>
  );
}
