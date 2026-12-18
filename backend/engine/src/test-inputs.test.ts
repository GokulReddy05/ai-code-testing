import { describe, expect, it } from "vitest";
import { lostInputs, testInputs } from "./test-inputs.ts";

describe("what a test tests: the values it passes to the code", () => {
  it("catches the repair that hid the planted bug in examples/pricing.js (run-20261218-135527-34ca)", () => {
    const before = "assert.throws(() => { mod.applyDiscount(100, -1); }, RangeError);";
    const after = "assert.throws(() => { mod.applyDiscount(100, 101); }, RangeError);";
    expect(lostInputs(before, after)).toEqual(["applyDiscount argument 2 = -1"]);
  });

  it("lets a repair change the expected value, the kind of assertion, and the spelling", () => {
    expect(lostInputs("assert.strictEqual(mod.f('a', 2), 5);", 'const r = mod.f("a", 2);\nassert.deepStrictEqual(r, { x: 6 });')).toEqual([]);
    expect(lostInputs("assert.throws(() => mod.f(-1), /low/);", "assert.strictEqual(mod.f(-1), null);")).toEqual([]);
    expect(lostInputs("assert.strictEqual(5, mod.f(1));", "assert.strictEqual(6, mod.f(1));")).toEqual([]);
    expect(lostInputs("assert.ok(mod.f(1).includes('x'));", "assert.ok(mod.f(1).includes('y'));")).toEqual([]);
  });

  it("follows a value through a variable, an object and an array", () => {
    expect(lostInputs("const pct = -1; mod.f(100, pct);", "const pct = 101; mod.f(100, pct);")).toEqual(["f argument 2 = -1"]);
    expect(lostInputs("mod.f({ qty: [0] });", "mod.f({ qty: [1] });")).toEqual(["f argument 1.qty = 0"]);
    expect(lostInputs("mod.f([]);", "mod.f([1]);")).toEqual(["f argument 1 = []"]);
  });

  it("API tests: the request and the route are inputs, .expect(…) is not", () => {
    const t = (url: string, want: string) => `var app = pkg(); app.get('/user', function (req, res) { res.send('ok'); }); await require('supertest')(app).get('${url}').expect(200, '${want}');`;
    expect(lostInputs(t("/user", "a"), t("/user", "b"))).toEqual([]);
    expect(lostInputs(t("/nobody", "a"), t("/user", "a"))).toEqual(['get argument 1 = "/nobody"']);
  });

  it("extra setup is allowed, and a variable defined by itself does not loop", () => {
    expect(lostInputs("mod.f(1);", "mod.reset(true); mod.f(1);")).toEqual([]);
    expect([...testInputs("var a = [a, 1]; mod.f(a);")]).toEqual(["f argument 1 = 1"]);
  });
});
