/**
 * The fake() runtime in the real sandbox (it needs Node 22.15+ module hooks, so it cannot run on
 * every host). Slow (installs Mocha and nyc): TT_SLOW=1 npx vitest run src/fakes.docker.test.ts
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { assembleTestFile } from "@testingtool/generator";
import { afterAll, describe, expect, it } from "vitest";
import { fakeableImports } from "./project.ts";
import { DockerSession } from "./session.ts";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function runProject(files: Record<string, string>, targetFile: string, tests: Array<{ name: string; body: string }>) {
  const dir = mkdtempSync(path.join(tmpdir(), "tt-fakes-"));
  dirs.push(dir);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  const session = new DockerSession({ source: { kind: "dir", dir }, targetFile, image: "node:22-slim", trust: "user" });
  try {
    await session.prepare();
    return await session.run(assembleTestFile(targetFile, tests, { name: "app", tools: [], fakes: fakeableImports(files[targetFile]!) }));
  } finally {
    await session.dispose();
  }
}

describe.skipIf(!process.env["TT_SLOW"])("faking what the code imports (real Docker)", () => {
  it("ES modules: a service that cannot even load is faked, and the real error class is found by the file's own path", async () => {
    const run = await runProject(
      {
        "package.json": JSON.stringify({ name: "app", type: "module" }),
        "src/services/auth.js": "import { Client } from 'not-installed-db';\nexport const login = async () => new Client();\n",
        "src/utils/appError.js": "export class AppError extends Error { constructor(m, s) { super(m); this.statusCode = s; } }\n",
        "src/controllers/auth.js":
          "import { login } from '../services/auth.js';\nimport { AppError } from '../utils/appError.js';\nexport const loginUser = async (req) => {\n  try { return await login(req); } catch (e) {\n    if (e instanceof AppError) return e.statusCode;\n    return 500;\n  }\n};\n",
      },
      "src/controllers/auth.js",
      [
        { name: "ok", body: "fake('../services/auth.js', { login: async () => 'user' }); assert.strictEqual(await mod.loginUser({}), 'user');" },
        { name: "wrong password", body: "const { AppError } = require('../utils/appError.js'); fake('../services/auth.js', { login: async () => { throw new AppError('no', 401); } }); assert.strictEqual(await mod.loginUser({}), 401);" },
        { name: "other error", body: "fake('../services/auth.js', { login: async () => { throw new Error('down'); } }); assert.strictEqual(await mod.loginUser({}), 500);" },
      ],
    );
    expect(run.cases.map((c) => [c.title, c.outcome, c.message])).toEqual([["ok", "passed", undefined], ["wrong password", "passed", undefined], ["other error", "passed", undefined]]);
    expect(run.coverage).toEqual({ line: 100, branch: 100 });
  }, 400_000);

  it("CommonJS: a require()d module is faked for one test only", async () => {
    const run = await runProject(
      {
        "package.json": JSON.stringify({ name: "app" }),
        "src/config/db.js": "module.exports = { query: () => 'real' };\n",
        "src/controllers/users.js": "const db = require('../config/db');\nexports.all = () => db.query();\n",
      },
      "src/controllers/users.js",
      [
        { name: "faked", body: "fake('../config/db', { query: () => 'fake' }); assert.strictEqual(mod.all(), 'fake');" },
        { name: "real again", body: "assert.strictEqual(mod.all(), 'real');" },
      ],
    );
    expect(run.cases.map((c) => [c.title, c.outcome, c.message])).toEqual([["faked", "passed", undefined], ["real again", "passed", undefined]]);
  }, 400_000);
});
