"use client";
/**
 * New test run: choose the code (paste a file or a GitHub repository), set when to stop, start.
 * Starting opens the run's results page, which fills in live.
 */
import type { RunInput, TestKind } from "@testingtool/core";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { PageHeader } from "@/components/PageHeader";
import { PrivacyNote } from "@/components/PrivacyNote";
import { SAMPLE_CODE, SAMPLE_FILE_NAME } from "@/fixtures/sample-run";
import { runSource } from "@/lib/run-source";

// The editor only runs in the browser.
const CodeEditor = dynamic(() => import("@/components/CodeEditor").then((m) => m.CodeEditor), {
  ssr: false,
  loading: () => <div className="h-full bg-surface" aria-hidden />,
});

type Source = "paste" | "git";

const GIT_URL = /^https:\/\/[\w.-]+(:\d+)?\/[\w.~/-]+?(\.git)?\/?$/;
const input = "rounded-input border border-rule bg-surface px-2 py-1.5 font-mono text-[13px]";

export default function NewRun() {
  const router = useRouter();
  const [source, setSource] = useState<Source>("paste");
  const [code, setCode] = useState(SAMPLE_CODE);
  const [fileName, setFileName] = useState(SAMPLE_FILE_NAME);
  const [gitUrl, setGitUrl] = useState("");
  const [gitRef, setGitRef] = useState("");
  const [gitPath, setGitPath] = useState("");
  const [kinds, setKinds] = useState<Record<TestKind, boolean>>({ unit: true, api: true });
  const [target, setTarget] = useState(90);
  const [rounds, setRounds] = useState(6);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
          ? "Enter a repository URL that starts with https://."
          : gitPath.trim() === ""
            ? "Enter the path of the file to test."
            : null;

  async function start() {
    if (problem || starting) return;
    setStarting(true);
    setError(null);
    const runInput: RunInput =
      source === "paste"
        ? { kind: "paste", fileName: fileName.trim() }
        : { kind: "git", url: gitUrl.trim(), filePath: gitPath.trim(), ...(gitRef.trim() ? { ref: gitRef.trim() } : {}) };
    try {
      const id = await runSource.start({ input: runInput, ...(source === "paste" ? { code } : {}), settings: { coverageTarget: target, maxRounds: rounds, testKinds } });
      router.push(`/runs/${encodeURIComponent(id)}`);
    } catch (e) {
      setError(`The run could not start. ${e instanceof Error ? e.message : String(e)} Check that the TestingTool API is running.`);
      setStarting(false);
    }
  }

  return (
    <>
      <PageHeader
        title="New test run"
        lead="Paste a file or give a GitHub link. TestingTool writes and runs tests in rounds until most of the code is tested."
        action={
          <div className="flex flex-col items-end gap-1">
            <button
              type="button"
              onClick={start}
              disabled={problem !== null || starting}
              aria-describedby="start-problem"
              className="rounded-input bg-cobalt px-5 py-2 font-medium text-white hover:bg-[#2148a9] disabled:cursor-not-allowed disabled:bg-rule disabled:text-ink-muted"
            >
              {starting ? "Starting…" : "Start test run"}
            </button>
            <p id="start-problem" className="min-h-4 text-caption text-ink-muted" aria-live="polite">
              {problem ?? ""}
            </p>
          </div>
        }
      />

      <div className="grid gap-6 px-4 py-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section aria-label="Code to test" className="flex min-w-0 flex-col gap-3" data-testid="editor-pane">
          <h2 className="text-section font-semibold">1. The code to test</h2>
          <SourceTabs source={source} setSource={setSource} />
          {source === "paste" ? (
            <>
              <div className="h-[min(60dvh,640px)] min-h-[300px] overflow-hidden rounded-panel border border-rule bg-surface" data-testid="editor">
                <CodeEditor value={code} onChange={setCode} label="Code to test" readOnly={false} annotations={{}} />
              </div>
              <label className="flex max-w-sm flex-col gap-1">
                <span className="text-ink-muted">File name</span>
                <input value={fileName} onChange={(e) => setFileName(e.target.value)} className={input} spellCheck={false} />
              </label>
            </>
          ) : (
            <div role="tabpanel" className="flex max-w-xl flex-col gap-4 rounded-panel border border-rule bg-surface p-4">
              <label className="flex flex-col gap-1">
                <span className="text-ink-muted">Repository URL</span>
                <input
                  value={gitUrl}
                  onChange={(e) => setGitUrl(e.target.value)}
                  placeholder="https://github.com/owner/repo"
                  aria-invalid={gitUrl !== "" && !urlOk}
                  className={`${input} aria-[invalid=true]:border-carmine`}
                  spellCheck={false}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-ink-muted">Branch or tag (optional)</span>
                <input value={gitRef} onChange={(e) => setGitRef(e.target.value)} placeholder="main" className={input} spellCheck={false} />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-ink-muted">File to test</span>
                <input value={gitPath} onChange={(e) => setGitPath(e.target.value)} placeholder="lib/router/index.js" className={input} spellCheck={false} />
              </label>
              <p className="text-caption text-ink-muted">The repository is downloaded and installed inside the sandbox; its install scripts never run.</p>
            </div>
          )}
          {error && (
            <p role="alert" className="text-carmine">
              {error}
            </p>
          )}
        </section>

        <aside aria-label="Run settings" className="flex flex-col gap-5" data-testid="side-panel">
          <h2 className="text-section font-semibold">2. Settings</h2>
          <div className="flex flex-col gap-5 rounded-panel border border-rule bg-surface p-4">
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 font-medium">Test types</legend>
              {(["unit", "api"] as const).map((k) => (
                <label key={k} className="flex items-start gap-2">
                  <input type="checkbox" checked={kinds[k]} onChange={(e) => setKinds({ ...kinds, [k]: e.target.checked })} className="mt-0.5 size-4 accent-cobalt" />
                  <span>
                    {k === "unit" ? "Unit tests" : "API tests"}
                    <span className="block text-caption text-ink-muted">{k === "unit" ? "Call each function directly." : "Send HTTP requests to the app's routes."}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-1 font-medium">Stop when</legend>
              <label className="flex items-center gap-2">
                <span>tests cover</span>
                <input
                  type="number"
                  min={50}
                  max={100}
                  value={target}
                  onChange={(e) => setTarget(Math.min(100, Math.max(50, Number(e.target.value) || 90)))}
                  className="w-16 rounded-input border border-rule bg-surface px-2 py-1"
                  aria-label="Coverage target in percent"
                />
                <span>% of the code</span>
              </label>
              <label className="flex items-center gap-2">
                <span>or after</span>
                <input
                  type="number"
                  min={1}
                  max={6}
                  value={rounds}
                  onChange={(e) => setRounds(Math.min(6, Math.max(1, Number(e.target.value) || 6)))}
                  className="w-16 rounded-input border border-rule bg-surface px-2 py-1"
                  aria-label="Maximum rounds"
                />
                <span>rounds</span>
              </label>
              <p className="text-caption text-ink-muted">It also stops when new tests stop adding coverage for 2 rounds.</p>
            </fieldset>
          </div>
          <PrivacyNote />
          {runSource.kind === "mock" && <p className="text-caption text-ink-muted">Demo mode: every run replays a recorded example on pricing.js.</p>}
        </aside>
      </div>
    </>
  );
}

function SourceTabs({ source, setSource }: { source: Source; setSource: (s: Source) => void }) {
  const id = useId();
  const pasteRef = useRef<HTMLButtonElement>(null);
  const gitRef = useRef<HTMLButtonElement>(null);
  function onKey(e: KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const next: Source = source === "paste" ? "git" : "paste";
    setSource(next);
    (next === "paste" ? pasteRef : gitRef).current?.focus();
  }
  return (
    <div role="tablist" aria-label="Where the code comes from" className="flex gap-6 border-b border-rule" onKeyDown={onKey}>
      {(["paste", "git"] as const).map((s) => (
        <button
          key={s}
          ref={s === "paste" ? pasteRef : gitRef}
          role="tab"
          id={`${id}-${s}`}
          aria-selected={source === s}
          tabIndex={source === s ? 0 : -1}
          className={`-mb-px border-b-2 px-1 pb-2 ${source === s ? "border-cobalt font-medium text-ink" : "border-transparent text-ink-muted hover:text-ink"}`}
          onClick={() => setSource(s)}
        >
          {s === "paste" ? "Paste code" : "GitHub repository"}
        </button>
      ))}
    </div>
  );
}
