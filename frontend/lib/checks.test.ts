import { describe, expect, it } from "vitest";
import { actualsFor, checksIn } from "./checks";

describe("what a test checks, read from its code (real tests the AI wrote)", () => {
  it("node assert, with the module's function names and inlined variables (bytes.js)", () => {
    expect(checksIn("var result = mod(1024); assert.strictEqual(result, '1KB');", "bytes")).toMatchObject([{ input: "bytes(1024)", expected: "'1KB'" }]);
    expect(checksIn("var res = mod.format(1024, { fixedDecimals: true, decimalPlaces: 2 }); assert.strictEqual(res, '1.00KB');", "format")).toMatchObject([
      { input: "format(1024, { fixedDecimals: true, decimalPlaces: 2 })", expected: "'1.00KB'" },
    ]);
    expect(checksIn("assert.strictEqual(mod.parse(undefined), null);", "parse")).toMatchObject([{ input: "parse(undefined)", expected: "null" }]);
  });

  it("a check on a variable or field shows the call the test made, and what it passed in (authMiddleware)", () => {
    const code =
      'const req = { headers: { authorization: "InvalidToken" } }; const res = { status: (code) => ({ json: (data) => { assert.strictEqual(code, 401); } }) }; let nextCalled = false; const next = () => { nextCalled = true; }; mod.authMiddleware(req, res, next); assert.strictEqual(nextCalled, false);';
    expect(checksIn(code)).toEqual([
      { input: "authMiddleware(req, res, next)", subject: "code", expected: "401", kind: "equal", setup: ['req = { headers: { authorization: "InvalidToken" } }'] },
      { input: "authMiddleware(req, res, next)", subject: "nextCalled", expected: "false", kind: "equal", setup: ['req = { headers: { authorization: "InvalidToken" } }'] },
    ]);
  });

  it("an error the code must throw", () => {
    expect(checksIn("assert.throws(() => mod.applyDiscount(100, -5), RangeError);")).toMatchObject([{ input: "applyDiscount(100, -5)", expected: "throws RangeError" }]);
    expect(checksIn("expect(() => applyDiscount(80, 120)).toThrow(RangeError);")).toMatchObject([{ input: "applyDiscount(80, 120)", expected: "throws RangeError" }]);
  });

  it("expect(...) matchers", () => {
    expect(checksIn('expect(formatPrice(-5)).toBe("-₹5.00");')).toMatchObject([{ input: "formatPrice(-5)", expected: '"-₹5.00"' }]);
    expect(checksIn("expect(cartTotal([])).toEqual(0); expect(find('x')).toBeNull();")).toMatchObject([
      { input: "cartTotal([])", expected: "0" },
      { input: "find('x')", expected: "null" },
    ]);
  });

  it("an HTTP route through supertest (Express)", () => {
    const code = "var request = require('supertest');\nvar app = pkg();\napp.use(router);\nawait request(app).get('/').expect(200, 'ok');";
    expect(checksIn(code)).toMatchObject([{ input: "GET /", expected: "200 'ok'" }]);
    expect(checksIn("await request(app).post('/users').send({ name: 'a' }).expect(201).expect('Content-Type', /json/);")).toMatchObject([
      { input: "POST /users", expected: "201, 'Content-Type' /json/" },
    ]);
  });

  it("code it cannot read shows nothing", () => {
    expect(checksIn(undefined)).toEqual([]);
    expect(checksIn("doSomething();")).toEqual([]);
  });

  it("the actual output: proven by a pass, reported by the runner on a failure", () => {
    const checks = checksIn("assert.strictEqual(mod.format(1024), '1KB'); assert.ok(mod.parse('1KB'));");
    expect(actualsFor(checks, { status: "passed" })).toEqual([
      { text: "'1KB'", state: "pass" },
      { text: "as expected", state: "pass" },
    ]);
    const failed = actualsFor(checksIn("assert.strictEqual(mod(1024), '1 KB'); assert.ok(true);"), { status: "failed", assertion: { expected: "'1 KB'", actual: "'1KB'" } });
    expect(failed).toEqual([
      { text: "'1KB'", state: "fail" },
      { text: "not reached", state: "unknown" },
    ]);
    expect(actualsFor(checksIn("expect(() => f(-5)).toThrow(RangeError);"), { status: "passed" })[0]).toEqual({ text: "threw RangeError", state: "pass" });
  });
});

describe("API tests", () => {
  it("lists the request first, what it sent, and each check on its response", () => {
    const code = "const res = await request(app)\n  .post('/users')\n  .send({ name: 'Kiran' })\n  .expect(400);\nassert.strictEqual(res.body.error, 'x');";
    expect(checksIn(code)).toEqual([
      { input: "POST /users", expected: "400", kind: "equal", setup: ["body = { name: 'Kiran' }"] },
      { input: "POST /users", subject: "res.body.error", expected: "'x'", kind: "equal", setup: ["body = { name: 'Kiran' }"] },
    ]);
  });
});
