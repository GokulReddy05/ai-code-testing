/**
 * What the user should do next, as one plain sentence (docs/UI-DESIGN.md 3i): per test, and for the
 * whole run. Fixed rules on the recorded result; no AI.
 */
import { checksIn, failingCheck, isRequest } from "@/lib/checks";
import { countTests, type RunState, type TestState } from "@/lib/run-state";
import { changedExpectations, shouldThrow, type Part } from "@/lib/why-failed";

const t = (text: string): Part => ({ text });
const c = (text: string): Part => ({ text: text.length > 80 ? `${text.slice(0, 80)}…` : text, code: true });

type TestInput = Pick<TestState, "status" | "code" | "targets" | "assertion" | "message" | "repairHistory">;

/** The next action for one test, or null when there is nothing to do (it passed and nothing changed). */
export function whatToDo(test: TestInput): Part[] | null {
  if (test.status === "possible-bug") {
    const target = test.targets?.[0];
    const checks = checksIn(test.code, target && !target.includes(".") ? target : undefined);
    const result = { ...(test.assertion ? { assertion: test.assertion } : {}), ...(test.message !== undefined ? { message: test.message } : {}) };
    const check = checks[failingCheck(checks, result)];
    if (!check) return [t("Read the test code. If what it expects is right, fix your code; the test stays as a check. If not, ignore this test.")];
    if (check.kind === "throws") {
      return [t("If "), c(check.input), t(" should "), ...shouldThrow(check), t(", fix your code; the test stays as a check. If it should not, ignore this test.")];
    }
    if (check.subject) return [t("If "), c(check.subject), t(" should be "), c(check.expected), t(" after "), c(check.input), t(", fix your code; the test stays as a check. If it should not, ignore this test.")];
    return [t("If "), c(check.expected), t(isRequest(check) ? " is the right response to " : " is the right result for "), c(check.input), t(", fix your code; the test stays as a check. If it is not, ignore this test.")];
  }
  if (test.status === "failed") return [t("Nothing yet: wait for the AI's fix.")];
  if (test.status === "not-run") return [t("Make the file loadable on its own (install or fake the module it needs), then run it again.")];
  const changed = changedExpectations(test as Parameters<typeof changedExpectations>[0])[0];
  if (changed) return [t("Decide which result is right. If "), c(changed.from), t(" was, fix your code.")];
  return null;
}

/** The next action for the whole run, shown under the result sentence. */
export function nextStep(run: RunState): string {
  if (run.failed) return "Start a new run. If it stops the same way, check that the code loads on its own.";
  if (!run.stopped) return "Wait: results fill in as each round finishes.";
  const c = countTests(run);
  if (c.conditions === 0) {
    return c.notRun > 0
      ? "Make the file loadable on its own (install or fake the module it needs), then start a new run."
      : "Start a new run, or paste a smaller part of the code.";
  }
  if (c.fails > 0) return `Read the ${c.fails === 1 ? "failed test" : `${c.fails} failed tests`} below, starting with the first: each says what ran, what it should give, and what to do.`;
  const changed = run.tests.filter((x) => changedExpectations(x).length > 0).length;
  if (changed > 0) return `Nothing failed, but check ${changed === 1 ? "the test" : `the ${changed} tests`} marked "Check this": the AI changed what ${changed === 1 ? "it expects" : "they expect"}.`;
  const cov = run.coverage.at(-1);
  return cov && cov.line < 100 ? `Nothing to fix. ${Math.round(cov.line)}% of lines were tested; the rest has no tests yet.` : "Nothing to fix.";
}
