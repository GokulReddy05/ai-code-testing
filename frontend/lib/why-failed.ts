/**
 * Why a test failed, as one plain sentence (docs/UI-DESIGN.md 3g): what ran, what should have
 * happened, and what happened instead. Fixed rules on the recorded failure; no AI.
 */
import { checksIn, failingCheck, gotText, type Check } from "@/lib/checks";
import type { TestState } from "@/lib/run-state";

/** A piece of the sentence; `code` pieces are shown in the code font. */
export interface Part {
  text: string;
  code?: boolean;
}

const t = (text: string): Part => ({ text });
const c = (text: string): Part => ({ text: text.length > 160 ? `${text.slice(0, 160)}…` : text, code: true });

/** The test's own code or its set-up broke, so the code under test was never checked. */
const SETUP_BROKE = /Cannot find module|ECONNREFUSED/;

export function whyFailed(test: Pick<TestState, "status" | "code" | "targets" | "assertion" | "message" | "stack">): Part[] | null {
  if (test.status !== "failed" && test.status !== "possible-bug" && test.status !== "not-run") return null;
  const message = firstLine(test.message);
  if (test.status === "not-run") return message ? [t("the test could not start. "), c(message)] : [t("the test could not start, and no reason was recorded.")];

  const target = test.targets?.[0];
  const checks = checksIn(test.code, target && !target.includes(".") ? target : undefined);
  const result = { ...(test.assertion ? { assertion: test.assertion } : {}), ...(test.message !== undefined ? { message: test.message } : {}) };
  const check = checks[failingCheck(checks, result)];
  const ran: Part[] = check ? [t(isRequest(check) ? "the test sent " : "the test ran "), c(check.input), t(". ")] : [];

  if (/^Missing expected (exception|rejection)/.test(message)) {
    return [...ran, t(check ? "It should " : "Your code should "), ...shouldThrow(check), t(", but your code finished without any error.")];
  }
  const got = gotText(result);
  if (got !== null && check?.kind === "throws") {
    const returned = /^returns?\s+([\s\S]+)$/.exec(got);
    return [...ran, t("It should "), ...shouldThrow(check), t(returned ? ", but your code returned " : ", but it gave "), c(returned ? returned[1]! : got), t(".")];
  }
  if (got !== null) {
    const want = c(check ? check.expected : (test.assertion?.expected ?? "another value"));
    if (check?.subject) return [...ran, t("Afterwards "), c(check.subject), t(" should be "), want, t(", but it was "), c(got), t(".")];
    if (check && isRequest(check)) return [...ran, t("The response should be "), want, t(", but your code answered "), c(got), t(".")];
    return [...ran, t(check ? "It should give " : "The test expected "), want, t(", but your code gave "), c(got), t(".")];
  }
  if (!message) return [...ran, t("It failed, but no reason was recorded. Open the test code below to see what it does.")];

  const file = crashFile(test.stack);
  if (file && !SETUP_BROKE.test(message)) return [...ran, t("Your code stopped with an error in "), c(file), t(": "), c(message)];
  if (/^\S+ is not defined$|is not a function$|^Cannot (read|set|destructure)/.test(message) || SETUP_BROKE.test(message)) {
    return [t("the test itself broke before it could check your code: "), c(message)];
  }
  return [...ran, t("It stopped with: "), c(message)];
}

export interface ChangedExpectation {
  input: string;
  from: string;
  to: string;
}

/** For a test that passes after a fix: the checks whose expected result the AI changed (same input, other result). */
export function changedExpectations(test: Pick<TestState, "status" | "code" | "targets" | "repairHistory">): ChangedExpectation[] {
  const original = test.repairHistory[0]?.before;
  if (test.status !== "repaired" || original === undefined) return [];
  const target = test.targets?.[0];
  const read = (code?: string) => checksIn(code, target && !target.includes(".") ? target : undefined);
  const name = (k: Check) => (k.subject ? `${k.subject} after ${k.input}` : k.input);
  const same = (s: string) => s.replace(/["`]/g, "'").replace(/\s+/g, "");
  const now = read(test.code);
  const seen = new Map<string, number>();
  return read(original).flatMap((was) => {
    // The same call can be checked twice: compare the 1st with the 1st, the 2nd with the 2nd.
    const key = same(name(was));
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    const is = now.filter((k) => same(name(k)) === key)[n];
    return is && same(is.expected) !== same(was.expected) ? [{ input: name(was), from: was.expected, to: is.expected }] : [];
  });
}

const firstLine = (s?: string) => (s ?? "").split("\n").find((l) => l.trim())?.trim() ?? "";
const isRequest = (k: Check) => /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) /.test(k.input);

export function shouldThrow(check?: Check): Part[] {
  const what = check?.expected.replace(/^throws\s+/, "");
  if (!what || what === "an error") return [t("stop with an error")];
  return what.startsWith("/") ? [t("stop with an error matching "), c(what)] : [t("stop with "), c(what)];
}

/** The project file an error started in, or null when it started in the test or an installed package. */
function crashFile(stack?: string): string | null {
  const frame = (stack ?? "").split("\n").map((l) => /^\s*at (?:.*\()?(.+?):\d+:\d+\)?\s*$/.exec(l)?.[1]).find(Boolean);
  if (!frame || /node_modules|tt-tests/.test(frame) || !/[\\/]/.test(frame) || frame.startsWith("node:")) return null;
  return frame.split(/[\\/]/).at(-1)!;
}
