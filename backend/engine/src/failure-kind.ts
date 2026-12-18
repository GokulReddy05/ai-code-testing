/**
 * Why did a test fail? A plain rule on the failure's message and stack (no AI):
 *
 *   checked     the test ran the code and its result differed from what the test expected:
 *               an AssertionError, or an HTTP check such as supertest's "expected X, got Y"
 *   code-crash  the code under test threw: the first stack frame is in the project's own files
 *   test-crash  the test broke by itself: the error starts in the generated test file
 *               ("x is not defined", "mod.x is not a function"), or the test could not even
 *               reach the code (a module that does not exist, a refused connection)
 *
 * "checked" and "code-crash" failures that survive 2 repairs are possible bugs in the code.
 * A "test-crash" never tested the code, so after 2 repairs that test is removed as broken.
 */
import { GENERATED_TEST_DIR } from "@testingtool/generator";

export type FailureKind = "checked" | "code-crash" | "test-crash";

const TEST_DIR = `${GENERATED_TEST_DIR}/`;

export function failureKind(failure: { message?: string; stack?: string; hasAssertion?: boolean }): FailureKind {
  const message = failure.message ?? "";
  const stack = failure.stack ?? "";
  const head = stack.split("\n", 1)[0] ?? "";
  if (failure.hasAssertion || /^AssertionError\b/.test(head) || /^AssertionError\b/.test(message)) return "checked";
  // HTTP assertions (supertest and similar) throw a plain Error "expected … got …" from inside the library.
  if (/^expected\b[\s\S]*\bgot\b/i.test(message)) return "checked";
  if (/ECONNREFUSED|Cannot find module|MODULE_NOT_FOUND/.test(message)) return "test-crash";

  const frame = firstFrame(stack);
  if (frame === null) return "test-crash";
  if (frame.includes(TEST_DIR)) return "test-crash";
  // Node's own internals and installed packages are neither the code under test nor the test.
  if (frame.includes("node_modules/") || frame.includes("node_modules\\") || !/[\\/]/.test(frame)) return "test-crash";
  return "code-crash";
}

/** The file of the first "at …" line of a stack trace, or null when there is none. */
function firstFrame(stack: string): string | null {
  for (const line of stack.split("\n").slice(1)) {
    const m = /^\s*at (?:.*\()?(.+?):\d+:\d+\)?\s*$/.exec(line);
    if (m) return m[1]!;
  }
  return null;
}
