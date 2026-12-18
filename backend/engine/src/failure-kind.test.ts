import { describe, expect, it } from "vitest";
import { failureKind } from "./failure-kind.ts";

const runner = "    at callFn (/work/node_modules/mocha/lib/runnable.js:250:21)";

describe("why a test failed (real stacks from the Express runs)", () => {
  it("an assertion on the code's result is a check", () => {
    expect(failureKind({ message: "Missing expected exception.", stack: `AssertionError [ERR_ASSERTION]: Missing expected exception.\n    at context.<anonymous> (/work/tt-tests/generated.test.js:101:79)\n${runner}` })).toBe("checked");
    expect(failureKind({ message: "expected 1 to equal 2", hasAssertion: true })).toBe("checked");
  });

  it("an HTTP check (supertest) is a check", () => {
    const message = "expected 'GET,HEAD' response body, got 'GET'";
    expect(failureKind({ message, stack: `Error: ${message}\n    at error (/work/node_modules/supertest/lib/test.js:235:13)` })).toBe("checked");
  });

  it("an error thrown by the test file itself is a broken test", () => {
    expect(failureKind({ message: "mergeParams is not defined", stack: `ReferenceError: mergeParams is not defined\n    at context.<anonymous> (/work/tt-tests/generated.test.js:113:15)\n${runner}` })).toBe("test-crash");
    expect(failureKind({ message: "mod.mergeParams is not a function", stack: `TypeError: mod.mergeParams is not a function\n    at context.<anonymous> (/work/tt-tests/generated.test.js:109:40)\n${runner}` })).toBe("test-crash");
  });

  it("a test that cannot reach the code is a broken test", () => {
    expect(failureKind({ message: "connect ECONNREFUSED 127.0.0.1:80", stack: "Error: connect ECONNREFUSED 127.0.0.1:80\n    at TCPConnectWrap.afterConnect [as oncomplete] (net.js:1191:14)" })).toBe("test-crash");
    expect(failureKind({ message: "Cannot find module './nope'" })).toBe("test-crash");
  });

  it("an error thrown inside the project's own code is a code crash", () => {
    expect(failureKind({ message: "Cannot read property 'length' of undefined", stack: `TypeError: Cannot read property 'length' of undefined\n    at Function.handle (/work/lib/router/index.js:174:30)\n    at context.<anonymous> (/work/tt-tests/generated.test.js:50:10)` })).toBe("code-crash");
  });
});
