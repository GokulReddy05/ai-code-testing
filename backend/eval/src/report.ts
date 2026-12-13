/**
 * Build the paper's tables from the result files.
 *
 *   npm run eval:report -- [--project express]
 *
 * Writes backend/eval/results/report/<project>.md (readable), <project>-bugs.csv,
 * <project>-verdicts.csv and <project>-tables.tex (LaTeX, pasted into the paper).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { bootstrapCI, brier, confusion, f1, mcc, mcnemar, precision, recall, summarizeConfig, verdictRows, type ConfigSummary, type VerdictRow } from "./metrics.ts";
import { CONFIGS, type BugResult } from "./run-bug.ts";

const RESULTS = path.resolve(import.meta.dirname, "../results");

export function loadResults(resultsDir: string, project: string, config: string): BugResult[] {
  const dir = path.join(resultsDir, project, config);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^bug-\d+\.json$/.test(f))
    .map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as BugResult)
    .sort((a, b) => a.bug - b.bug);
}

const pct = (x: number) => (Number.isNaN(x) ? "–" : `${(x * 100).toFixed(1)}%`);
const num = (x: number, d = 2) => (Number.isNaN(x) ? "–" : x.toFixed(d));
const ci = ([lo, hi]: [number, number], f: (x: number) => string) => (Number.isNaN(lo) ? "" : ` [${f(lo)}, ${f(hi)}]`);

export interface Rq1 {
  n: number;
  confusion: ReturnType<typeof confusion>;
  precision: number;
  recall: number;
  f1: number;
  mcc: number;
  ci: { precision: [number, number]; recall: [number, number]; mcc: [number, number] };
  abstention: number;
  brier: number;
  agreement: { unanimous: number; unanimousAccuracy: number; split: number; splitAccuracy: number };
}

export function rq1(rows: readonly VerdictRow[]): Rq1 {
  const c = confusion(rows);
  const correct = (r: VerdictRow) => (r.verdict === "code-bug") === r.truthCodeBug;
  const decided = rows.filter((r) => r.agreement >= 2);
  const unanimous = rows.filter((r) => r.agreement === 3);
  const split = decided.filter((r) => r.agreement === 2);
  return {
    n: rows.length,
    confusion: c,
    precision: precision(c),
    recall: recall(c),
    f1: f1(c),
    mcc: mcc(c),
    ci: {
      precision: bootstrapCI(rows, (xs) => precision(confusion(xs))),
      recall: bootstrapCI(rows, (xs) => recall(confusion(xs))),
      mcc: bootstrapCI(rows, (xs) => mcc(confusion(xs))),
    },
    abstention: rows.length === 0 ? NaN : rows.filter((r) => r.verdict === "unsure").length / rows.length,
    brier: brier(rows),
    agreement: {
      unanimous: unanimous.length,
      unanimousAccuracy: unanimous.length === 0 ? NaN : unanimous.filter(correct).length / unanimous.length,
      split: split.length,
      splitAccuracy: split.length === 0 ? NaN : split.filter(correct).length / split.length,
    },
  };
}

export function buildReport(project: string, byConfig: Record<string, BugResult[]>): { md: string; bugsCsv: string; verdictsCsv: string; tex: string } {
  const summaries: ConfigSummary[] = Object.entries(byConfig).map(([c, rs]) => summarizeConfig(c, rs));
  const rows = verdictRows(byConfig["full"] ?? []);
  const r1 = rq1(rows);
  const md: string[] = [`# Results: BugsJS ${project}`, "", `Generated ${new Date().toISOString()} from backend/eval/results/${project}/.`, ""];

  md.push("## RQ1: Oracle accuracy (full tool)", "");
  if (r1.n === 0) md.push("No judged tests yet.", "");
  else {
    const c = r1.confusion;
    md.push(
      `Judged tests with a truth label: **${r1.n}** (${c.tp + c.fn} truly reveal the bug).`,
      "",
      "| Metric | Value [95% bootstrap CI] |",
      "|---|---|",
      `| **MCC** | **${num(r1.mcc)}**${ci(r1.ci.mcc, (x) => num(x))} |`,
      `| Precision (code bug) | ${pct(r1.precision)}${ci(r1.ci.precision, pct)} |`,
      `| Recall (code bug) | ${pct(r1.recall)}${ci(r1.ci.recall, pct)} |`,
      `| F1 | ${pct(r1.f1)} |`,
      `| Abstention (unsure) | ${pct(r1.abstention)} |`,
      `| Brier score (lower is better) | ${num(r1.brier, 3)} |`,
      `| Unanimous votes (3-0) | ${r1.agreement.unanimous}, accuracy ${pct(r1.agreement.unanimousAccuracy)} |`,
      `| Split votes (2-1) | ${r1.agreement.split}, accuracy ${pct(r1.agreement.splitAccuracy)} |`,
      "",
      "| | truly a code bug | not a code bug |",
      "|---|---|---|",
      `| judged code bug | ${c.tp} | ${c.fp} |`,
      `| judged test bug / unsure | ${c.fn} | ${c.tn} |`,
      "",
    );
  }

  md.push("## RQ2–RQ4: Per configuration", "", "| Config | Bugs | Revealed | **Detected** | False alarms | Hidden (RQ3) | Line cov. | Branch cov. | Calls/bug | Stop reasons |", "|---|---|---|---|---|---|---|---|---|---|");
  for (const s of summaries) {
    md.push(
      `| ${s.config} | ${s.bugs} | ${s.revealed} | **${s.detected}** | ${s.falseAlarms} | ${s.hidden} of ${s.revealingTests} | ${num(s.meanLine, 1)}% | ${num(s.meanBranch, 1)}% | ${num(s.meanCalls, 1)} | ${Object.entries(s.stopReasons).map(([k, v]) => `${k} ${v}`).join(", ")} |`,
    );
  }
  md.push("");

  const full = byConfig["full"] ?? [];
  const noOracle = byConfig["no-oracle"] ?? [];
  const paired = full.filter((r) => noOracle.some((x) => x.bug === r.bug));
  if (paired.length > 0) {
    const a = paired.map((r) => r.summary.detected);
    const b = paired.map((r) => noOracle.find((x) => x.bug === r.bug)!.summary.detected);
    const m = mcnemar(a, b);
    md.push(`**McNemar (bugs detected, full vs. no-oracle, ${paired.length} paired bugs):** only full ${m.onlyA}, only no-oracle ${m.onlyB}, p = ${num(m.p, 3)}.`, "");
  }

  md.push("## Per bug", "", "| Bug | Config | Target | Revealed | Detected | False alarms | Hidden | Coverage | Calls | Stop |", "|---|---|---|---|---|---|---|---|---|---|");
  const bugsCsv = ["project,bug,config,target,category,revealed,detected,false_alarms,hidden,line,branch,intent,calls,cached_calls,input_tokens,output_tokens,rounds,stop,label_problem"];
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

  const verdictsCsv = ["bug,test_id,verdict,truth_code_bug,confidence,agreement", ...rows.map((r) => [r.bug, r.testId, r.verdict, r.truthCodeBug, r.confidence, r.agreement].join(","))];

  const texRow = (s: ConfigSummary) => `${s.config} & ${s.bugs} & ${s.revealed} & \\textbf{${s.detected}} & ${s.falseAlarms} & ${s.hidden}/${s.revealingTests} & ${num(s.meanLine, 1)} & ${num(s.meanBranch, 1)} & ${num(s.meanCalls, 1)} \\\\`;
  const tex = [
    "% Generated by npm run eval:report. Do not edit by hand.",
    "\\begin{table}[t]\\centering",
    `\\caption{Oracle accuracy on BugsJS ${project} (${r1.n} judged tests, 95\\% bootstrap CIs).}`,
    "\\begin{tabular}{lr}\\toprule",
    "Metric & Value \\\\ \\midrule",
    `MCC & ${num(r1.mcc)}${ci(r1.ci.mcc, (x) => num(x))} \\\\`,
    `Precision & ${pct(r1.precision).replace("%", "\\%")} \\\\`,
    `Recall & ${pct(r1.recall).replace("%", "\\%")} \\\\`,
    `Abstention & ${pct(r1.abstention).replace("%", "\\%")} \\\\`,
    `Brier & ${num(r1.brier, 3)} \\\\ \\bottomrule`,
    "\\end{tabular}\\end{table}",
    "",
    "\\begin{table}[t]\\centering",
    `\\caption{Bug detection on BugsJS ${project}.}`,
    "\\begin{tabular}{lrrrrrrrr}\\toprule",
    "Config & Bugs & Revealed & Detected & False al. & Hidden & Line \\% & Branch \\% & Calls \\\\ \\midrule",
    ...summaries.map(texRow),
    "\\bottomrule\\end{tabular}\\end{table}",
    "",
  ].join("\n");

  return { md: md.join("\n"), bugsCsv: `${bugsCsv.join("\n")}\n`, verdictsCsv: `${verdictsCsv.join("\n")}\n`, tex };
}

function main() {
  const { values } = parseArgs({ options: { project: { type: "string", default: "express" } } });
  const project = values.project!.toLowerCase();
  const byConfig: Record<string, BugResult[]> = {};
  for (const c of CONFIGS) {
    const rs = loadResults(RESULTS, project, c);
    if (rs.length > 0) byConfig[c] = rs;
  }
  if (Object.keys(byConfig).length === 0) throw new Error(`No results yet in ${path.join(RESULTS, project)}`);
  const out = buildReport(project, byConfig);
  const dir = path.join(RESULTS, "report");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${project}.md`), out.md);
  writeFileSync(path.join(dir, `${project}-bugs.csv`), out.bugsCsv);
  writeFileSync(path.join(dir, `${project}-verdicts.csv`), out.verdictsCsv);
  writeFileSync(path.join(dir, `${project}-tables.tex`), out.tex);
  console.log(out.md);
  console.log(`\nWritten to ${dir}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) main();
