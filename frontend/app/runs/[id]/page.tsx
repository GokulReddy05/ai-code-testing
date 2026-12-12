"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { CoverageChart } from "@/components/CoverageChart";
import { StepTimeline } from "@/components/StepTimeline";
import { TestList } from "@/components/TestList";
import { formatCount, formatPct } from "@/lib/format";
import { judgedTests, STOP_LABEL } from "@/lib/run-state";
import { useRun } from "@/lib/run-store";

export default function LiveRunPage() {
  const { id } = useParams<{ id: string }>();
  const runId = decodeURIComponent(id);
  const run = useRun(runId);
  const settings = run.started?.settings;
  const finished = run.stopped !== undefined || run.failed !== undefined;
  const judged = judgedTests(run).length;
  const currentRound = run.rounds.at(-1)?.round ?? 0;
  const fileName = run.started?.input.kind === "paste" ? run.started.input.fileName : run.started?.input.filePath;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1 border-b border-rule pb-4">
        <h1 className="text-page font-semibold" aria-live="polite" data-testid="run-heading">
          {run.stopped
            ? `Stopped: ${STOP_LABEL[run.stopped.reason]}`
            : run.failed
              ? "The run failed"
              : currentRound > 0
                ? `Round ${currentRound} of up to ${settings?.maxRounds ?? "…"}`
                : "Starting run…"}
        </h1>
        <p className="text-ink-muted">
          {fileName ? <span className="font-mono text-[14px] text-ink">{fileName}</span> : null}
          {run.stopped &&
            ` ended after ${run.stopped.rounds} ${run.stopped.rounds === 1 ? "round" : "rounds"} with ${formatPct(run.stopped.finalCoverage.line)} line and ${formatPct(run.stopped.finalCoverage.branch)} branch coverage.`}
        </p>
        {run.failed && (
          <p role="alert" className="text-carmine">
            {run.failed.message}
            {run.failed.step ? ` (during “${run.failed.step}”)` : ""}
          </p>
        )}
      </div>

      <div className="grid gap-8 lg:grid-cols-[260px_minmax(0,1fr)]">
        <section aria-labelledby="steps-title" className="lg:border-r lg:border-rule lg:pr-6">
          <h2 id="steps-title" className="mb-3 text-section font-medium">
            {currentRound > 0 ? `Round ${currentRound}` : "Steps"}
          </h2>
          <StepTimeline rounds={run.rounds} finished={finished} />
          {run.budget && (
            <p className="mt-6 border-t border-rule pt-3 text-caption text-ink-muted" data-testid="budget">
              {formatCount(run.budget.calls)} AI calls, {formatCount(run.budget.inputTokens + run.budget.outputTokens)} tokens
              {run.budget.dailyCallsRemaining !== null && `, ${formatCount(run.budget.dailyCallsRemaining)} calls left today`}
            </p>
          )}
        </section>

        <div className="flex min-w-0 flex-col gap-8">
          <CoverageChart points={run.coverage} target={settings?.coverageTarget ?? 90} maxRounds={settings?.maxRounds ?? 6} />

          <section aria-labelledby="tests-title" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 id="tests-title" className="text-section font-medium">
                Tests ({run.tests.length})
              </h2>
              {judged > 0 && (
                <Link
                  href={`/runs/${encodeURIComponent(runId)}/verdicts`}
                  className="rounded-input border border-cobalt px-3 py-1.5 font-medium text-cobalt hover:bg-white"
                >
                  View verdicts ({judged})
                </Link>
              )}
            </div>
            <TestList tests={run.tests} />
          </section>
        </div>
      </div>
    </div>
  );
}
