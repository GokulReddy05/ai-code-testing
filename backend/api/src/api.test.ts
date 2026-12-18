import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { RunEvent } from "@testingtool/core";
import { afterEach, describe, expect, it } from "vitest";
import { checkRequest, createApp, RunManager, type Launcher } from "./index.ts";

const PASTE = { input: { kind: "paste", fileName: "sum.js" }, code: "module.exports = (a, b) => a + b;", settings: { coverageTarget: 90, maxRounds: 6, testKinds: ["unit"] } };

const ev = (runId: string, seq: number, type: string, extra: object = {}) => ({ runId, seq, at: new Date(seq * 1000).toISOString(), type, ...extra }) as RunEvent;

/** A fake engine: started, then (when released) stopped. */
function fakeLauncher() {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const launch: Launcher = async (runId, req, emit) => {
    emit(ev(runId, 1, "run.started", { input: req.input, settings: req.settings, model: "fake" }));
    await gate;
    emit(ev(runId, 2, "run.stopped", { reason: "coverage-target", rounds: 1, finalCoverage: { line: 100, branch: 100 } }));
  };
  return { launch, release: () => release() };
}

const servers: Array<{ close(): void }> = [];
const dirs: string[] = [];
afterEach(() => {
  servers.splice(0).forEach((s) => s.close());
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});

async function serve(launch: Launcher) {
  const runsDir = mkdtempSync(path.join(tmpdir(), "tt-api-"));
  dirs.push(runsDir);
  const server = createApp(new RunManager(launch, runsDir)).listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise((r) => server.once("listening", r));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, runsDir };
}

/** Read server-sent events until `count` data events arrived. */
async function readEvents(url: string, count: number): Promise<RunEvent[]> {
  const ctrl = new AbortController();
  const res = await fetch(url, { signal: ctrl.signal });
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const reader = res.body!.getReader();
  const out: RunEvent[] = [];
  let buf = "";
  while (out.length < count) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += new TextDecoder().decode(value);
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (chunk.startsWith("data: ")) out.push(JSON.parse(chunk.slice(6)) as RunEvent);
    }
  }
  ctrl.abort();
  return out;
}

describe("request checks", () => {
  it("accepts a paste and clamps settings", () => {
    const r = checkRequest({ ...PASTE, settings: { coverageTarget: 500, maxRounds: 99, testKinds: ["api", "bogus"] } });
    expect(r.settings).toEqual({ coverageTarget: 100, maxRounds: 6, testKinds: ["api"], intentCoverage: true });
  });

  it.each([
    [{ ...PASTE, input: { kind: "paste", fileName: "../evil.js" } }, /file name/],
    [{ ...PASTE, code: "  " }, /Paste some code/],
    [{ input: { kind: "git", url: "file:///etc", filePath: "a.js" } }, /https/],
    [{ input: { kind: "git", url: "https://github.com/a/b", filePath: "../../secret.js" } }, /path/],
    [{ input: { kind: "git", url: "https://github.com/a/b", filePath: "lib/a.js", ref: "--upload-pack=x" } }, /branch/],
    [{ input: { kind: "other" } }, /kind/],
  ])("refuses unsafe or empty input %#", (body, msg) => {
    expect(() => checkRequest(body)).toThrow(msg);
  });

  it("accepts a GitHub repo with a file path and branch", () => {
    expect(checkRequest({ input: { kind: "git", url: "https://github.com/user/repo.git", filePath: "./lib/index.js", ref: "main" } }).input).toEqual({
      kind: "git",
      url: "https://github.com/user/repo.git",
      filePath: "lib/index.js",
      ref: "main",
    });
  });
});

describe("HTTP API", () => {
  it("starts a run, streams its events live, and allows one run at a time", async () => {
    const fake = fakeLauncher();
    const { base } = await serve(fake.launch);
    const res = await fetch(`${base}/api/runs`, { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000" }, body: JSON.stringify(PASTE) });
    expect(res.status).toBe(201);
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");
    const { runId } = (await res.json()) as { runId: string };

    const second = await fetch(`${base}/api/runs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(PASTE) });
    expect(second.status).toBe(409);

    const events = readEvents(`${base}/api/runs/${runId}/events`, 2);
    setTimeout(fake.release, 50);
    expect((await events).map((e) => e.type)).toEqual(["run.started", "run.stopped"]);
    expect((await (await fetch(`${base}/api/health`)).json()) as object).toEqual({ ok: true, activeRun: null });
  });

  it("a late subscriber gets the whole run; unknown runs are 404; other origins get no CORS header", async () => {
    const fake = fakeLauncher();
    fake.release();
    const { base } = await serve(fake.launch);
    const res = await fetch(`${base}/api/runs`, { method: "POST", headers: { "content-type": "application/json", origin: "http://evil.example" }, body: JSON.stringify(PASTE) });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    const { runId } = (await res.json()) as { runId: string };
    await new Promise((r) => setTimeout(r, 20));
    expect((await readEvents(`${base}/api/runs/${runId}/events`, 2)).map((e) => e.seq)).toEqual([1, 2]);
    expect((await fetch(`${base}/api/runs/run-nope/events`)).status).toBe(404);
  });

  it("a launcher error becomes a run.failed event; bad input is a 400 with a message", async () => {
    const { base } = await serve(async () => {
      throw new Error("Could not clone https://github.com/a/b: not found");
    });
    const bad = await fetch(`${base}/api/runs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input: { kind: "git", url: "ftp://x" } }) });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toMatch(/https/);
    const res = await fetch(`${base}/api/runs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(PASTE) });
    const { runId } = (await res.json()) as { runId: string };
    const [failed] = await readEvents(`${base}/api/runs/${runId}/events`, 1);
    expect(failed).toMatchObject({ type: "run.failed", message: expect.stringMatching(/Could not clone/) });
  });

  it("replays a saved run from runs/<id>/events.jsonl after a restart", async () => {
    const { base, runsDir } = await serve(fakeLauncher().launch);
    mkdirSync(path.join(runsDir, "run-old"));
    writeFileSync(path.join(runsDir, "run-old", "events.jsonl"), [ev("run-old", 1, "run.started", { input: PASTE.input, settings: PASTE.settings, model: "m" })].map((e) => JSON.stringify(e)).join("\n") + "\n");
    expect((await readEvents(`${base}/api/runs/run-old/events`, 1))[0]!.runId).toBe("run-old");
  });

  it("follows a run another process is still writing (a terminal run), then keeps the finished run", async () => {
    const { base, runsDir } = await serve(fakeLauncher().launch);
    const file = path.join(runsDir, "run-cli", "events.jsonl");
    mkdirSync(path.dirname(file));
    const line = (e: RunEvent) => `${JSON.stringify(e)}\n`;
    writeFileSync(file, line(ev("run-cli", 1, "run.started", { input: PASTE.input, settings: PASTE.settings, model: "m" })));
    // The page opens while the run is in round 1 ...
    const before = (await (await fetch(`${base}/api/runs`)).json()) as { runs: Array<{ runId: string; state: string }> };
    expect(before.runs.find((r) => r.runId === "run-cli")?.state).toBe("running");
    const reading = readEvents(`${base}/api/runs/run-cli/events`, 2);
    // ... and the run finishes afterwards: the open page still receives the end.
    setTimeout(() => appendFileSync(file, line(ev("run-cli", 2, "run.stopped", { reason: "plateau", rounds: 1, finalCoverage: { line: 50, branch: 40 } }))), 200);
    expect((await reading).map((e) => e.type)).toEqual(["run.started", "run.stopped"]);
    // A page opened later gets the whole finished run.
    expect((await readEvents(`${base}/api/runs/run-cli/events`, 2)).map((e) => e.type)).toEqual(["run.started", "run.stopped"]);
  });

  it("lists recent UI runs, newest first, with their bug count; evaluation runs are left out", async () => {
    const { base, runsDir } = await serve(fakeLauncher().launch);
    const write = (id: string, events: RunEvent[]) => {
      mkdirSync(path.join(runsDir, id));
      writeFileSync(path.join(runsDir, id, "events.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
    };
    const started = (id: string) => ev(id, 1, "run.started", { input: PASTE.input, settings: PASTE.settings, model: "m" });
    write("run-20261201-000000-aaaa", [started("run-20261201-000000-aaaa"), ev("run-20261201-000000-aaaa", 2, "tests.executed", { round: 1, results: [{ testId: "t1", outcome: "failed", durationMs: 1 }, { testId: "t2", outcome: "error", durationMs: 0 }] }), ev("run-20261201-000000-aaaa", 3, "repair", { round: 1, testId: "t1", attempt: 2, outcome: "possible-bug" }), ev("run-20261201-000000-aaaa", 4, "run.stopped", { reason: "plateau", rounds: 2, finalCoverage: { line: 80, branch: 70 } })]);
    write("run-20261202-000000-bbbb", [started("run-20261202-000000-bbbb")]); // interrupted: no end event, and not written to for hours
    const old = new Date(Date.now() - 3 * 3600_000);
    utimesSync(path.join(runsDir, "run-20261202-000000-bbbb", "events.jsonl"), old, old);
    write("eval-express-full-bug1-x", [started("eval-express-full-bug1-x")]);
    const { runs } = (await (await fetch(`${base}/api/runs`)).json()) as { runs: Array<{ runId: string; state: string; bugs: number; fileName: string; tested: number }> };
    // tested: tests that actually ran (t2 never loaded), so a run where nothing ran can say so.
    expect(runs.map((r) => [r.runId, r.state, r.bugs, r.tested])).toEqual([
      ["run-20261202-000000-bbbb", "failed", 0, 0],
      ["run-20261201-000000-aaaa", "finished", 1, 1],
    ]);
    expect(runs[0]!.fileName).toBe("sum.js");
  });

  it("serves the saved code of a run, and 404 when there is none", async () => {
    const { base, runsDir } = await serve(fakeLauncher().launch);
    mkdirSync(path.join(runsDir, "run-x"));
    writeFileSync(path.join(runsDir, "run-x", "source.json"), JSON.stringify({ fileName: "sum.js", code: "module.exports = 1;" }));
    expect(await (await fetch(`${base}/api/runs/run-x/source`)).json()).toEqual({ fileName: "sum.js", code: "module.exports = 1;" });
    expect((await fetch(`${base}/api/runs/run-y/source`)).status).toBe(404);
  });
});
