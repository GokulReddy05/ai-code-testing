"use client";
/**
 * The workspace: one page, LeetCode style. The editor stays on the left; the right panel
 * shows the settings before a run, and the live run (Progress, Tests, Bugs) during and after.
 * The run id lives in the query string (/?run=…), set with router.replace, so starting a run
 * never navigates away from the code.
 */
import type { RunInput, TestKind } from "@testingtool/core";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useId, useRef, useState, type KeyboardEvent } from "react";
import { BugsPanel } from "@/components/BugsPanel";
import { PrivacyNote } from "@/components/PrivacyNote";
import { ProgressPanel } from "@/components/ProgressPanel";
import { TestsPanel } from "@/components/TestsPanel";
import { SAMPLE_CODE, SAMPLE_FILE_NAME } from "@/fixtures/sample-run";
import { formatPct } from "@/lib/format";
import { judgedTests, STOP_LABEL, type RunState } from "@/lib/run-state";
import { runSource } from "@/lib/run-source";
import { useRun } from "@/lib/run-store";

// The editor only runs in the browser.
const CodeEditor = dynamic(() => import("@/components/CodeEditor").then((m) => m.CodeEditor), {
  ssr: false,
  loading: () => <div className="h-full bg-white" aria-hidden />,
});

type Source = "paste" | "git";
type PanelTab = "progress" | "tests" | "bugs";

const GIT_URL = /^(https:\/\/|git@)[\w.@:/~-]+?(\.git)?\/?$/;

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Workspace />
    </Suspense>
  );
}

function Workspace() {
  const router = useRouter();
  const runId = useSearchParams().get("run");
  const run = useRun(runId);

  // what to test
  const [source, setSource] = useState<Source>("paste");
  const [code, setCode] = useState(SAMPLE_CODE);
  const [fileName, setFileName] = useState(SAMPLE_FILE_NAME);
  const [gitUrl, setGitUrl] = useState("");
  const [gitRef, setGitRef] = useState("");
  const [gitPath, setGitPath] = useState("");
  // settings
  const [kinds, setKinds] = useState<Record<TestKind, boolean>>({ unit: true, api: true });
  const [target, setTarget] = useState(90);
  const [rounds, setRounds] = useState(6);
  // run view
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<PanelTab>("progress");
  const [selectedTest, setSelectedTest] = useState<string | null>(null);

  const testKinds = (Object.keys(kinds) as TestKind[]).filter((k) => kinds[k]);
  const urlOk = GIT_URL.test(gitUrl.trim());
  const problem =
    testKinds.length === 0
      ? "Choose at least one test type."
      : source === "paste"
        ? code.trim() === ""
          ? "Paste some code to test."
          : fileName.trim() === ""
            ? "Give the file a name, such as pricing.js."
            : null
        : !urlOk
          ? "Enter a repository URL that starts with https:// or git@."
          : gitPath.trim() === ""
            ? "Enter the path of the file to test."
            : null;

  async function start() {
    if (problem || starting) return;
    setStarting(true);
    setError(null);
    const input: RunInput =
      source === "paste"
        ? { kind: "paste", fileName: fileName.trim() }
        : { kind: "git", url: gitUrl.trim(), filePath: gitPath.trim(), ...(gitRef.trim() ? { ref: gitRef.trim() } : {}) };
    try {
      const id = await runSource.start({
        input,
        ...(source === "paste" ? { code } : {}),
        settings: { coverageTarget: target, maxRounds: rounds, testKinds },
      });
      setTab("progress");
      setSelectedTest(null);
      router.replace(`/?run=${encodeURIComponent(id)}`, { scroll: false });
    } catch (e) {
      setError(`The run could not start. ${e instanceof Error ? e.message : String(e)} Check that the TestingTool API is running.`);
    } finally {
      setStarting(false);
    }
  }

  function editCode() {
    setSelectedTest(null);
    router.replace("/", { scroll: false });
  }

  function openVerdict(id: string) {
    setTab("bugs");
    requestAnimationFrame(() => document.getElementById(`verdict-${id}`)?.scrollIntoView({ block: "start" }));
  }

  const running = runId !== null;
  const annotations = running ? { lineStatus: run.lineStatus } : {};

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(420px,1fr)]">
      <h1 className="sr-only">TestingTool workspace</h1>

      <section aria-label="Code under test" className="flex min-w-0 flex-col gap-3" data-testid="editor-pane">
        {running ? (
          <EditorHeaderRunning fileName={run.started?.input.kind === "git" ? run.started.input.filePath : fileName} onEdit={editCode} />
        ) : (
          <EditorHeaderEditing
            source={source}
            setSource={setSource}
            onStart={start}
            starting={starting}
            problem={problem}
          />
        )}

        {source === "paste" || running ? (
          <>
            <div className="h-[min(70dvh,760px)] min-h-[320px] overflow-hidden border border-rule" data-testid="editor">
              <CodeEditor value={code} onChange={setCode} label="Code to test" readOnly={running} annotations={annotations} />
            </div>
            {running ? (
              <EditorLegend />
            ) : (
              <label className="flex max-w-sm flex-col gap-1">
                <span className="text-ink-muted">File name</span>
                <input
                  value={fileName}
                  onChange={(e) => setFileName(e.target.value)}
                  className="rounded-input border border-rule bg-white px-2 py-1.5 font-mono text-[14px]"
                  spellCheck={false}
                />
              </label>
            )}
          </>
        ) : (
          <GitForm {...{ gitUrl, setGitUrl, gitRef, setGitRef, gitPath, setGitPath, urlOk }} />
        )}
        {error && (
          <p role="alert" className="text-carmine">
            {error}
          </p>
        )}
      </section>

      <aside aria-label={running ? "Run" : "Run settings"} className="flex min-w-0 flex-col gap-5 lg:border-l lg:border-rule lg:pl-6" data-testid="side-panel">
        {running ? (
          <RunPanel
            run={run}
            tab={tab}
            setTab={setTab}
            selectedTest={selectedTest}
            setSelectedTest={setSelectedTest}
            openVerdict={openVerdict}
          />
        ) : (
          <Settings {...{ kinds, setKinds, target, setTarget, rounds, setRounds }} />
        )}
      </aside>
    </div>
  );
}

// ── editor side ───────────────────────────────────────────────────

function EditorHeaderEditing({
  source,
  setSource,
  onStart,
  starting,
  problem,
}: {
  source: Source;
  setSource: (s: Source) => void;
  onStart: () => void;
  starting: boolean;
  problem: string | null;
}) {
  const id = useId();
  const pasteRef = useRef<HTMLButtonElement>(null);
  const gitRef = useRef<HTMLButtonElement>(null);
  function onKey(e: KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const next: Source = source === "paste" ? "git" : "paste";
    setSource(next);
    (next === "paste" ? pasteRef : gitRef).current?.focus();
  }
  const tabClass = (active: boolean) =>
    `-mb-px border-b-2 px-1 pb-2 ${active ? "border-cobalt font-medium text-ink" : "border-transparent text-ink-muted hover:text-ink"}`;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-rule">
        <div role="tablist" aria-label="Where the code comes from" className="flex gap-6" onKeyDown={onKey}>
          {(["paste", "git"] as const).map((s) => (
            <button
              key={s}
              ref={s === "paste" ? pasteRef : gitRef}
              role="tab"
              id={`${id}-${s}`}
              aria-selected={source === s}
              tabIndex={source === s ? 0 : -1}
              className={tabClass(source === s)}
              onClick={() => setSource(s)}
            >
              {s === "paste" ? "Paste code" : "Git repository"}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onStart}
          disabled={problem !== null || starting}
          aria-describedby="start-problem"
          className="mb-2 rounded-input bg-cobalt px-5 py-2 font-medium text-white hover:bg-[#2148a9] disabled:cursor-not-allowed disabled:bg-rule disabled:text-ink-muted"
        >
          {starting ? "Starting run…" : "Start run"}
        </button>
      </div>
      <p id="start-problem" className="min-h-5 text-caption text-ink-muted" aria-live="polite">
        {problem ?? ""}
      </p>
    </div>
  );
}

function EditorHeaderRunning({ fileName, onEdit }: { fileName: string; onEdit: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule pb-2">
      <p className="flex items-baseline gap-2">
        <span className="font-mono text-[14px]">{fileName}</span>
        <span className="text-caption text-ink-muted">read-only while the run is open</span>
      </p>
      <button onClick={onEdit} className="rounded-input border border-ink px-3 py-1.5 hover:bg-white">
        Edit code
      </button>
    </div>
  );
}

function EditorLegend() {
  const mark = "inline-block h-3.5 w-[5px] rounded-[1px] align-middle";
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-caption text-ink-muted" aria-label="Editor legend" data-testid="editor-legend">
      <li className="flex items-center gap-1.5">
        <span aria-hidden className={`${mark} bg-ink-muted`} /> ran
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className={`${mark} shadow-[inset_0_0_0_1px_var(--color-ink-muted)] [background:linear-gradient(to_bottom,var(--color-ink-muted)_50%,transparent_50%)]`} /> ran, but a branch didn&apos;t
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className={`${mark} shadow-[inset_0_0_0_1px_var(--color-ink-muted)]`} /> never ran
      </li>
    </ul>
  );
}

function GitForm(p: {
  gitUrl: string;
  setGitUrl: (v: string) => void;
  gitRef: string;
  setGitRef: (v: string) => void;
  gitPath: string;
  setGitPath: (v: string) => void;
  urlOk: boolean;
}) {
  const input = "rounded-input border border-rule bg-white px-2 py-1.5 font-mono text-[14px]";
  return (
    <div role="tabpanel" className="flex max-w-xl flex-col gap-4 py-2">
      <label className="flex flex-col gap-1">
        <span className="text-ink-muted">Repository URL</span>
        <input
          value={p.gitUrl}
          onChange={(e) => p.setGitUrl(e.target.value)}
          placeholder="https://github.com/owner/repo"
          aria-invalid={p.gitUrl !== "" && !p.urlOk}
          className={`${input} aria-[invalid=true]:border-carmine`}
          spellCheck={false}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-ink-muted">Branch or tag (optional)</span>
        <input value={p.gitRef} onChange={(e) => p.setGitRef(e.target.value)} placeholder="main" className={input} spellCheck={false} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-ink-muted">File to test</span>
        <input value={p.gitPath} onChange={(e) => p.setGitPath(e.target.value)} placeholder="lib/router/index.js" className={input} spellCheck={false} />
      </label>
    </div>
  );
}

// ── panel side ────────────────────────────────────────────────────

function Settings(p: {
  kinds: Record<TestKind, boolean>;
  setKinds: (k: Record<TestKind, boolean>) => void;
  target: number;
  setTarget: (n: number) => void;
  rounds: number;
  setRounds: (n: number) => void;
}) {
  return (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-section font-medium">Test types</legend>
        {(["unit", "api"] as const).map((k) => (
          <label key={k} className="flex items-center gap-2">
            <input type="checkbox" checked={p.kinds[k]} onChange={(e) => p.setKinds({ ...p.kinds, [k]: e.target.checked })} className="size-4 accent-cobalt" />
            {k === "unit" ? "Unit tests" : "API tests"}
          </label>
        ))}
      </fieldset>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-section font-medium">Stop when</legend>
        <label className="flex items-center gap-2">
          <span>coverage reaches</span>
          <input
            type="number"
            min={50}
            max={100}
            value={p.target}
            onChange={(e) => p.setTarget(Math.min(100, Math.max(50, Number(e.target.value) || 90)))}
            className="w-16 rounded-input border border-rule bg-white px-2 py-1"
            aria-label="Coverage target in percent"
          />
          <span>%</span>
        </label>
        <label className="flex items-center gap-2">
          <span>or after</span>
          <input
            type="number"
            min={1}
            max={10}
            value={p.rounds}
            onChange={(e) => p.setRounds(Math.min(10, Math.max(1, Number(e.target.value) || 6)))}
            className="w-16 rounded-input border border-rule bg-white px-2 py-1"
            aria-label="Maximum rounds"
          />
          <span>rounds</span>
        </label>
        <p className="text-caption text-ink-muted">The run also stops if coverage stops improving for 2 rounds.</p>
      </fieldset>
      <PrivacyNote />
      {runSource.kind === "mock" && <p className="text-caption text-ink-muted">Demo mode: every run replays a recorded example on pricing.js.</p>}
    </>
  );
}

function RunPanel(p: {
  run: RunState;
  tab: PanelTab;
  setTab: (t: PanelTab) => void;
  selectedTest: string | null;
  setSelectedTest: (id: string | null) => void;
  openVerdict: (id: string) => void;
}) {
  const { run } = p;
  const id = useId();
  const refs = { progress: useRef<HTMLButtonElement>(null), tests: useRef<HTMLButtonElement>(null), bugs: useRef<HTMLButtonElement>(null) };
  const order: PanelTab[] = ["progress", "tests", "bugs"];
  const currentRound = run.rounds.at(-1)?.round ?? 0;
  const judged = judgedTests(run).length;

  function onKey(e: KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const i = order.indexOf(p.tab);
    const next = order[(i + (e.key === "ArrowRight" ? 1 : order.length - 1)) % order.length]!;
    p.setTab(next);
    refs[next].current?.focus();
  }

  const label: Record<PanelTab, string> = { progress: "Progress", tests: `Tests (${run.tests.length})`, bugs: `Bugs (${judged})` };
  const tabClass = (active: boolean) =>
    `-mb-px border-b-2 px-1 pb-2 ${active ? "border-cobalt font-medium text-ink" : "border-transparent text-ink-muted hover:text-ink"}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-page font-semibold" aria-live="polite" data-testid="run-heading">
          {run.stopped
            ? `Stopped: ${STOP_LABEL[run.stopped.reason]}`
            : run.failed
              ? "The run failed"
              : currentRound > 0
                ? `Round ${currentRound} of up to ${run.started?.settings.maxRounds ?? "…"}`
                : "Starting run…"}
        </h2>
        {run.stopped && (
          <p className="text-ink-muted">
            {run.stopped.rounds} {run.stopped.rounds === 1 ? "round" : "rounds"}, {formatPct(run.stopped.finalCoverage.line)} line and{" "}
            {formatPct(run.stopped.finalCoverage.branch)} branch coverage.
          </p>
        )}
        {run.failed && (
          <p role="alert" className="text-carmine">
            {run.failed.message}
          </p>
        )}
      </div>

      <div role="tablist" aria-label="Run views" className="flex gap-6 border-b border-rule" onKeyDown={onKey}>
        {order.map((t) => (
          <button
            key={t}
            ref={refs[t]}
            role="tab"
            id={`${id}-${t}`}
            aria-selected={p.tab === t}
            aria-controls={`${id}-${t}-panel`}
            tabIndex={p.tab === t ? 0 : -1}
            className={tabClass(p.tab === t)}
            onClick={() => p.setTab(t)}
          >
            {label[t]}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`${id}-${p.tab}-panel`} aria-labelledby={`${id}-${p.tab}`} className="min-w-0">
        {p.tab === "progress" && <ProgressPanel run={run} />}
        {p.tab === "tests" && (
          <TestsPanel
            run={run}
            selectedId={p.selectedTest}
            onSelect={p.setSelectedTest}
            onOpenVerdict={p.openVerdict}
          />
        )}
        {p.tab === "bugs" && <BugsPanel run={run} />}
      </div>
    </div>
  );
}
