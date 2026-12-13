"use client";
/**
 * The verdict face-off: what the test expects | what the intent says | what the code did.
 * The intent sits in the middle as the judge. The side at fault takes its colour and a heavier rule;
 * the other side stays quiet. This is the one bold element of the UI.
 */
import type { VerdictKind } from "@testingtool/core";
import { useState, type ReactNode } from "react";
import type { TestState } from "@/lib/run-state";

export const VERDICT_TEXT: Record<VerdictKind, string> = {
  "code-bug": "Bug in your code",
  "test-bug": "Wrong test",
  unsure: "Needs your review",
};

const VERDICT_COLOR: Record<VerdictKind, string> = {
  "code-bug": "text-carmine",
  "test-bug": "text-cobalt",
  unsure: "text-ochre",
};

const VOTE_BG: Record<VerdictKind, string> = {
  "code-bug": "bg-carmine",
  "test-bug": "bg-cobalt",
  unsure: "bg-ochre",
};

function Side({ label, value, fault, align }: { label: string; value: string; fault: "test" | "code" | null; align: "left" | "right" }) {
  const isFault = fault !== null;
  const color = fault === "code" ? "border-carmine text-carmine" : fault === "test" ? "border-cobalt text-cobalt" : "border-rule text-ink";
  return (
    <div className={`flex flex-col gap-1 ${align === "right" ? "@lg:text-right" : ""} ${isFault ? "border-t-4" : "border-t"} ${color} pt-3`}>
      <span className="text-ink-muted">{label}</span>
      <span className={`font-mono text-[15px] ${isFault ? "font-medium" : "text-ink"}`}>{value}</span>
      {isFault && <span className="sr-only">(at fault)</span>}
    </div>
  );
}

export function VerdictCard({ test, children }: { test: TestState; children?: ReactNode }) {
  const v = test.verdict!;
  const [open, setOpen] = useState<"code" | "intent" | null>(null);
  const majority = v.votes.filter((x) => x.verdict === v.verdict).length;

  return (
    <article aria-labelledby={`verdict-title-${test.id}`} id={`verdict-${test.id}`} data-testid={`verdict-${test.id}`} data-verdict={v.verdict} className="@container flex scroll-mt-4 flex-col gap-5 rounded-panel border border-rule bg-surface p-5">
      <h3 id={`verdict-title-${test.id}`} className="text-section font-medium">
        {test.name}
      </h3>

      <div className="grid gap-4 @lg:grid-cols-[1fr_1.2fr_1fr] @lg:items-start">
        <Side label="The test expects" value={v.testExpects} fault={v.verdict === "test-bug" ? "test" : null} align="left" />
        <div className="flex flex-col gap-1 border-t border-ink pt-3 @lg:px-2 @lg:text-center">
          <span className="text-ink-muted">The docs say</span>
          <span className="text-ink">“{v.intent.summary}”</span>
          <span className="text-caption text-ink-muted">
            from {v.intent.sources.join(", ")}; expected: <span className="font-mono">{v.expected}</span>
          </span>
        </div>
        <Side label="Your code did" value={v.actual} fault={v.verdict === "code-bug" ? "code" : null} align="right" />
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <p className={`text-verdict font-semibold ${VERDICT_COLOR[v.verdict]}`} data-testid="verdict-word">
          {VERDICT_TEXT[v.verdict]}
        </p>
        <div className="flex items-center gap-3">
          <ol className="flex items-end gap-1.5" aria-label="The three votes">
            {v.votes.map((vote, i) => (
              <li
                key={i}
                title={`Vote ${i + 1}: ${VERDICT_TEXT[vote.verdict].toLowerCase()}, confidence ${vote.confidence.toFixed(2)}`}
                className={`h-6 w-2.5 rounded-[2px] motion-safe:animate-vote-in ${VOTE_BG[vote.verdict]}`}
                style={{ animationDelay: `${i * 180}ms` }}
              >
                <span className="sr-only">
                  Vote {i + 1}: {VERDICT_TEXT[vote.verdict].toLowerCase()}, confidence {vote.confidence.toFixed(2)}
                </span>
              </li>
            ))}
          </ol>
          <span className="text-ink-muted" data-testid="vote-summary">
            {v.verdict === "unsure" && majority < 2 ? "votes split 1–1–1" : `${majority} of 3 votes`}, confidence{" "}
            {v.confidence.toFixed(2)}
          </span>
        </div>
      </div>

      <p className="max-w-[72ch]">
        <span className="font-medium">Why: </span>
        {v.evidence}
      </p>

      {children}

      <div className="flex flex-wrap gap-4 border-t border-rule pt-3">
        <button className="text-cobalt underline-offset-4 hover:underline" aria-expanded={open === "code"} onClick={() => setOpen(open === "code" ? null : "code")}>
          {open === "code" ? "Hide test code" : "Show test code"}
        </button>
        <button className="text-cobalt underline-offset-4 hover:underline" aria-expanded={open === "intent"} onClick={() => setOpen(open === "intent" ? null : "intent")}>
          {open === "intent" ? "Hide failure output" : "Show failure output"}
        </button>
      </div>
      {open === "code" && <pre tabIndex={0} aria-label="Test code" className="overflow-x-auto bg-paper p-3 font-mono text-[13px]">{test.code}</pre>}
      {open === "intent" && <pre tabIndex={0} aria-label="Failure output" className="overflow-x-auto whitespace-pre-wrap bg-paper p-3 font-mono text-[13px]">{test.message ?? "No output recorded."}</pre>}
    </article>
  );
}
