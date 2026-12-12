import { docker, tail, uniqueName } from "./docker.ts";
import { installArgs, installCommand, shJoin, type Limits, type Trust } from "./policy.ts";
import { fileExists, type Workspace } from "./workspace.ts";

export interface InstallOptions {
  trust: Trust;
  /** Our own tools to add without touching package.json, e.g. ["nyc@15"]. Their scripts never run. */
  tools?: string[];
  timeoutMs?: number;
  limits?: Limits;
}

export interface InstallResult {
  ok: boolean;
  /** The project install command that ran, for the RunManifest. */
  command: string[];
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  logTail: string;
}

/**
 * Install dependencies. This is the only phase with network access.
 * User code: `npm ci --ignore-scripts` (lockfile) or `npm install --ignore-scripts`.
 * Benchmark subjects: the same without `--ignore-scripts`.
 */
export async function install(ws: Workspace, opts: InstallOptions): Promise<InstallResult> {
  const hasLockfile = (await fileExists(ws, "package-lock.json")) || (await fileExists(ws, "npm-shrinkwrap.json"));
  const command = installCommand(opts.trust, hasLockfile);
  const steps = [shJoin(command)];
  if (opts.tools && opts.tools.length > 0) {
    steps.push(shJoin(["npm", "install", "--no-save", "--ignore-scripts", "--no-audit", "--no-fund", ...opts.tools]));
  }

  const name = uniqueName("tt-install");
  const spec = { volume: ws.volume, image: ws.image, name, ...(opts.limits ? { limits: opts.limits } : {}) };
  const r = await docker(installArgs(spec, ["sh", "-c", steps.join(" && ")]), {
    timeoutMs: opts.timeoutMs ?? 600_000,
    containerName: name,
  });
  return {
    ok: r.exitCode === 0 && !r.timedOut,
    command,
    exitCode: r.exitCode,
    timedOut: r.timedOut,
    durationMs: r.durationMs,
    logTail: tail(`${r.stdout}\n${r.stderr}`),
  };
}
