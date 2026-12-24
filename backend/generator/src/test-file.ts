/**
 * Turns generated test bodies into one runnable Mocha file.
 * Plain CommonJS + require('assert') so it runs on old Node (BugsJS uses Node 8)
 * as well as Node 22, where require() can also load ES-module files.
 */
export const GENERATED_TEST_DIR = "tt-tests";

export interface TestToWrite {
  name: string;
  body: string;
}

/**
 * Project mode (a Git repo or a BugsJS subject, not a pasted file): tests may also use the
 * package itself (`pkg`, i.e. require of the project root) and the project's installed dev tools,
 * e.g. supertest for code that only does something during an HTTP request.
 */
export interface ProjectContext {
  /** package.json "name", e.g. "express". */
  name: string;
  /** Installed dev tools a test may require(), e.g. ["supertest"]. */
  tools: string[];
  /**
   * Modules the file under test imports that a test may replace with `fake(spec, value)`: a
   * database, an API client, a service. Omitted for the BugsJS evaluation, so its tests stay as they were.
   */
  fakes?: Fakeable[];
}

export interface Fakeable {
  /** As written in the file, e.g. "../config/db" or "./svc.js". */
  spec: string;
  /** cjs: require()d whole. esm: imported by name (`names`, "default" for a default import). */
  kind: "cjs" | "esm";
  names?: string[];
}

/** The routes API tests are written for, e.g. ["GET /users/:id"]. */
export interface ApiContext {
  routes: string[];
}

/** The rules for API tests, in plain words. Shared by the write and repair prompts. */
export function apiRules(api: ApiContext): string {
  return [
    `This file defines HTTP routes: ${api.routes.join(", ")}. Test each one with API tests: send a request and check the response.`,
    "Two more names are defined in every test: `app` (the HTTP app under test, ready to use) and `request` (supertest, which sends requests to `app` in memory; no port or network is needed). Do not call listen().",
    "Check the status with .expect(), and the body with assert. Example: `const res = await request(app).get('/items/1').expect(200); assert.strictEqual(res.body.name, 'Pen');`",
    "All tests share one running app, so data created or deleted by one test is still changed in the next. Do not rely on the order of tests: a test that needs a record creates it first.",
    'In "targets", name the route exactly as listed above.',
  ].join("\n");
}

/**
 * The names `request` and `app` for API tests. While the code loads, listen() on a real port is
 * recorded instead of opened, so a file that only ends in app.listen(3000) can still be tested.
 * supertest itself listens on port 0, which stays allowed.
 */
const API_BEFORE_LOAD = [
  "// API tests: a server the code starts is recorded, not opened on a real port.",
  "var request = require('supertest');",
  "var __ttServer;",
  "(function () {",
  "  var proto = require('net').Server.prototype, listen = proto.listen;",
  "  proto.listen = function (port) {",
  "    if (port === 0) return listen.apply(this, arguments);",
  "    __ttServer = __ttServer || this;",
  "    return this;",
  "  };",
  "})();",
];
const API_AFTER_LOAD = [
  "var app = (function () {",
  "  var isApp = function (x) { return typeof x === 'function' && typeof x.handle === 'function' && typeof x.listen === 'function'; };",
  "  var isRouter = function (x) { return typeof x === 'function' && typeof x.handle === 'function' && Array.isArray(x.stack); };",
  "  var all = [mod].concat(mod && typeof mod === 'object' || typeof mod === 'function' ? Object.keys(mod).map(function (k) { return mod[k]; }) : []);",
  "  var found = all.filter(isApp)[0] || __ttServer;",
  "  if (found) return found;",
  "  var routers = all.filter(isRouter);",
  "  if (routers.length === 0) return undefined;",
  "  var express = require('express'), host = express();",
  "  host.use(express.json());",
  "  routers.forEach(function (r) { host.use(r); });",
  "  return host;",
  "})();",
];

/** The rules a project-mode test follows, in plain words. Shared by the write and repair prompts. */
export function projectRules(p: ProjectContext): string {
  const fakes = p.fakes ?? [];
  return [
    ...(fakes.length > 0 ? [fakeRules(fakes)] : []),
    `This file is part of the package "${p.name}". A third name is defined in every test: \`pkg\`, the package itself (what users get from require("${p.name}")).`,
    p.tools.length > 0
      ? `Tests may also require() these installed development tools, and nothing else${fakes.length > 0 ? " besides the modules this file imports" : ""}: ${p.tools.join(", ")}.${p.tools.includes("supertest") ? " For code that handles HTTP requests, build a small app with `pkg` and send requests to it with supertest, e.g. `var request = require('supertest'); await request(app).get('/').expect(200);` (it runs in memory; there is no outside network)." : ""}`
      : fakes.length > 0
        ? "Tests may not require anything besides the modules this file imports."
        : "Tests may not require anything else.",
  ].join("\n");
}

/** How to replace what the code imports. The test environment has no database or network. */
function fakeRules(fakes: readonly Fakeable[]): string {
  const cjs = fakes.find((f) => f.kind === "cjs");
  const esm = fakes.find((f) => f.kind === "esm" && f.names?.length);
  return [
    "The tests run with NO database, network or outside services. Code that uses them must be tested with fakes.",
    `This file imports: ${fakes.map((f) => (f.kind === "esm" ? `${JSON.stringify(f.spec)} (${(f.names ?? []).join(", ")})` : JSON.stringify(f.spec))).join("; ")}.`,
    "A test may replace any of them with `fake(spec, value)`, called BEFORE the code runs; the fake lasts for that test only. A module used whole gets the whole object; a module imported by name gets an object with those names (`default` for a default import).",
    cjs ? `Example: \`fake(${JSON.stringify(cjs.spec)}, { query: async () => ({ rows: [{ id: 1 }] }) });\`` : "",
    esm ? `Example: \`fake(${JSON.stringify(esm.spec)}, { ${esm.names![0]}: async () => ({ id: 1 }) });\`` : "",
    "To use the real version of a module this file imports (e.g. an error class), `require()` it with the same path this file uses. Never use `import()`.",
    "Test both what the code does with a normal answer from a fake and what it does when the fake fails (an async function that throws).",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * The fake() runtime (Node 22.15+ module hooks). For the imports of the file under test only, it
 * hands back a stand-in that forwards to the real module, or to the current test's fake. The real
 * module is loaded only when a test uses it unfaked, so a missing database client cannot stop the file.
 */
function fakeRuntime(target: string, fakes: readonly Fakeable[]): string[] {
  const table = Object.fromEntries(fakes.map((f) => [f.spec, f.kind === "esm" ? { kind: "esm", names: f.names ?? [] } : { kind: "cjs" }]));
  return [
    "// Fakes: a test may replace a module the code imports (a database, an API client) with fake(spec, value).",
    "var __ttFakes = {};",
    "function fake(spec, value) { __ttFakes[spec] = value; }",
    "(function () {",
    "  var Module = require('module'), url = require('url'), path = require('path');",
    "  if (typeof Module.registerHooks !== 'function') return;",
    `  var TARGET = path.resolve(__dirname, ${JSON.stringify(target)});`,
    `  var FAKES = ${JSON.stringify(table)};`,
    "  var has = Object.prototype.hasOwnProperty;",
    "  global.__ttFake = function (spec, name, realFile) {",
    "    function current() {",
    "      if (has.call(__ttFakes, spec)) return name === null ? __ttFakes[spec] : __ttFakes[spec][name];",
    "      var real = Module.createRequire(realFile)(realFile);",
    "      if (name === null) return real;",
    "      if (name === 'default' && !(real && real[Symbol.toStringTag] === 'Module')) return real;",
    "      return real[name];",
    "    }",
    "    return new Proxy(function () {}, {",
    "      apply: function (t, self, args) { return Reflect.apply(current(), self, args); },",
    "      construct: function (t, args) { return Reflect.construct(current(), args); },",
    "      get: function (t, k) { var v = current(); if (v == null) return undefined; var x = v[k]; return typeof x === 'function' ? x.bind(v) : x; },",
    "      set: function (t, k, val) { current()[k] = val; return true; },",
    "      has: function (t, k) { var v = current(); return v != null && k in Object(v); }",
    "    });",
    "  };",
    "  Module.registerHooks({",
    "    resolve: function (specifier, context, next) {",
    "      if (!context.parentURL || !has.call(FAKES, specifier)) return next(specifier, context);",
    "      var parent; try { parent = url.fileURLToPath(context.parentURL); } catch (e) { return next(specifier, context); }",
    "      if (parent !== TARGET) return next(specifier, context);",
    "      var r = next(specifier, context);",
    "      if (r.url.indexOf('file:') !== 0) return r;",
    "      return { url: 'tt-fake:' + encodeURIComponent(specifier) + '#' + encodeURIComponent(r.url), shortCircuit: true };",
    "    },",
    "    load: function (u, context, next) {",
    "      if (u.indexOf('tt-fake:') !== 0) return next(u, context);",
    "      var hash = u.indexOf('#');",
    "      var spec = decodeURIComponent(u.slice(8, hash));",
    "      var realFile = url.fileURLToPath(decodeURIComponent(u.slice(hash + 1)));",
    "      var f = FAKES[spec], a = JSON.stringify(spec), b = JSON.stringify(realFile);",
    "      if (f.kind === 'cjs') return { format: 'commonjs', source: 'module.exports = __ttFake(' + a + ', null, ' + b + ');', shortCircuit: true };",
    "      return { format: 'module', shortCircuit: true, source: f.names.map(function (n) {",
    "        return n === 'default' ? 'export default __ttFake(' + a + ', \"default\", ' + b + ');' : 'export const ' + n + ' = __ttFake(' + a + ', ' + JSON.stringify(n) + ', ' + b + ');';",
    "      }).join('\\n') };",
    "    }",
    "  });",
    "})();",
  ];
}

/**
 * The test file lives in another folder than the file under test, but a test naturally writes the
 * paths that file uses (`require("../utils/appError.js")`). So a relative path is looked up from the
 * file under test first, and from the test folder only if nothing is there.
 */
function requireFromTarget(target: string): string[] {
  return [
    "// Relative paths in a test mean the same as in the file under test.",
    "require = (function (own) {",
    "  var path = require('path');",
    `  var dir = path.dirname(path.resolve(__dirname, ${JSON.stringify(target)}));`,
    "  return Object.assign(function (spec) {",
    "    if (!/^\\.\\.?\\//.test(spec)) return own(spec);",
    "    var file;",
    "    try { file = own.resolve(path.resolve(dir, spec)); } catch (e) { file = spec; }",
    "    return own(file);",
    "  }, own);",
    "})(require);",
  ];
}

function indent(text: string, spaces: number): string {
  const pad = " ".repeat(spaces);
  return text
    .split(/\r?\n/)
    .map((l) => (l.trim() === "" ? "" : pad + l))
    .join("\n");
}

/**
 * Old supertest versions (BugsJS projects pin 0.6–1.2) have no promise API, so the natural
 * `await request(app).get('/')` would resolve to the request object itself and every HTTP test
 * would fail on both versions. This shim adds the missing `.then` (ES5, runs on Node 8).
 * It changes nothing in the code under test, only fills in a feature of the test tool.
 */
const SUPERTEST_PROMISE_SHIM = [
  "// Old supertest versions have no promise API: add one, so `await request(app)...` works on every version.",
  "(function () {",
  "  var Test;",
  "  try { Test = require('supertest').Test; } catch (e) { return; }",
  "  if (!Test || Test.prototype.then) return;",
  "  Test.prototype.then = function (onOk, onFail) {",
  "    var self = this;",
  "    return new Promise(function (resolve, reject) {",
  "      self.end(function (err, res) { if (err) reject(err); else resolve(res); });",
  "    }).then(onOk, onFail);",
  "  };",
  "})();",
];

/** The test file's path inside the workspace, and its content. */
export function assembleTestFile(fileName: string, tests: readonly TestToWrite[], project?: ProjectContext, api?: ApiContext): { path: string; content: string } {
  const depth = GENERATED_TEST_DIR.split("/").length;
  const requirePath = `${"../".repeat(depth)}${fileName.replace(/\\/g, "/")}`;
  const body = tests
    .map((t) => [`  it(${JSON.stringify(t.name)}, async function () {`, indent(t.body, 4), "  });"].join("\n"))
    .join("\n\n");
  const content = [
    "'use strict';",
    "// Generated by TestingTool. Each test is written from what the code is meant to do.",
    "var assert = require('assert');",
    ...(project?.fakes?.length ? fakeRuntime(requirePath, project.fakes) : []),
    ...(api ? API_BEFORE_LOAD : []),
    `var mod = require(${JSON.stringify(requirePath)});`,
    ...(api ? API_AFTER_LOAD : []),
    // Only when a test uses it: a project's "main" may be missing or start a server, which must not stop every test.
    ...(project && tests.some((t) => /\bpkg\b/.test(t.body))
      ? [`var pkg; try { pkg = require(${JSON.stringify("../".repeat(depth))}); } catch (e) { pkg = undefined; } // the package "${project.name}"`]
      : []),
    ...(project?.tools.includes("supertest") ? SUPERTEST_PROMISE_SHIM : []),
    ...(project?.fakes?.length ? requireFromTarget(requirePath) : []),
    "",
    `describe(${JSON.stringify(`${fileName} (TestingTool)`)}, function () {`,
    "  this.timeout(10000);",
    ...(project?.fakes?.length ? ["  afterEach(function () { __ttFakes = {}; });"] : []),
    "",
    body,
    "});",
    "",
  ].join("\n");
  return { path: `${GENERATED_TEST_DIR}/generated.test.js`, content };
}
