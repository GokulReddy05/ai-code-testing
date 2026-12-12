import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";

export interface DockerResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

export interface DockerOptions {
  /** Kill the container after this long. Needs `containerName`, because killing only the CLI would leave the container running. */
  timeoutMs?: number;
  containerName?: string;
  /** Sent to the container's stdin (needs `-i` in the run args). */
  input?: string;
}

/** Cap on captured output, so a test that prints forever cannot exhaust our memory. */
const MAX_CAPTURE = 20 * 1024 * 1024;

/**
 * Run the docker CLI with an argument list. There is NO shell here:
 * every argument reaches Docker as-is, so a file name like `x; rm -rf /` stays just a name.
 */
export function docker(args: readonly string[], opts: DockerOptions = {}): Promise<DockerResult> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn("docker", args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });

    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outSize = 0;
    let errSize = 0;
    child.stdout.on("data", (c: Buffer) => {
      if (outSize < MAX_CAPTURE) out.push(c);
      outSize += c.length;
    });
    child.stderr.on("data", (c: Buffer) => {
      if (errSize < MAX_CAPTURE) err.push(c);
      errSize += c.length;
    });

    let timedOut = false;
    let forceKill: NodeJS.Timeout | undefined;
    const timer =
      opts.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true;
            // Stop the container itself; the CLI then exits on its own.
            if (opts.containerName) spawn("docker", ["kill", opts.containerName], { windowsHide: true, stdio: "ignore" });
            // Last resort if the CLI hangs anyway.
            forceKill = setTimeout(() => child.kill("SIGKILL"), 15_000);
          }, opts.timeoutMs);

    child.on("error", (e) => {
      if (timer) clearTimeout(timer);
      if (forceKill) clearTimeout(forceKill);
      reject(new Error(`Could not start docker (is Docker Desktop running?): ${e.message}`));
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (forceKill) clearTimeout(forceKill);
      resolve({
        exitCode: code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
        timedOut,
        durationMs: Date.now() - started,
      });
    });

    child.stdin.on("error", () => {}); // container may exit before reading all input
    child.stdin.end(opts.input);
  });
}

/** Same as `docker`, but throws if the command fails. For setup steps that must succeed. */
export async function mustDocker(args: readonly string[], opts: DockerOptions = {}): Promise<DockerResult> {
  const r = await docker(args, opts);
  if (r.exitCode !== 0) {
    throw new Error(`docker ${args.slice(0, 2).join(" ")} failed (exit ${r.exitCode}): ${tail(r.stderr || r.stdout)}`);
  }
  return r;
}

/** A unique container/volume name with a readable prefix. */
export function uniqueName(prefix: string): string {
  return `${prefix}-${randomBytes(6).toString("hex")}`;
}

/** Is the Docker engine reachable right now? */
export function dockerAvailable(): boolean {
  const r = spawnSync("docker", ["info", "--format", "{{.ServerVersion}}"], { windowsHide: true, timeout: 20_000 });
  return r.status === 0;
}

/** The last part of a long output, for error messages and logs. */
export function tail(text: string, chars = 2000): string {
  return text.length <= chars ? text : `…${text.slice(-chars)}`;
}
