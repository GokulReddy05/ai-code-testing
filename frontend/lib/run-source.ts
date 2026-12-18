/**
 * Where run events come from. Two sources share one interface, picked by NEXT_PUBLIC_DATA:
 * - "mock" (default): replays the recorded sample run with its real timing (sped up by NEXT_PUBLIC_MOCK_SPEED).
 * - "api": starts a run on the TestingTool API and listens to its server-sent events.
 */
import { isRunEvent, type RunEvent, type RunInput, type RunSettings } from "@testingtool/core";
import { SAMPLE_CODE, SAMPLE_FILE_NAME, SAMPLE_RUN } from "@/fixtures/sample-run";

export interface StartRunRequest {
  input: RunInput;
  /** The pasted code (only for input.kind === "paste"). */
  code?: string;
  settings: RunSettings;
}

/** One row of the sidebar's "Recent runs" (GET /api/runs). */
export interface RunSummary {
  runId: string;
  fileName: string;
  startedAt: string;
  state: "running" | "finished" | "failed";
  bugs: number;
  coverage: { line: number; branch: number } | null;
  /** Tests that actually ran; 0 means nothing was tested. */
  tested: number;
}

export interface RunSource {
  readonly kind: "mock" | "api";
  start(req: StartRunRequest): Promise<string>;
  /** Recent runs, newest first. */
  list(): Promise<RunSummary[]>;
  /** The code a run tested, or null if it is not saved. */
  source(runId: string): Promise<{ fileName: string; code: string } | null>;
  /** Calls onEvent for every event of the run, from the first one. Returns a function that stops listening. */
  subscribe(runId: string, onEvent: (e: RunEvent) => void): () => void;
}

const MOCK_SPEED = Math.max(0.1, Number(process.env["NEXT_PUBLIC_MOCK_SPEED"] ?? "1") || 1);

export const mockSource: RunSource = {
  kind: "mock",
  async start() {
    return "sample";
  },
  async source() {
    return { fileName: SAMPLE_FILE_NAME, code: SAMPLE_CODE };
  },
  async list() {
    const stopped = SAMPLE_RUN.find((e) => e.type === "run.stopped");
    const bugs = new Set(SAMPLE_RUN.flatMap((e) => (e.type === "repair" && e.outcome === "possible-bug" ? [e.testId] : []))).size;
    return [
      {
        runId: "sample",
        fileName: "pricing.js",
        startedAt: SAMPLE_RUN[0]!.at,
        state: "finished",
        bugs,
        tested: new Set(SAMPLE_RUN.flatMap((e) => (e.type === "tests.executed" ? e.results.filter((r) => r.outcome !== "error").map((r) => r.testId) : []))).size,
        coverage: stopped?.type === "run.stopped" ? stopped.finalCoverage : null,
      },
    ];
  },
  subscribe(runId, onEvent) {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const t0 = Date.parse(SAMPLE_RUN[0]!.at);
    for (const e of SAMPLE_RUN) {
      const delay = (Date.parse(e.at) - t0) / MOCK_SPEED;
      timers.push(setTimeout(() => onEvent({ ...e, runId }), delay));
    }
    return () => timers.forEach(clearTimeout);
  },
};

const API_URL = process.env["NEXT_PUBLIC_API_URL"] ?? "http://127.0.0.1:4000";

export const apiSource: RunSource = {
  kind: "api",
  async start(req) {
    const res = await fetch(`${API_URL}/api/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(req),
    });
    if (!res.ok) throw new Error(`The server refused the run (${res.status}): ${await res.text()}`);
    const body = (await res.json()) as { runId: string };
    return body.runId;
  },
  async source(runId) {
    const res = await fetch(`${API_URL}/api/runs/${encodeURIComponent(runId)}/source`);
    return res.ok ? ((await res.json()) as { fileName: string; code: string }) : null;
  },
  async list() {
    const res = await fetch(`${API_URL}/api/runs`);
    if (!res.ok) throw new Error(`The server could not list runs (${res.status}).`);
    return ((await res.json()) as { runs: RunSummary[] }).runs;
  },
  subscribe(runId, onEvent) {
    const es = new EventSource(`${API_URL}/api/runs/${encodeURIComponent(runId)}/events`);
    es.onmessage = (m: MessageEvent<string>) => {
      const data: unknown = JSON.parse(m.data);
      if (isRunEvent(data)) onEvent(data);
    };
    return () => es.close();
  },
};

export const runSource: RunSource = process.env["NEXT_PUBLIC_DATA"] === "api" ? apiSource : mockSource;
