/**
 * A tiny script the sandbox writes into the workspace and loads into Mocha with --require.
 * It records which lines EACH test runs, in one pass: before every test it copies nyc's
 * in-process statement counters (global.__coverage__), after the test it diffs them.
 *
 * Plain ES5 on purpose: it runs inside the project's own Node, which may be as old as Node 8.
 * It lives under node_modules/ so nyc's default exclude keeps it out of the coverage numbers.
 * It hooks Mocha's Runner events, so it works on very old Mocha (2.x) as well as current versions.
 */
export const PER_TEST_HOOK_PATH = "node_modules/.tt/per-test.js";
export const PER_TEST_RESULT = ".tt-per-test.json";

export const PER_TEST_HOOK_SOURCE = `'use strict';
/* TestingTool: records the lines each test runs (needs nyc). Written by the sandbox. */
var fs = require('fs');
var OUT = '/work/${PER_TEST_RESULT}';
var Runner = null;
try { Runner = require(require.resolve('mocha/lib/runner', { paths: [process.cwd()] })); } catch (e) {}
if (Runner) {
  var result = {};
  var before = null;
  var snapshot = function () {
    var cov = global.__coverage__ || {};
    var out = {};
    Object.keys(cov).forEach(function (f) { out[f] = Object.assign({}, cov[f].s); });
    return out;
  };
  var emit = Runner.prototype.emit;
  Runner.prototype.emit = function (event, test) {
    if (event === 'test') {
      before = snapshot();
    } else if (event === 'test end' && before && test && typeof test.fullTitle === 'function') {
      var cov = global.__coverage__ || {};
      var entry = result[test.fullTitle()] || (result[test.fullTitle()] = {});
      Object.keys(cov).forEach(function (file) {
        var key = file.replace(/^\\/work\\//, '');
        var s = cov[file].s, map = cov[file].statementMap, prev = before[file] || {};
        var lines = entry[key] || [];
        Object.keys(s).forEach(function (id) {
          if (s[id] > (prev[id] || 0) && map[id]) {
            var line = map[id].start.line;
            if (lines.indexOf(line) < 0) lines.push(line);
          }
        });
        if (lines.length) entry[key] = lines.sort(function (a, b) { return a - b; });
      });
      before = null;
    }
    return emit.apply(this, arguments);
  };
  process.on('exit', function () {
    try { fs.writeFileSync(OUT, JSON.stringify(result)); } catch (e) {}
  });
}
`;

/** { "<test full title>": { "<file>": [lines] } } */
export type PerTestLines = Record<string, Record<string, number[]>>;

export function parsePerTestLines(json: string): PerTestLines {
  try {
    const raw = JSON.parse(json) as unknown;
    return raw && typeof raw === "object" ? (raw as PerTestLines) : {};
  } catch {
    return {};
  }
}
