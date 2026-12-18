import { describe, expect, it } from "vitest";
import { checksIn } from "./checks";

describe("what a test checks, read from its code (real tests the AI wrote)", () => {
  it("node assert, with the module's function names and inlined variables (bytes.js)", () => {
    expect(checksIn("var result = mod(1024); assert.strictEqual(result, '1KB');", "bytes")).toEqual([{ input: "bytes(1024)", expected: "'1KB'" }]);
    expect(checksIn("var res = mod.format(1024, { fixedDecimals: true, decimalPlaces: 2 }); assert.strictEqual(res, '1.00KB');", "format")).toEqual([
      { input: "format(1024, { fixedDecimals: true, decimalPlaces: 2 })", expected: "'1.00KB'" },
    ]);
    expect(checksIn("assert.strictEqual(mod.parse(undefined), null);", "parse")).toEqual([{ input: "parse(undefined)", expected: "null" }]);
  });

  it("a flag the test sets later keeps its name (authMiddleware)", () => {
    expect(checksIn("let nextCalled = false; const next = () => { nextCalled = true; }; mod.authMiddleware(req, res, next); assert.strictEqual(nextCalled, true);")).toEqual([
      { input: "nextCalled", expected: "true" },
    ]);
  });

  it("an error the code must throw", () => {
    expect(checksIn("assert.throws(() => mod.applyDiscount(100, -5), RangeError);")).toEqual([{ input: "applyDiscount(100, -5)", expected: "throws RangeError" }]);
    expect(checksIn("expect(() => applyDiscount(80, 120)).toThrow(RangeError);")).toEqual([{ input: "applyDiscount(80, 120)", expected: "throws RangeError" }]);
  });

  it("expect(...) matchers", () => {
    expect(checksIn('expect(formatPrice(-5)).toBe("-₹5.00");')).toEqual([{ input: "formatPrice(-5)", expected: '"-₹5.00"' }]);
    expect(checksIn("expect(cartTotal([])).toEqual(0); expect(find('x')).toBeNull();")).toEqual([
      { input: "cartTotal([])", expected: "0" },
      { input: "find('x')", expected: "null" },
    ]);
  });

  it("an HTTP route through supertest (Express)", () => {
    const code = "var request = require('supertest');\nvar app = pkg();\napp.use(router);\nawait request(app).get('/').expect(200, 'ok');";
    expect(checksIn(code)).toEqual([{ input: "GET /", expected: "200 'ok'" }]);
    expect(checksIn("await request(app).post('/users').send({ name: 'a' }).expect(201).expect('Content-Type', /json/);")).toEqual([
      { input: "POST /users", expected: "201, 'Content-Type' /json/" },
    ]);
  });

  it("code it cannot read shows nothing", () => {
    expect(checksIn(undefined)).toEqual([]);
    expect(checksIn("doSomething();")).toEqual([]);
  });
});
