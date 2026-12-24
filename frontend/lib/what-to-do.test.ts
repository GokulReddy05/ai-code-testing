import { describe, expect, it } from "vitest";
import type { RunState, TestState } from "./run-state";
import { nextStep, whatToDo } from "./what-to-do";

type Input = Parameters<typeof whatToDo>[0];
const say = (x: Partial<Input>) => whatToDo({ status: "possible-bug", code: "", repairHistory: [], ...x } as Input)?.map((p) => p.text).join("") ?? null;

describe("what to do about one test", () => {
  it("a possible bug names the call and the expected result", () => {
    expect(say({ code: "assert.strictEqual(mod.shippingCost(500), 0);", assertion: { expected: "0", actual: "40" } })).toBe(
      "If 0 is the right result for shippingCost(500), fix your code; the test stays as a check. If it is not, ignore this test.",
    );
  });
  it("a missing error is worded as one", () => {
    expect(say({ code: "assert.throws(() => mod.applyDiscount(100, -5), RangeError);", message: "Missing expected exception (RangeError)." })).toBe(
      "If applyDiscount(100, -5) should stop with RangeError, fix your code; the test stays as a check. If it should not, ignore this test.",
    );
  });
  it("a test being fixed, one that could not run, one the AI changed, one that passed", () => {
    expect(say({ status: "failed" })).toBe("Nothing yet: wait for the AI's fix.");
    expect(say({ status: "not-run" })).toContain("Make the file loadable");
    expect(say({ status: "repaired", code: "assert.strictEqual(mod.f(1), 40);", repairHistory: [{ before: "assert.strictEqual(mod.f(1), 0);" }] as TestState["repairHistory"] })).toBe(
      "Decide which result is right. If 0 was, fix your code.",
    );
    expect(say({ status: "passed" })).toBeNull();
  });
});

describe("what to do next for the whole run", () => {
  const run = (x: Partial<RunState>): RunState => ({ runId: "r", rounds: [], tests: [], coverage: [], localizations: [], lastSeq: 0, ...x });
  const test = (status: TestState["status"]) => ({ id: status, status, code: "", repairHistory: [] }) as unknown as TestState;
  const stopped = { stopped: {} as NonNullable<RunState["stopped"]> };
  it("while running, and after a crash", () => {
    expect(nextStep(run({}))).toBe("Wait: results fill in as each round finishes.");
    expect(nextStep(run({ failed: { message: "x" } }))).toContain("Start a new run");
  });
  it("points at the failed tests, or says nothing needs fixing", () => {
    expect(nextStep(run({ ...stopped, tests: [test("possible-bug"), test("passed")] }))).toContain("Read the failed test below");
    expect(nextStep(run({ ...stopped, tests: [test("passed")], coverage: [{ round: 1, line: 84.4, branch: 70 }] }))).toBe("Nothing to fix. 84% of lines were tested; the rest has no tests yet.");
    expect(nextStep(run({ ...stopped, tests: [test("not-run")] }))).toContain("Make the file loadable");
  });
});
