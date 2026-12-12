/**
 * A workspace is a Docker volume holding one copy of the code under test.
 *
 * Code goes in with `docker cp` (no folder sharing), generated files go in
 * through stdin, and result files come out by reading them in a locked
 * container. Nothing is ever bind-mounted from the host, which also keeps
 * node_modules out of OneDrive and avoids Windows file-locking errors.
 */
import { docker, mustDocker, uniqueName } from "./docker.ts";
import { adminArgs, assertSafeRelativePath, lockedArgs, WORKDIR } from "./policy.ts";

export interface Workspace {
  readonly volume: string;
  /** The Node image this code runs under, e.g. "node:8" for old BugsJS projects. */
  readonly image: string;
}

export interface CreateWorkspaceOptions {
  image: string;
  /** Host folder to copy in. node_modules and .git are dropped after copying. */
  sourceDir?: string;
}

export async function createWorkspace(opts: CreateWorkspaceOptions): Promise<Workspace> {
  const volume = uniqueName("tt-ws");
  await mustDocker(["volume", "create", "--label", "testingtool=workspace", volume]);
  const ws: Workspace = { volume, image: opts.image };

  try {
    if (opts.sourceDir !== undefined) {
      // A stopped helper container gives `docker cp` a target inside the volume.
      const helper = uniqueName("tt-copy");
      await mustDocker(["create", "--name", helper, "-v", `${volume}:${WORKDIR}`, opts.image]);
      try {
        // Trailing "/." copies the folder's contents, not the folder itself.
        const src = opts.sourceDir.replace(/[\\/]+$/, "") + "/.";
        await mustDocker(["cp", src, `${helper}:${WORKDIR}`], { timeoutMs: 300_000 });
      } finally {
        await docker(["rm", "-f", helper]);
      }
    }
    // Files copied in are owned by root; hand them to the non-root `node` user.
    const name = uniqueName("tt-own");
    await mustDocker(
      adminArgs({ volume, image: opts.image, name }, [
        "sh",
        "-c",
        `rm -rf ${WORKDIR}/node_modules ${WORKDIR}/.git && chown -R node:node ${WORKDIR}`,
      ]),
      { timeoutMs: 120_000, containerName: name },
    );
  } catch (e) {
    await disposeWorkspace(ws);
    throw e;
  }
  return ws;
}

/** Node script (runs inside a locked container) that writes files from JSON on stdin. Works on Node 8+. */
const WRITE_FILES_SCRIPT = `
const fs = require('fs'), path = require('path');
function mkdirp(d) { if (fs.existsSync(d)) return; mkdirp(path.dirname(d)); fs.mkdirSync(d); }
let data = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', c => { data += c; });
process.stdin.on('end', () => {
  const files = JSON.parse(data);
  Object.keys(files).forEach(p => {
    const full = path.join('${WORKDIR}', p);
    mkdirp(path.dirname(full));
    fs.writeFileSync(full, files[p]);
  });
});`;

/** Write files (e.g. generated tests) into the workspace. Paths are relative to the project root. */
export async function writeFiles(ws: Workspace, files: Record<string, string>): Promise<void> {
  const safe: Record<string, string> = {};
  for (const [p, content] of Object.entries(files)) safe[assertSafeRelativePath(p)] = content;
  const name = uniqueName("tt-write");
  await mustDocker(lockedArgs({ volume: ws.volume, image: ws.image, name, stdin: true }, ["node", "-e", WRITE_FILES_SCRIPT]), {
    input: JSON.stringify(safe),
    timeoutMs: 60_000,
    containerName: name,
  });
}

/** Read a file from the workspace, or null if it does not exist. */
export async function readFile(ws: Workspace, relPath: string): Promise<string | null> {
  const p = assertSafeRelativePath(relPath);
  const name = uniqueName("tt-read");
  const r = await docker(
    lockedArgs({ volume: ws.volume, image: ws.image, name, readOnlyVolume: true }, ["sh", "-c", `cat "${WORKDIR}/$0"`, p]),
    { timeoutMs: 60_000, containerName: name },
  );
  return r.exitCode === 0 ? r.stdout : null;
}

export async function fileExists(ws: Workspace, relPath: string): Promise<boolean> {
  const p = assertSafeRelativePath(relPath);
  const name = uniqueName("tt-stat");
  const r = await docker(
    lockedArgs({ volume: ws.volume, image: ws.image, name, readOnlyVolume: true }, ["test", "-f", `${WORKDIR}/${p}`]),
    { timeoutMs: 60_000, containerName: name },
  );
  return r.exitCode === 0;
}

/** Delete the workspace volume and everything in it. */
export async function disposeWorkspace(ws: Workspace): Promise<void> {
  await docker(["volume", "rm", "-f", ws.volume]);
}
