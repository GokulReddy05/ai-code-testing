import { codeBugs, type RunState } from "./run-state";

/** The code-bug verdicts of a run as a Markdown report a developer can paste into an issue. */
export function bugReportMarkdown(run: RunState): string {
  const file = run.started?.input.kind === "paste" ? run.started.input.fileName : run.started?.input.filePath ?? "unknown file";
  const bugs = codeBugs(run);
  const lines = [`# Bug report: ${file}`, "", `TestingTool found ${bugs.length} likely ${bugs.length === 1 ? "bug" : "bugs"} in the code.`, ""];
  bugs.forEach((t, i) => {
    const v = t.verdict!;
    const agree = v.votes.filter((x) => x.verdict === "code-bug").length;
    lines.push(
      `## ${i + 1}. ${t.name}`,
      "",
      `- **Intended:** ${v.intent.summary} (from ${v.intent.sources.join(", ")})`,
      `- **Expected:** ${v.expected}`,
      `- **Actual:** ${v.actual}`,
      `- **Confidence:** ${v.confidence.toFixed(2)} (${agree} of 3 votes)`,
      "",
      v.evidence,
      "",
      "Test that shows it:",
      "",
      "```js",
      t.code,
      "```",
      "",
    );
  });
  return lines.join("\n");
}

