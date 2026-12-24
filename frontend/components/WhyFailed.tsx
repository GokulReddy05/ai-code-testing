import type { TestState } from "@/lib/run-state";
import { whatToDo } from "@/lib/what-to-do";
import { changedExpectations, whyFailed } from "@/lib/why-failed";

/** "Why it failed: …", one plain sentence. Shown under a failed row and on its Possible bugs card. */
export function WhyFailed({ test, className = "" }: { test: TestState; className?: string }) {
  const parts = whyFailed(test);
  if (!parts) return null;
  return (
    <p className={`leading-relaxed break-words ${className}`} data-testid="why-failed">
      <span className="font-semibold">Why it failed: </span>
      {parts.map((p, i) => (p.code ? <Code key={i}>{p.text}</Code> : <span key={i}>{p.text}</span>))}
    </p>
  );
}

/** A passing test whose expected result the AI changed: the user must judge which result is right. */
export function ChangedExpectationNote({ test }: { test: TestState }) {
  return changedExpectations(test).map((x, i) => (
    <p key={i} className="leading-relaxed break-words" data-testid="changed-expectation">
      <span className="font-semibold">Check this: </span>
      the AI changed the expected result of <Code>{x.input}</Code> from <Code>{x.from}</Code> to <Code>{x.to}</Code> to make this test pass. If <Code>{x.from}</Code> was right, your code has a bug.
    </p>
  ));
}

function Code({ children }: { children: string }) {
  return <code className="rounded bg-surface px-1 py-0.5 font-mono text-[13px] ring-1 ring-rule">{children}</code>;
}

/** "What to do: …", the next action for this test (docs/UI-DESIGN.md 3i). Nothing for a test with nothing to do. */
export function WhatToDo({ test, className = "" }: { test: TestState; className?: string }) {
  const parts = whatToDo(test);
  if (!parts) return null;
  return (
    <p className={`mt-1 leading-relaxed break-words ${className}`} data-testid="what-to-do">
      <span className="font-semibold">What to do: </span>
      {parts.map((p, i) => (p.code ? <Code key={i}>{p.text}</Code> : <span key={i}>{p.text}</span>))}
    </p>
  );
}
