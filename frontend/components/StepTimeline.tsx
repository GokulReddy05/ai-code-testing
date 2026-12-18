"use client";

import { formatDuration } from "@/lib/format";
import { STEP_LABEL, type RoundState } from "@/lib/run-state";
import { useNow } from "@/lib/run-store";

/** The six steps of the current round, numbered because they are a real sequence. Earlier rounds collapse to one line. */
export function StepTimeline({ rounds, finished, removed = 0 }: { rounds: RoundState[]; finished: boolean; removed?: number }) {
  const current = rounds.at(-1);
  const running = !finished && current?.steps.some((s) => s.status === "running") === true;
  const now = useNow(running);

  if (!current) {
    return <p className="text-ink-muted">Preparing the run…</p>;
  }

  const earlier = rounds.slice(0, -1);
  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-col" aria-label={`Round ${current.round} steps`}>
        {current.steps.map((s, i) => {
          const time =
            s.status === "done" && s.durationMs !== undefined
              ? formatDuration(s.durationMs)
              : s.status === "running" && s.startedAt !== undefined
                ? formatDuration(now - s.startedAt)
                : "";
          return (
            <li
              key={s.step}
              data-step={s.step}
              data-status={s.status}
              aria-current={s.status === "running" ? "step" : undefined}
              className="grid grid-cols-[1.5rem_1fr_auto] items-baseline gap-2 border-l-2 py-1.5 pl-3 data-[status=done]:border-ink data-[status=pending]:border-rule data-[status=running]:border-cobalt"
            >
              <span className="text-ink-muted">{i + 1}</span>
              <span className={s.status === "pending" ? "text-ink-muted" : s.status === "running" ? "font-medium" : ""}>
                {STEP_LABEL[s.step]}
                {s.status === "running" && <span className="sr-only"> (in progress)</span>}
              </span>
              <span className="text-caption text-ink-muted">{time}</span>
            </li>
          );
        })}
      </ol>

      {earlier.length > 0 && (
        <ul className="flex flex-col gap-1 border-t border-rule pt-3 text-ink-muted">
          {earlier
            .slice()
            .reverse()
            .map((r) => {
              const total = r.steps.reduce((sum, s) => sum + (s.durationMs ?? 0), 0);
              return (
                <li key={r.round}>
                  Round {r.round} done in {formatDuration(total)}
                </li>
              );
            })}
        </ul>
      )}
      {removed > 0 && (
        <p className="text-ink-muted" data-testid="removed-tests">
          {removed} {removed === 1 ? "test was" : "tests were"} removed: the AI wrote {removed === 1 ? "it" : "them"} wrongly and 2 fixes did not help. This says nothing about your code.
        </p>
      )}
    </div>
  );
}
