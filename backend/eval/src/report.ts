/**
 * Build the paper's tables from the result files.
 *
 *   npm run eval:report -- [--project express]
 *
 * Writes backend/eval/results/report/<project>.md (readable), <project>-bugs.csv
 * and <project>-tables.tex (LaTeX, pasted into the paper).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { bootstrapCI, mcnemar, summarizeConfig, type ConfigSummary } from "./metrics.ts";
import { CONFIGS, summarize, type BugResult } from "./run-bug.ts";

const RESULTS = path.resolve(import.meta.dirname, "../results");
const RUNS = path.resolve(import.meta.dirname, "../../../runs");

export function loadResults(resultsDir: string, project: string, config: string): BugResult[] {
  const dir = path.join(resultsDir, project, config);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^bug-\d+\.json$/.test(f))
    .map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as BugResult)
    // Scored here from the saved labels, so every bug is scored by the same, current rule.
    .map((r) => ({ ...r, summary: summarize(r.tests, r.labelled) }))
    .sort((a, b) => a.bug - b.bug);
}

/**
 * Live Gemini usage of a run across all its sessions. Each session (start, or resume after a crash
 * or quota stop) has its own counter in the "budget" events, so a drop marks a new session:
 * the total is the sum of each session's last value.
 */
export function sessionTotals(events: ReadonlyArray<{ type: string; calls?: number; inputTokens?: number; outputTokens?: number }>): { calls: number; inputTokens: number; outputTokens: number } | null {
  const budgets = events.filter((e) => e.type === "budget");
  if (budgets.length === 0) return null;
  const total = { calls: 0, inputTokens: 0, outputTokens: 0 };
  let last = { calls: 0, inputTokens: 0, outputTokens: 0 };
  for (const b of budgets) {
    const cur = { calls: b.calls ?? 0, inputTokens: b.inputTokens ?? 0, outputTokens: b.outputTokens ?? 0 };
    if (cur.calls < last.calls) {
      total.calls += last.calls;
      total.inputTokens += last.inputTokens;
      total.outputTokens += last.outputTokens;
    }
    last = cur;
  }
  return { calls: total.calls + last.calls, inputTokens: total.inputTokens + last.inputTokens, outputTokens: total.outputTokens + last.outputTokens };
}

/** A run's saved events; none for a TestPilot run (it keeps no event log). */
function runEvents(r: BugResult, runsDir: string): Array<{ type: string }> {
  const file = path.join(runsDir, r.runId, "events.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as { type: string });
}

/** Use the whole run's live usage (all sessions), from its events. */
export function withRunUsage(r: BugResult, events: ReadonlyArray<{ type: string }>): BugResult {
  const t = sessionTotals(events);
  return t && t.calls >= r.usage.calls ? { ...r, usage: { ...r.usage, ...t } } : r;
}

/**
 * Requests a run needed, counted the same way for both tools: an answer served from the cache (left
 * by an earlier run) still stands for one request. The tokens of cached answers are not in `usage`,
 * so `liveCalls` keeps how many requests the recorded tokens belong to.
 * `usage.cachedCalls` covers only a run's last session, so for a resumed LangGraph run the event log
 * (one event per answer used: a round of tests, a repair) is the floor.
 */
export function withRequests(r: BugResult, events: ReadonlyArray<{ type: string }> = []): BugResult & { liveCalls: number } {
  const answers = events.filter((e) => e.type === "tests.generated" || e.type === "repair").length;
  const requests = Math.max(answers, r.usage.calls + r.usage.cachedCalls);
  return { ...r, liveCalls: r.usage.calls, usage: { ...r.usage, calls: requests } };
}

/** Mean input tokens per bug, estimated as (tokens per live request) x (requests per bug). */
export function estimatedInputTokens(rs: ReadonlyArray<BugResult & { liveCalls?: number }>): number {
  const live = rs.reduce((n, r) => n + (r.liveCalls ?? r.usage.calls), 0);
  if (live === 0) return NaN;
  const perRequest = rs.reduce((n, r) => n + r.usage.inputTokens, 0) / live;
  return (perRequest * rs.reduce((n, r) => n + r.usage.calls, 0)) / rs.length;
}

/** A run that crashed (network, Docker) has no valid result yet; it is re-run, not scored. */
export function isCompleted(r: BugResult): boolean {
  return r.stop?.reason !== "error";
}

const pct = (x: number) => (Number.isNaN(x) ? "–" : `${(x * 100).toFixed(1)}%`);
const num = (x: number, d = 2) => (Number.isNaN(x) ? "–" : x.toFixed(d));
const ci = ([lo, hi]: [number, number], f: (x: number) => string) => (Number.isNaN(lo) ? "" : ` [${f(lo)}, ${f(hi)}]`);

export function buildReport(project: string, allByConfig: Record<string, BugResult[]>): { md: string; bugsCsv: string; tex: string } {
  const byConfig: Record<string, BugResult[]> = Object.fromEntries(Object.entries(allByConfig).map(([c, rs]) => [c, rs.filter(isCompleted)]));
  const crashed = Object.entries(allByConfig).flatMap(([c, rs]) => rs.filter((r) => !isCompleted(r)).map((r) => ({ c, r })));
  const summaries: ConfigSummary[] = Object.entries(byConfig).map(([c, rs]) => summarizeConfig(c, rs));
  const md: string[] = [`# Results: BugsJS ${project}`, "", `Generated ${new Date().toISOString()} from backend/eval/results/${project}/.`, ""];

  if (crashed.length > 0) {
    md.push(
      `**Not scored (the run crashed and will be re-run):** ${crashed.map(({ c, r }) => `bug ${r.bug} (${c}): ${(r.stop?.message ?? "error").split("\n")[0]!.slice(0, 80)}`).join("; ")}.`,
      "",
    );
  }

  md.push(
    "## Results per tool",
    "",
    "RQ1 = coverage, RQ2 = bugs revealed (a test fails on the buggy code and passes on the fixed code) and reported as possible bugs, RQ3 = bug-revealing tests that a repair turned into passing on the buggy code (hidden), RQ4 = cost.",
    "",
    "| Tool | Bugs | Line cov. (RQ1) | Branch cov. (RQ1) | Revealed (RQ2) | **Reported** (RQ2) | False reports | Hidden (RQ3) | Requests/bug (RQ4) | Input tokens/bug (RQ4) | Stop reasons |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
  );
  const covs = (config: string, k: "line" | "branch") => (byConfig[config] ?? []).flatMap((r) => (r.coverage ? [r.coverage[k]] : []));
  const meanOf = (xs: number[]) => (xs.length === 0 ? NaN : xs.reduce((a, b) => a + b, 0) / xs.length);
  const lineCI = (config: string) => bootstrapCI(covs(config, "line"), meanOf);
  const branchCI = (config: string) => bootstrapCI(covs(config, "branch"), meanOf);
  const tokens = (config: string) => {
    const t = estimatedInputTokens(byConfig[config] ?? []);
    return Number.isNaN(t) ? "–" : `~${Math.round(t / 1000)}k`;
  };
  for (const s of summaries) {
    md.push(
      `| ${s.config} | ${s.bugs} | ${num(s.meanLine, 1)}%${ci(lineCI(s.config), (x) => num(x, 1))} | ${num(s.meanBranch, 1)}%${ci(branchCI(s.config), (x) => num(x, 1))} | ${s.revealed} | **${s.detected}** | ${s.falseAlarms} | ${s.hidden} of ${s.revealingTests} | ${num(s.meanCalls, 1)} | ${tokens(s.config)} | ${Object.entries(s.stopReasons).map(([k, v]) => `${k} ${v}`).join(", ")} |`,
    );
  }
  md.push(
    "",
    "Coverage: mean over bugs, with a 95% bootstrap CI. Requests/bug counts every AI answer a run used, cached or not, the same way for both tools. Input tokens/bug is an estimate: the mean size of the requests that were sent live, times requests/bug. TestPilot never reports bugs (it deletes failing tests), so it cannot have false reports.",
    "",
  );

  // Paired comparison on the same bugs: LangGraph loop vs TestPilot.
  const ours = byConfig["langgraph"] ?? [];
  const tp = byConfig["testpilot"] ?? [];
  const paired = ours.filter((r) => tp.some((x) => x.bug === r.bug));
  if (paired.length > 0) {
    const other = (r: BugResult) => tp.find((x) => x.bug === r.bug)!;
    const diffs = paired.flatMap((r) => (r.coverage && other(r).coverage ? [r.coverage.line - other(r).coverage!.line] : []));
    const bdiffs = paired.flatMap((r) => (r.coverage && other(r).coverage ? [r.coverage.branch - other(r).coverage!.branch] : []));
    const higher = diffs.filter((d) => d > 0).length;
    md.push(
      `**LangGraph vs TestPilot on ${paired.length} paired bugs:** line coverage ${higher} of ${diffs.length} bugs higher with LangGraph; mean difference ${num(meanOf(diffs), 1)} points${ci(bootstrapCI(diffs, meanOf), (x) => num(x, 1))} (line), ${num(meanOf(bdiffs), 1)} points${ci(bootstrapCI(bdiffs, meanOf), (x) => num(x, 1))} (branch).`,
      "",
    );
    const m = mcnemar(paired.map((r) => r.summary.revealed), paired.map((r) => other(r).summary.revealed));
    md.push(`**McNemar (bugs revealed, ${paired.length} paired bugs):** only LangGraph ${m.onlyA}, only TestPilot ${m.onlyB}, p = ${num(m.p, 3)}.`, "");
  }

  md.push("## Per bug", "", "| Bug | Tool | Target | Revealed | Reported | False reports | Hidden | Coverage | Requests | Stop |", "|---|---|---|---|---|---|---|---|---|---|");
  const bugsCsv = ["project,bug,config,target,category,revealed,detected,false_alarms,hidden,line,branch,intent,requests,cached_calls,input_tokens,output_tokens,rounds,stop,label_problem"];
  for (const [config, rs] of Object.entries(byConfig)) {
    for (const r of rs) {
      md.push(
        `| ${r.bug} | ${config} | \`${r.target}\` | ${r.summary.revealed ? "yes" : "no"} | ${r.summary.detected ? "**yes**" : "no"} | ${r.summary.falseAlarms} | ${r.summary.hidden} | ${r.coverage ? `${r.coverage.line}% / ${r.coverage.branch}%` : "–"} | ${r.usage.calls} | ${r.stop?.reason ?? "–"}${r.labelProblem ? " ⚠ label problem" : ""} |`,
      );
      bugsCsv.push(
        [project, r.bug, config, r.target, JSON.stringify(r.category ?? ""), r.summary.revealed, r.summary.detected, r.summary.falseAlarms, r.summary.hidden, r.coverage?.line ?? "", r.coverage?.branch ?? "", r.intentCoverage ?? "", r.usage.calls, r.usage.cachedCalls, r.usage.inputTokens, r.usage.outputTokens, r.rounds, r.stop?.reason ?? "", Boolean(r.labelProblem)].join(","),
      );
    }
  }
  md.push("");

  const texRow = (s: ConfigSummary) => `${s.config} & ${s.bugs} & ${s.revealed} & \\textbf{${s.detected}} & ${s.falseAlarms} & ${s.hidden}/${s.revealingTests} & ${num(s.meanLine, 1)} & ${num(s.meanBranch, 1)} & ${num(s.meanCalls, 1)} \\\\`;
  const tex = [
    "% Generated by npm run eval:report. Do not edit by hand.",
    "\\begin{table}[t]\\centering",
    `\\caption{TestingTool (LangGraph) vs.\\ TestPilot on BugsJS ${project}.}`,
    "\\begin{tabular}{lrrrrrrrr}\\toprule",
    "Tool & Bugs & Revealed & Reported & False rep. & Hidden & Line \\% & Branch \\% & Requests \\\\ \\midrule",
    ...summaries.map(texRow),
    "\\bottomrule\\end{tabular}\\end{table}",
    "",
  ].join("\n");

  return { md: md.join("\n"), bugsCsv: `${bugsCsv.join("\n")}\n`, tex };
}

function main() {
  const { values } = parseArgs({ options: { project: { type: "string", default: "express" } } });
  const project = values.project!.toLowerCase();
  const byConfig: Record<string, BugResult[]> = {};
  for (const c of CONFIGS) {
    const rs = loadResults(RESULTS, project, c).map((r) => {
      const events = runEvents(r, RUNS);
      return withRequests(withRunUsage(r, events), events);
    });
    if (rs.length > 0) byConfig[c] = rs;
  }
  if (Object.keys(byConfig).length === 0) throw new Error(`No results yet in ${path.join(RESULTS, project)}`);
  const out = buildReport(project, byConfig);
  const dir = path.join(RESULTS, "report");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${project}.md`), out.md);
  writeFileSync(path.join(dir, `${project}-bugs.csv`), out.bugsCsv);
  writeFileSync(path.join(dir, `${project}-tables.tex`), out.tex);
  console.log(out.md);
  console.log(`\nWritten to ${dir}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) main();
