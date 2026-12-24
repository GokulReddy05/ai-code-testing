"use client";
/**
 * The LangGraph agent graph (docs/UI-DESIGN.md 3h): six agents in a loop, the one working now
 * marked, and one plain sentence saying what it does. Read from the step events the page already has.
 */
import { STEPS, type StepName } from "@testingtool/core";
import { STEP_LABEL, STOP_LABEL, type RunState } from "@/lib/run-state";

/** The agent (graph node) behind each step. Mirrors AGENTS in backend/engine/src/graph.ts. */
const AGENT: Record<StepName, string> = {
  analyze: "analyzer",
  generate: "test_writer",
  execute: "runner",
  repair: "repairer",
  measure: "measure",
  decide: "decide",
};

type NodeState = "pending" | "running" | "done" | "failed";

const NODE_CLASS: Record<NodeState, string> = {
  pending: "border-rule text-ink-muted",
  running: "border-cobalt ring-1 ring-cobalt text-ink",
  done: "border-ink text-ink",
  failed: "border-carmine ring-1 ring-carmine text-ink",
};

function doing(step: StepName, run: RunState): string {
  const s = run.started?.settings;
  const target = s?.coverageTarget ?? 90;
  const rounds = s?.maxRounds ?? 6;
  return {
    analyze: "The analyzer lists your functions and routes, and what their names and comments promise.",
    generate: "The AI writes tests for the parts of your code that no test has reached yet.",
    execute: "The tests run in an isolated container; nothing runs on your computer.",
    repair: "Each failing test gets up to 2 fixes. One that still fails is reported as a possible bug in your code.",
    measure: "Counts which lines and if/else branches of your code the tests reached.",
    decide: `Stops at ${target}% of lines and branches, when coverage stops growing, or after ${rounds} rounds; otherwise starts the next round.`,
  }[step];
}

export function AgentGraph({ run }: { run: RunState }) {
  const current = run.rounds.at(-1);
  const maxRounds = run.started?.settings.maxRounds ?? 6;
  const finished = run.stopped !== undefined;
  const state = (step: StepName): NodeState => {
    if (run.failed && (run.failed.step ?? current?.steps.find((x) => x.status === "running")?.step) === step) return "failed";
    if (finished) return "done";
    return current?.steps.find((x) => x.step === step)?.status ?? "pending";
  };
  const running = !finished && !run.failed ? current?.steps.find((x) => x.status === "running")?.step : undefined;

  const heading = !current ? "Starting" : finished ? `Stopped after round ${current.round}` : `Round ${current.round} of up to ${maxRounds}`;
  const now = run.failed
    ? `Stopped with an error${run.failed.step ? ` at ${STEP_LABEL[run.failed.step]}` : ""}.`
    : run.stopped
      ? `Stopped: ${STOP_LABEL[run.stopped.reason]}.`
      : running
        ? doing(running, run)
        : !current
          ? "Getting your code ready."
          : "Handing over to the next agent.";

  return (
    <section aria-labelledby="graph-title" className="rounded-panel border border-rule bg-surface px-4 py-3" data-testid="agent-graph">
      <h2 id="graph-title" className="mb-3 font-medium">
        {heading}
      </h2>

      <ol className="flex flex-col gap-2 sm:grid sm:grid-cols-[repeat(6,minmax(0,1fr))_auto] sm:gap-x-6" aria-label="Agents, in order">
        {STEPS.map((step, i) => {
          const s = state(step);
          return (
            <li key={step} className="relative" data-agent={AGENT[step]} data-state={s} aria-current={s === "running" ? "step" : undefined}>
              <div className={`flex h-full items-baseline gap-2 rounded-input border bg-surface px-2.5 py-2 sm:flex-col sm:gap-0.5 ${NODE_CLASS[s]}`}>
                <span className="text-caption text-ink-muted sm:hidden">{i + 1}</span>
                <span className={s === "running" ? "font-semibold" : s === "pending" ? "" : "font-medium"}>{STEP_LABEL[step]}</span>
                <span className="font-mono text-caption text-ink-muted">{AGENT[step]}</span>
                {s === "running" && <span className="sr-only"> (working now)</span>}
                {s === "failed" && <span className="text-caption text-carmine sm:mt-0.5">stopped here</span>}
              </div>
              <span aria-hidden className="absolute top-1/2 -right-[1.05rem] hidden -translate-y-1/2 text-ink-muted sm:block">
                ▸
              </span>
            </li>
          );
        })}
        <li className="flex items-center" data-agent="end" data-state={finished ? "done" : "pending"}>
          <span className={`rounded-full border px-3 py-1 text-caption ${finished ? "border-ink font-medium text-ink" : "border-rule text-ink-muted"}`}>Stop</span>
        </li>
      </ol>

      {/* The loop back: decide hands the next round to the analyzer. */}
      <div aria-hidden className="hidden sm:grid sm:grid-cols-[repeat(6,minmax(0,1fr))_auto] sm:gap-x-6">
        <div className="relative col-span-6 mx-[calc((100%-7.5rem)/12)] h-5 rounded-b-panel border-x border-b border-ink-muted" data-testid="loop-line">
          <span className="absolute -top-2.5 -left-[0.36rem] text-[10px] leading-none text-ink-muted">▲</span>
          <span className="absolute bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 bg-surface px-2 text-caption text-ink-muted">next round</span>
        </div>
      </div>
      <p className="mt-2 text-caption text-ink-muted sm:hidden">Then back to Read the code for the next round.</p>

      <p className="mt-3 border-t border-rule pt-2" role="status" data-testid="agent-now">
        <span className="font-semibold">{run.stopped || run.failed ? "" : "Now: "}</span>
        {running && <span className="font-medium">{STEP_LABEL[running]}. </span>}
        {now}
      </p>
    </section>
  );
}
