import { formatCount } from "@/lib/format";
import type { RunState } from "@/lib/run-state";
import { CoverageChart } from "./CoverageChart";
import { StepTimeline } from "./StepTimeline";

/** The Progress tab: where the loop is, how coverage is climbing, and what it has cost. */
export function ProgressPanel({ run }: { run: RunState }) {
  const finished = run.stopped !== undefined || run.failed !== undefined;
  const settings = run.started?.settings;
  const currentRound = run.rounds.at(-1)?.round ?? 0;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" data-testid="progress-panel">
      <CoverageChart points={run.coverage} target={settings?.coverageTarget ?? 90} maxRounds={settings?.maxRounds ?? 6} />
      <section aria-labelledby="steps-title">
        <h3 id="steps-title" className="mb-3 text-section font-medium">
          {currentRound > 0 ? `Round ${currentRound}` : "Steps"}
        </h3>
        <StepTimeline removed={run.tests.filter((t) => t.status === "broken").length} rounds={run.rounds} finished={finished} />
        {run.budget && (
          <p className="mt-5 border-t border-rule pt-3 text-caption text-ink-muted" data-testid="budget">
            {formatCount(run.budget.calls)} AI calls, {formatCount(run.budget.inputTokens + run.budget.outputTokens)} tokens
            {run.budget.dailyCallsRemaining !== null && `, ${formatCount(run.budget.dailyCallsRemaining)} calls left today`}
          </p>
        )}
      </section>
    </div>
  );
}
