/**
 * The sandbox rulebook. Every security flag for `docker run` lives here and nowhere else.
 *
 * Three kinds of container:
 * - locked:  runs user code (tests). No network, read-only system, limits, non-root.
 * - install: installs dependencies. Network on (the only phase that needs it), still non-root and limited.
 * - admin:   our own helper that fixes file ownership after copying code in. Root, but no network, and no user code runs.
 *
 * No container ever gets `-e`/`--env`: secrets on the host (like GEMINI_API_KEY) are invisible inside.
 */

/** Who wrote the code. Decides whether npm install scripts may run. */
export type Trust =
  | "user" //      pasted code or a Git URL: install scripts NEVER run
  | "benchmark"; // BugsJS subjects at pinned commits: install scripts allowed (old deps need them)

export interface Limits {
  memory: string; // e.g. "1g"
  cpus: number;
  pids: number; //   max processes, stops fork bombs
}

export const DEFAULT_LIMITS: Limits = { memory: "1g", cpus: 1, pids: 256 };

/** Where the workspace volume is mounted inside every container. */
export const WORKDIR = "/work";

/** The modern image used only to *read* coverage data (never runs user code). */
export const REPORT_IMAGE = "node:22-slim";

interface ContainerSpec {
  volume: string;
  image: string;
  name: string; //    container name, so a timeout can `docker kill` it
  limits?: Limits;
  readOnlyVolume?: boolean;
  stdin?: boolean; // keep stdin open (used to pass files in)
}

function limitArgs(l: Limits): string[] {
  return ["--memory", l.memory, "--memory-swap", l.memory, "--cpus", String(l.cpus), "--pids-limit", String(l.pids)];
}

function common(s: ContainerSpec): string[] {
  return [
    "run",
    "--rm",
    "--name",
    s.name,
    ...(s.stdin ? ["-i"] : []),
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    ...limitArgs(s.limits ?? DEFAULT_LIMITS),
    "-v",
    `${s.volume}:${WORKDIR}${s.readOnlyVolume ? ":ro" : ""}`,
    "-w",
    WORKDIR,
  ];
}

/** For running user code (tests, coverage, writing files): fully locked. */
export function lockedArgs(s: ContainerSpec, command: string[]): string[] {
  return [
    ...common(s),
    "--network",
    "none",
    "--read-only",
    "--tmpfs",
    "/tmp:rw,size=256m",
    "--user",
    "node",
    s.image,
    ...command,
  ];
}

/** For installing dependencies: the only phase with network. Still non-root and limited. */
export function installArgs(s: ContainerSpec, command: string[]): string[] {
  return [...common(s), "--user", "node", s.image, ...command];
}

/** For our own ownership fix-up after copying code in: root, but no network and no user code. */
export function adminArgs(s: ContainerSpec, command: string[]): string[] {
  return [
    ...common(s),
    "--network",
    "none",
    "--user",
    "0",
    "--cap-add",
    "CHOWN",
    "--cap-add",
    "DAC_OVERRIDE",
    "--cap-add",
    "FOWNER",
    s.image,
    ...command,
  ];
}

/** The npm command for installing dependencies, by trust level. */
export function installCommand(trust: Trust, hasLockfile: boolean): string[] {
  const base = hasLockfile ? ["npm", "ci"] : ["npm", "install"];
  const quiet = ["--no-audit", "--no-fund"];
  return trust === "user" ? [...base, "--ignore-scripts", ...quiet] : [...base, ...quiet];
}

/** Quote one argument for `sh -c` so it is always a single literal word. */
export function shQuote(arg: string): string {
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

export function shJoin(args: readonly string[]): string {
  return args.map(shQuote).join(" ");
}

/**
 * Check a relative file path from outside (e.g. a generated test's file name)
 * before it is written into the workspace. Rejects anything that could escape /work.
 */
export function assertSafeRelativePath(p: string): string {
  const norm = p.replace(/\\/g, "/");
  if (norm.length === 0) throw new Error("Empty file path");
  if (norm.startsWith("/") || /^[a-zA-Z]:/.test(norm)) throw new Error(`Absolute path not allowed: ${p}`);
  const parts = norm.split("/");
  if (parts.some((seg) => seg === ".." )) throw new Error(`Path escapes the workspace: ${p}`);
  if (parts.some((seg) => seg.includes("\0"))) throw new Error(`Invalid character in path: ${p}`);
  return parts.filter((seg) => seg !== "" && seg !== ".").join("/");
}
