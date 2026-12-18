/**
 * The recursive loop as a LangGraph graph: one node per agent, one edge per hand-off.
 *
 *   START ─▶ analyzer ─▶ test_writer ─▶ runner ─▶ repairer ─▶ measure ─▶ decide ─┬─▶ analyzer (next round)
 *                                                                                └─▶ END (a stop rule holds)
 *
 * The graph only decides WHO runs next. What each agent does lives in engine.ts (`runStep`), and
 * our own JSON checkpoint (`state.next`) stays the source of truth, so a run stopped by the daily
 * quota resumes at exactly the node it was cut off in (START routes there).
 */
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import type { StepName } from "@testingtool/core";

/** The agent (graph node) behind each step of the shared event contract. */
export const AGENTS = {
  analyze: "analyzer",
  generate: "test_writer",
  execute: "runner",
  oracle: "repairer", // judges first when the oracle is on, then repairs failing tests
  measure: "measure",
  decide: "decide",
} as const satisfies Record<StepName, string>;

export type AgentName = (typeof AGENTS)[StepName];

/** What the graph needs from the engine. */
export interface StepRunner {
  /** The step to run next, or null when the run has stopped. */
  next(): StepName | null;
  /** Run one step; it must be the step `next()` names. */
  run(step: StepName): Promise<void>;
}

/** LangGraph's own state is only a step counter: the engine keeps (and checkpoints) the real state. */
const LoopState = Annotation.Root({
  steps: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
});

export function buildEngineGraph(runner: StepRunner) {
  const node = (step: StepName) => async () => {
    await runner.run(step);
    return { steps: 1 };
  };
  const resumeAt = (): AgentName | typeof END => {
    const s = runner.next();
    return s ? AGENTS[s] : END;
  };
  const afterDecide = (): typeof AGENTS.analyze | typeof END => (runner.next() ? AGENTS.analyze : END);

  return new StateGraph(LoopState)
    .addNode(AGENTS.analyze, node("analyze"))
    .addNode(AGENTS.generate, node("generate"))
    .addNode(AGENTS.execute, node("execute"))
    .addNode(AGENTS.oracle, node("oracle"))
    .addNode(AGENTS.measure, node("measure"))
    .addNode(AGENTS.decide, node("decide"))
    .addConditionalEdges(START, resumeAt, [...Object.values(AGENTS), END])
    .addEdge(AGENTS.analyze, AGENTS.generate)
    .addEdge(AGENTS.generate, AGENTS.execute)
    .addEdge(AGENTS.execute, AGENTS.oracle)
    .addEdge(AGENTS.oracle, AGENTS.measure)
    .addEdge(AGENTS.measure, AGENTS.decide)
    .addConditionalEdges(AGENTS.decide, afterDecide, [AGENTS.analyze, END])
    .compile();
}

/** Run the graph until a stop rule ends it. Stop rules bound the rounds, so the step limit is only a safety net. */
export async function runGraph(runner: StepRunner): Promise<void> {
  await buildEngineGraph(runner).invoke({}, { recursionLimit: 10_000 });
}

/** The agent graph as Mermaid text: the paper's figure and the README diagram. */
export async function engineGraphMermaid(): Promise<string> {
  const g = buildEngineGraph({ next: () => null, run: async () => {} });
  return (await g.getGraphAsync()).drawMermaid();
}
