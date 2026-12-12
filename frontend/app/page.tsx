"use client";

import type { RunInput, TestKind } from "@testingtool/core";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { PrivacyNote } from "@/components/PrivacyNote";
import { SAMPLE_CODE, SAMPLE_FILE_NAME } from "@/fixtures/sample-run";
import { runSource } from "@/lib/run-source";

// The editor only runs in the browser.
const CodeEditor = dynamic(() => import("@/components/CodeEditor").then((m) => m.CodeEditor), {
  ssr: false,
  loading: () => <div className="h-full bg-white" aria-hidden />,
});

type Tab = "paste" | "git";

const GIT_URL = /^(https:\/\/|git@)[\w.@:/~-]+?(\.git)?\/?$/;

export default function NewRunPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("paste");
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

  const ids = { tabs: useId(), paste: useId(), git: useId() };
  const pasteTab = useRef<HTMLButtonElement>(null);
  const gitTab = useRef<HTMLButtonElement>(null);

  const testKinds = (Object.keys(kinds) as TestKind[]).filter((k) => kinds[k]);
  const urlOk = GIT_URL.test(gitUrl.trim());
  const problem =
    testKinds.length === 0
      ? "Choose at least one test type."
      : tab === "paste"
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
      tab === "paste"
        ? { kind: "paste", fileName: fileName.trim() }
        : { kind: "git", url: gitUrl.trim(), filePath: gitPath.trim(), ...(gitRef.trim() ? { ref: gitRef.trim() } : {}) };
    try {
      const runId = await runSource.start({
        input,
        ...(tab === "paste" ? { code } : {}),
        settings: { coverageTarget: target, maxRounds: rounds, testKinds },
      });
      router.push(`/runs/${encodeURIComponent(runId)}`);
    } catch (e) {
      setStarting(false);
      setError(`The run could not start. ${e instanceof Error ? e.message : String(e)} Check that the TestingTool API is running.`);
    }
  }

  function onTabKey(e: KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const nextTab: Tab = tab === "paste" ? "git" : "paste";
    setTab(nextTab);
    (nextTab === "paste" ? pasteTab : gitTab).current?.focus();
  }

  const tabClass = (active: boolean) =>
    `-mb-px border-b-2 px-1 pb-2 ${active ? "border-cobalt font-medium text-ink" : "border-transparent text-ink-muted hover:text-ink"}`;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="sr-only">New run</h1>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <section aria-label="Code to test" className="flex min-w-0 flex-col gap-3">
          <div role="tablist" aria-label="Where the code comes from" className="flex gap-6 border-b border-rule" onKeyDown={onTabKey}>
            <button
              ref={pasteTab}
              role="tab"
              id={`${ids.tabs}-paste`}
              aria-selected={tab === "paste"}
              aria-controls={ids.paste}
              tabIndex={tab === "paste" ? 0 : -1}
              className={tabClass(tab === "paste")}
              onClick={() => setTab("paste")}
            >
              Paste code
            </button>
            <button
              ref={gitTab}
              role="tab"
              id={`${ids.tabs}-git`}
              aria-selected={tab === "git"}
              aria-controls={ids.git}
              tabIndex={tab === "git" ? 0 : -1}
              className={tabClass(tab === "git")}
              onClick={() => setTab("git")}
            >
              Git repository
            </button>
          </div>

          {tab === "paste" ? (
            <div id={ids.paste} role="tabpanel" aria-labelledby={`${ids.tabs}-paste`} className="flex flex-col gap-3">
              <div className="h-[min(68dvh,720px)] min-h-[360px] overflow-hidden border border-rule" data-testid="editor">
                <CodeEditor value={code} onChange={setCode} label="Code to test" />
              </div>
              <label className="flex max-w-sm flex-col gap-1">
                <span className="text-ink-muted">File name</span>
                <input
                  value={fileName}
                  onChange={(e) => setFileName(e.target.value)}
                  className="rounded-input border border-rule bg-white px-2 py-1.5 font-mono text-[14px]"
                  spellCheck={false}
                />
              </label>
            </div>
          ) : (
            <div id={ids.git} role="tabpanel" aria-labelledby={`${ids.tabs}-git`} className="flex max-w-xl flex-col gap-4 py-2">
              <label className="flex flex-col gap-1">
                <span className="text-ink-muted">Repository URL</span>
                <input
                  value={gitUrl}
                  onChange={(e) => setGitUrl(e.target.value)}
                  placeholder="https://github.com/owner/repo"
                  aria-invalid={gitUrl !== "" && !urlOk}
                  className="rounded-input border border-rule bg-white px-2 py-1.5 font-mono text-[14px] aria-[invalid=true]:border-carmine"
                  spellCheck={false}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-ink-muted">Branch or tag (optional)</span>
                <input
                  value={gitRef}
                  onChange={(e) => setGitRef(e.target.value)}
                  placeholder="main"
                  className="rounded-input border border-rule bg-white px-2 py-1.5 font-mono text-[14px]"
                  spellCheck={false}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-ink-muted">File to test</span>
                <input
                  value={gitPath}
                  onChange={(e) => setGitPath(e.target.value)}
                  placeholder="lib/router/index.js"
                  className="rounded-input border border-rule bg-white px-2 py-1.5 font-mono text-[14px]"
                  spellCheck={false}
                />
              </label>
            </div>
          )}
        </section>

        <aside aria-label="Run settings" className="flex flex-col gap-5 lg:border-l lg:border-rule lg:pl-6">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-section font-medium">Test types</legend>
            {(["unit", "api"] as const).map((k) => (
              <label key={k} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={kinds[k]}
                  onChange={(e) => setKinds({ ...kinds, [k]: e.target.checked })}
                  className="size-4 accent-cobalt"
                />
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
                value={target}
                onChange={(e) => setTarget(Math.min(100, Math.max(50, Number(e.target.value) || 90)))}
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
                value={rounds}
                onChange={(e) => setRounds(Math.min(10, Math.max(1, Number(e.target.value) || 6)))}
                className="w-16 rounded-input border border-rule bg-white px-2 py-1"
                aria-label="Maximum rounds"
              />
              <span>rounds</span>
            </label>
            <p className="text-caption text-ink-muted">
              The run also stops if coverage stops improving for 2 rounds.
            </p>
          </fieldset>

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={start}
              disabled={problem !== null || starting}
              aria-describedby="start-problem"
              className="rounded-input bg-cobalt px-4 py-2.5 font-medium text-white hover:bg-[#2148a9] disabled:cursor-not-allowed disabled:bg-rule disabled:text-ink-muted"
            >
              {starting ? "Starting run…" : "Start run"}
            </button>
            <p id="start-problem" className="min-h-5 text-caption text-ink-muted" aria-live="polite">
              {problem ?? ""}
            </p>
            {error && (
              <p role="alert" className="text-carmine">
                {error}
              </p>
            )}
            {runSource.kind === "mock" && (
              <p className="text-caption text-ink-muted">Demo mode: every run replays a recorded example on pricing.js.</p>
            )}
          </div>
        </aside>
      </div>

      <PrivacyNote />
    </div>
  );
}
