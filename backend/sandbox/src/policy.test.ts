import { describe, expect, it } from "vitest";
import { parseCoverageSummary } from "./coverage.ts";
import { adminArgs, assertSafeRelativePath, installArgs, installCommand, lockedArgs, shJoin } from "./policy.ts";
import { parseMochaJson, stripReporterArgs } from "./run-tests.ts";

const spec = { volume: "tt-ws-x", image: "node:8", name: "tt-run-x" };

/** The value right after a flag, e.g. valueOf(args, "--network") → "none". */
function valueOf(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

describe("locked containers (where user code runs)", () => {
  const args = lockedArgs(spec, ["node", "-v"]);

  it("have no network", () => expect(valueOf(args, "--network")).toBe("none"));
  it("have a read-only system", () => expect(args).toContain("--read-only"));
  it("run as the non-root node user", () => expect(valueOf(args, "--user")).toBe("node"));
  it("drop all Linux capabilities and block privilege escalation", () => {
    expect(valueOf(args, "--cap-drop")).toBe("ALL");
    expect(valueOf(args, "--security-opt")).toBe("no-new-privileges");
  });
  it("have memory, swap, CPU and process limits", () => {
    expect(valueOf(args, "--memory")).toBe("1g");
    expect(valueOf(args, "--memory-swap")).toBe("1g");
    expect(valueOf(args, "--cpus")).toBe("1");
    expect(valueOf(args, "--pids-limit")).toBe("256");
  });
  it("are named, so a timeout can kill them", () => expect(valueOf(args, "--name")).toBe("tt-run-x"));
  it("put the command after the image", () => expect(args.slice(-3)).toEqual(["node:8", "node", "-v"]));
});

describe("no container ever receives environment variables", () => {
  for (const [kind, args] of [
    ["locked", lockedArgs(spec, ["true"])],
    ["install", installArgs(spec, ["true"])],
    ["admin", adminArgs(spec, ["true"])],
  ] as const) {
    it(`${kind}`, () => {
      expect(args.some((a) => a === "-e" || a === "--env" || a.startsWith("--env-file") || a.startsWith("--env="))).toBe(false);
    });
  }
});

describe("install containers", () => {
  const args = installArgs(spec, ["npm", "ci"]);
  it("still run as non-root with limits and no capabilities", () => {
    expect(valueOf(args, "--user")).toBe("node");
    expect(valueOf(args, "--cap-drop")).toBe("ALL");
    expect(args).toContain("--pids-limit");
  });
});

describe("install command", () => {
  it("user code never runs install scripts", () => {
    expect(installCommand("user", true)).toContain("--ignore-scripts");
    expect(installCommand("user", false)).toContain("--ignore-scripts");
  });
  it("uses npm ci when there is a lockfile", () => {
    expect(installCommand("user", true).slice(0, 2)).toEqual(["npm", "ci"]);
    expect(installCommand("user", false).slice(0, 2)).toEqual(["npm", "install"]);
  });
  it("benchmark subjects may run install scripts", () => {
    expect(installCommand("benchmark", false)).not.toContain("--ignore-scripts");
  });
});

describe("shell quoting", () => {
  it("keeps dangerous text as one literal word", () => {
    expect(shJoin(["echo", "x; rm -rf /", "it's"])).toBe(`'echo' 'x; rm -rf /' 'it'\\''s'`);
  });
});

describe("file paths from outside", () => {
  it("accepts normal relative paths", () => {
    expect(assertSafeRelativePath("test/gen/a.test.js")).toBe("test/gen/a.test.js");
    expect(assertSafeRelativePath("test\\gen\\b.js")).toBe("test/gen/b.js");
    expect(assertSafeRelativePath("./a.js")).toBe("a.js");
  });
  it("rejects paths that escape the workspace", () => {
    expect(() => assertSafeRelativePath("../evil.js")).toThrow();
    expect(() => assertSafeRelativePath("test/../../evil.js")).toThrow();
    expect(() => assertSafeRelativePath("/etc/passwd")).toThrow();
    expect(() => assertSafeRelativePath("C:\\Windows\\x")).toThrow();
    expect(() => assertSafeRelativePath("")).toThrow();
  });
});

describe("mocha output", () => {
  it("drops any reporter flags (we always use JSON)", () => {
    expect(stripReporterArgs(["--require", "x", "--reporter", "json-cov", "-R", "spec", "--reporter=dot", "test/"])).toEqual([
      "--require",
      "x",
      "test/",
    ]);
  });
  it("parses results and keeps failure messages", () => {
    const json = JSON.stringify({
      stats: { tests: 2, passes: 1, failures: 1, pending: 0 },
      passes: [{ title: "a", fullTitle: "s a", duration: 3, err: {} }],
      failures: [{ title: "b", fullTitle: "s b", duration: 1, err: { message: "expected 1 to be 2" } }],
      pending: [],
    });
    const r = parseMochaJson(`some noise\n${json}`);
    expect(r?.stats.failures).toBe(1);
    expect(r?.cases.find((c) => c.title === "b")).toMatchObject({ outcome: "failed", message: "expected 1 to be 2" });
  });
  it("returns null for a cut-off report instead of guessing", () => {
    expect(parseMochaJson('{"stats": {"tests": 3, "pas')).toBeNull();
    expect(parseMochaJson("")).toBeNull();
  });
});

describe("coverage summary", () => {
  it("parses totals and per-file numbers with relative paths", () => {
    const c = (covered: number, total: number) => ({ covered, total, skipped: 0, pct: 0 });
    const r = parseCoverageSummary(
      JSON.stringify({
        total: { lines: c(9, 10), branches: c(1, 2), functions: c(0, 0), statements: c(9, 10) },
        "/work/lib/math.js": { lines: c(9, 10), branches: c(1, 2), functions: c(0, 0), statements: c(9, 10) },
      }),
    );
    expect(r.total.lines.pct).toBe(90);
    expect(r.total.branches.pct).toBe(50);
    expect(r.total.functions.pct).toBe(100); // nothing to cover counts as fully covered
    expect(Object.keys(r.files)).toEqual(["lib/math.js"]);
  });
});
