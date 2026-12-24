import { describe, expect, it } from "vitest";
import { changedExpectations, whyFailed } from "./why-failed";

type Input = Parameters<typeof whyFailed>[0];
const say = (x: Partial<Input>) => whyFailed({ status: "possible-bug", code: "", ...x } as Input)!.map((p) => p.text).join("");

describe("why a test failed, in plain words (failures taken from real runs)", () => {
  it("a wrong value", () => {
    expect(say({ code: "assert.strictEqual(mod.shippingCost(500), 0); assert.strictEqual(mod.shippingCost(499), 40);", message: "Expected values to be strictly equal:\n\n40 !== 0\n", assertion: { expected: "0", actual: "40" } })).toBe(
      "the test ran shippingCost(500). It should give 0, but your code gave 40.",
    );
  });
  it("no error where the docs promise one", () => {
    expect(say({ code: "assert.throws(() => mod.paginate([1, 2], 0), RangeError);", message: "Missing expected exception (RangeError)." })).toBe(
      "the test ran paginate([1, 2], 0). It should stop with RangeError, but your code finished without any error.",
    );
  });
  it("a web response: the real answer is in the message, not in the recorded {}", () => {
    const code = "await request(app).post('/user/10').send({name: 'tobi'}).expect(200, '10-tobi');";
    expect(say({ code, message: "expected '10-tobi' response body, got 'Cannot POST /user/10\\n'", assertion: { expected: "10-tobi", actual: "{}" } })).toBe(
      "the test sent POST /user/10. The response should be 200 '10-tobi', but your code answered 'Cannot POST /user/10\\n'.",
    );
    expect(say({ code: "await request(app).get('/').expect(404);", message: 'expected 404 "Not Found", got 200 "OK"' })).toContain('but your code answered 200 "OK".');
  });
  it("a value checked after the call", () => {
    const code = "let status; const res = { status(s) { status = s; } }; await mod.login(req, res); assert.strictEqual(status, 401);";
    expect(say({ code, assertion: { expected: "401", actual: "500" } })).toBe("the test ran login(req, res). Afterwards status should be 401, but it was 500.");
  });
  it("says whether the code crashed or the test broke by itself", () => {
    const message = "Cannot read properties of undefined (reading 'length')";
    expect(say({ code: "const r = await mod.refresh('t'); assert.strictEqual(r.a, 1);", message, stack: `TypeError: x\n    at Object.refresh (src/services/authService.js:25:41)` })).toContain("Your code stopped with an error in authService.js: Cannot read");
    expect(say({ message: "connect is not defined", stack: "ReferenceError: x\n    at context.<anonymous> (/work/tt-tests/generated.test.js:83:66)" })).toBe("the test itself broke before it could check your code: connect is not defined");
  });
  it("is silent for a passing test, and honest when nothing was recorded", () => {
    expect(whyFailed({ status: "passed", code: "" } as Input)).toBeNull();
    expect(say({})).toContain("no reason was recorded");
  });
});

describe("a fix that changed the expected result", () => {
  const changed = (before: string, code: string) => changedExpectations({ status: "repaired", code, repairHistory: [{ before }] } as unknown as Parameters<typeof changedExpectations>[0]);
  it("is reported with both results, only for the check that changed (run-20261218-165935-1713)", () => {
    expect(changed("assert.strictEqual(mod.shippingCost(500), 0);", "assert.strictEqual(mod.shippingCost(500), 40);")).toEqual([{ input: "shippingCost(500)", from: "0", to: "40" }]);
    expect(changed('assert.equal(mod.f("a"), 1); assert.equal(mod.f("a"), 2);', "assert.equal(mod.f('a'), 1); assert.equal(mod.f('a'), 3);")).toEqual([{ input: 'f("a")', from: "2", to: "3" }]);
  });
  it("is not reported when only the set-up or the quotes changed", () => {
    expect(changed("assert.equal(mod.f(1), 'x');", 'mod.reset(); assert.equal(mod.f(1), "x");')).toEqual([]);
  });
});

describe("an API test (run-20261224-115449-7405)", () => {
  const code = "const res = await request(app).get('/users/99999').expect(404);\nassert.strictEqual(typeof res.body.error, 'string');";
  it("blames the request whose status was wrong, not the check on its body", () => {
    expect(say({ code, message: 'expected 404 "Not Found", got 200 "OK"' })).toBe('the test sent GET /users/99999. The response should be 404, but your code answered 200 "OK".');
  });
  it("a wrong body is about the request that returned it", () => {
    expect(say({ code, assertion: { expected: "string", actual: "undefined" } })).toBe("the test sent GET /users/99999. Afterwards typeof res.body.error should be 'string', but it was undefined.");
  });
});
