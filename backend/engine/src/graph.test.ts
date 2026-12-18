import { STEPS, type StepName } from "@testingtool/core";
import { describe, expect, it } from "vitest";
import { AGENTS, engineGraphMermaid, runGraph } from "./graph.ts";

/** A fake engine: walks the steps in order and stops after `rounds` rounds. */
function fakeRunner(start: { round: number; step: StepName }, rounds: number) {
  let next: { round: number; step: StepName } | null = start;
  const ran: string[] = [];
  return {
    ran,
    runner: {
      next: () => next?.step ?? null,
      run: async (step: StepName) => {
        expect(step).toBe(next!.step);
        ran.push(`${next!.round}:${AGENTS[step]}`);
        const i = STEPS.indexOf(step);
        next = i < STEPS.length - 1 ? { round: next!.round, step: STEPS[i + 1]! } : next!.round < rounds ? { round: next!.round + 1, step: STEPS[0] } : null;
      },
    },
  };
}

describe("agent graph", () => {
  it("runs the six agents per round, in order, and loops until the run stops", async () => {
    const { ran, runner } = fakeRunner({ round: 1, step: "analyze" }, 2);
    await runGraph(runner);
    const round = (r: number) => ["analyzer", "test_writer", "runner", "repairer", "measure", "decide"].map((a) => `${r}:${a}`);
    expect(ran).toEqual([...round(1), ...round(2)]);
  });

  it("resumes at the agent the checkpoint names", async () => {
    const { ran, runner } = fakeRunner({ round: 3, step: "execute" }, 3);
    await runGraph(runner);
    expect(ran).toEqual(["3:runner", "3:repairer", "3:measure", "3:decide"]);
  });

  it("draws the agent graph for the paper", async () => {
    const mermaid = await engineGraphMermaid();
    for (const agent of Object.values(AGENTS)) expect(mermaid).toContain(agent);
  });
});
