import { possibleBugs, type RunState } from "./run-state";

/** The possible bugs of a run as a Markdown report a developer can paste into an issue. */
export function bugReportMarkdown(run: RunState): string {
  const file = run.started?.input.kind === "paste" ? run.started.input.fileName : run.started?.input.filePath ?? "unknown file";
  const bugs = possibleBugs(run);
  const lines = [
    `# Bug report: ${file}`,
    "",
    `TestingTool found ${bugs.length} possible ${bugs.length === 1 ? "bug" : "bugs"} in the code: tests that still failed after 2 attempts to fix the test.`,
    "",
  ];
  bugs.forEach((t, i) => {
    lines.push(`## ${i + 1}. ${t.name}`, "");
    if (t.assertion) lines.push(`- **Expected:** ${t.assertion.expected}`, `- **Actual:** ${t.assertion.actual}`, "");
    else if (t.message) lines.push(`- **Failure:** ${t.message.split("\n")[0]}`, "");
    lines.push("Test that shows it:", "", "```js", t.code, "```", "");
  });
  return lines.join("\n");
}
