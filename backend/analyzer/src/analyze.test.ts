import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Unit } from "@testingtool/core";
import { describe, expect, it } from "vitest";
import { analyzeFile } from "./index.ts";

const PRICING = `/**
 * Apply a percentage discount to a price.
 * @param {number} price  Price in rupees, must be 0 or more.
 * @param {number} pct    Discount percent, from 0 to 100.
 * @returns {number} The discounted price, rounded to 2 decimals.
 * @throws {RangeError} If pct is outside 0–100.
 */
export function applyDiscount(price, pct) {
  if (pct > 100) throw new RangeError("pct must be 0–100");
  return Math.round(price * (1 - pct / 100) * 100) / 100;
}

/**
 * Total of a cart: the sum of price × qty for each line.
 * @param {{ price: number, qty: number }[]} items
 */
export function cartTotal(items) {
  return items.reduce((sum, item) => sum + item.price * item.qty, 0);
}

/** Format a price for display, e.g. 1234.5 → "₹1234.50". */
export function formatPrice(amount) {
  return "₹" + amount.toFixed(2);
}

function helper() {
  return 1;
}
`;

const byName = (units: Unit[], name: string) => {
  const u = units.find((x) => x.name === name);
  if (!u) throw new Error(`no unit ${name} in [${units.map((x) => x.name).join(", ")}]`);
  return u;
};

/**
 * THE GUARANTEE: no line of a unit's body may appear anywhere in its intent.
 * Takes every code line between the first "{" after the signature and the final "}".
 */
function expectIntentHasNoBody(u: Unit) {
  if (u.kind === "route") {
    // the handler is the body: everything after the path argument
    const handler = u.source.slice(u.source.indexOf(",") + 1);
    checkLines(u, handler);
    return;
  }
  const open = u.source.indexOf("{", u.source.lastIndexOf("*/") + 1);
  const body = u.source.slice(open + 1, u.source.lastIndexOf("}"));
  checkLines(u, body);
}

function checkLines(u: Unit, body: string) {
  const intent = JSON.stringify(u.intent);
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.length < 10 || line.startsWith("//") || line.startsWith("*") || line.startsWith("/*")) continue;
    expect(intent, `${u.id}: intent leaked body line "${line}"`).not.toContain(line);
  }
}

describe("ES module functions with JSDoc", () => {
  const units = analyzeFile("pricing.js", PRICING);

  it("finds every top-level function and which ones are exported", () => {
    expect(units.map((u) => [u.name, u.exported])).toEqual([
      ["applyDiscount", true],
      ["cartTotal", true],
      ["formatPrice", true],
      ["helper", false],
    ]);
  });

  it("builds the intent from the JSDoc and signature", () => {
    const i = byName(units, "applyDiscount").intent;
    expect(i.signature).toBe("applyDiscount(price: number, pct: number): number");
    expect(i.summary).toBe("Apply a percentage discount to a price.");
    expect(i.params[1]).toEqual({ name: "pct", type: "number", doc: "Discount percent, from 0 to 100.", optional: false });
    expect(i.returns).toEqual({ type: "number", doc: "The discounted price, rounded to 2 decimals." });
    expect(i.throws).toEqual([{ type: "RangeError", doc: "If pct is outside 0–100." }]);
    expect(i.sources).toEqual(["signature", "name", "jsdoc"]);
  });

  it("keeps the full code (with JSDoc) in source, for the test writer", () => {
    const u = byName(units, "applyDiscount");
    expect(u.source).toContain("@throws {RangeError}");
    expect(u.source).toContain("Math.round");
    expect([u.startLine, u.endLine]).toEqual([8, 11]);
  });

  it("a function without docs still has a name and signature as intent", () => {
    expect(byName(units, "helper").intent).toMatchObject({ signature: "helper()", sources: ["signature", "name"] });
  });

  it("never puts body code in the intent", () => units.forEach(expectIntentHasNoBody));
});

describe("TypeScript classes", () => {
  const units = analyzeFile(
    "cart.ts",
    `export class Cart {
  /** Add an item; qty defaults to 1. */
  add(sku: string, qty = 1): void {
    this.items.push({ sku, qty: Math.max(1, qty) });
  }
  total(discount?: number): number {
    return this.items.length * (discount ?? 1);
  }
  private secret(): number {
    return 42 * this.items.length;
  }
  items: Array<{ sku: string; qty: number }> = [];
}`,
  );

  it("finds public methods with typed, optional parameters and skips private ones", () => {
    expect(units.map((u) => u.name)).toEqual(["Cart.add", "Cart.total"]);
    expect(byName(units, "Cart.add").intent.signature).toBe("Cart.add(sku: string, qty?): void");
    expect(byName(units, "Cart.total").intent.signature).toBe("Cart.total(discount?: number): number");
    expect(byName(units, "Cart.add").kind).toBe("method");
  });

  it("never puts body code in the intent", () => units.forEach(expectIntentHasNoBody));
});

describe("CommonJS (older Node code, like BugsJS projects)", () => {
  const units = analyzeFile(
    "lib.js",
    `var proto = module.exports = function (options) {
  return Object.create(proto, { options: { value: options } });
};

/**
 * Dispatch a req, res into the router.
 * @private
 */
proto.handle = function handle(req, res, out) {
  var idx = 0, stack = this.stack;
  next();
};

exports.add = function (a, b) {
  return a + b;
};

function sub(a, b) {
  return a - b;
}
module.exports.sub = sub;
`,
  );

  it("finds assigned functions and methods and knows they are exported", () => {
    expect(units.map((u) => [u.name, u.kind, u.exported])).toEqual([
      ["proto", "function", true],
      ["proto.handle", "method", true],
      ["add", "function", true],
      ["sub", "function", true],
    ]);
    expect(byName(units, "proto.handle").intent).toMatchObject({
      summary: "Dispatch a req, res into the router.",
      otherTags: ["@private"],
      signature: "proto.handle(req, res, out)",
    });
  });

  it("never puts body code in the intent", () => units.forEach(expectIntentHasNoBody));
});

describe("Express routes (API tests)", () => {
  const units = analyzeFile(
    "app.js",
    `const app = express();

// Returns one user by id, or 404 if there is no such user.
app.get("/users/:id", function (req, res) {
  const user = db.find(req.params.id);
  if (!user) return res.status(404).end();
  res.json(user);
});

app.post("/users", (req, res) => res.status(201).json(db.add(req.body)));

function contentType(res) {
  return res.get("Content-Type");
}
`,
  );

  it("finds routes with their method, path and the comment above them", () => {
    const route = byName(units, "GET /users/:id");
    expect(route.kind).toBe("route");
    expect(route.intent).toMatchObject({
      signature: "GET /users/:id",
      route: { method: "GET", path: "/users/:id" },
      comments: ["Returns one user by id, or 404 if there is no such user."],
      sources: ["signature", "name", "route-doc"],
    });
    expect(byName(units, "POST /users").intent.route).toEqual({ method: "POST", path: "/users" });
  });

  it("does not mistake res.get('Content-Type') for a route", () => {
    expect(units.filter((u) => u.kind === "route").map((u) => u.name)).toEqual(["GET /users/:id", "POST /users"]);
  });

  it("never puts the handler code in the intent", () => units.forEach(expectIntentHasNoBody));
});

describe("README as an intent source", () => {
  it("attaches the README section that mentions the function", () => {
    const readme = "# Pricing\n\nHelpers for prices.\n\n## applyDiscount\n\nNegative discounts are not allowed.\n\n## Other\n\nUnrelated.";
    const u = byName(analyzeFile("pricing.js", PRICING, { readme }), "applyDiscount");
    expect(u.intent.readme).toBe("applyDiscount\n\nNegative discounts are not allowed.");
    expect(u.intent.sources).toContain("readme");
  });
});

const EXPRESS_ROUTER = path.resolve(import.meta.dirname, "../../eval/subjects/express-bug1-test/lib/router/index.js");

describe.skipIf(!existsSync(EXPRESS_ROUTER))("real BugsJS code: Express bug 1, lib/router/index.js", () => {
  const units = analyzeFile("lib/router/index.js", readFileSync(EXPRESS_ROUTER, "utf8"));

  it("finds the router's methods", () => {
    const names = units.map((u) => u.name);
    for (const n of ["proto.handle", "proto.param", "proto.use", "proto.route"]) expect(names).toContain(n);
  });

  it("reads their JSDoc", () => {
    expect(byName(units, "proto.handle").intent.sources).toContain("jsdoc");
  });

  it("never puts body code in the intent", () => units.forEach(expectIntentHasNoBody));
});

describe("intent clauses: the checklist of documented promises", () => {
  it("lists behaviour, parameters, return value and each documented error, one item per boundary", async () => {
    const { intentClauses } = await import("./index.ts");
    const clauses = intentClauses(analyzeFile("pricing.js", PRICING));
    expect(clauses.filter((c) => c.unit === "applyDiscount").map((c) => [c.id, c.text])).toEqual([
      ["applyDiscount#behaviour", "applyDiscount: Apply a percentage discount to a price."],
      ["applyDiscount#param-price:at-0", "applyDiscount with price at its minimum 0 (Price in rupees, must be 0 or more.)"],
      ["applyDiscount#param-pct:at-0", "applyDiscount with pct at its lower limit 0 (Discount percent, from 0 to 100.)"],
      ["applyDiscount#param-pct:at-100", "applyDiscount with pct at its upper limit 100 (Discount percent, from 0 to 100.)"],
      ["applyDiscount#returns", "applyDiscount returns {number}: The discounted price, rounded to 2 decimals."],
      ["applyDiscount#throws-0:below-0", "applyDiscount throws RangeError when pct is below 0 (If pct is outside 0–100.)"],
      ["applyDiscount#throws-0:above-100", "applyDiscount throws RangeError when pct is above 100 (If pct is outside 0–100.)"],
    ]);
  });

  it("skips helpers that are not exported and units marked private; undocumented exports still need one test", async () => {
    const { intentClauses } = await import("./index.ts");
    const units = analyzeFile("lib.js", "/** @private */\nexports.inner = function () { return 1; };\nexports.plain = function (a) { return a; };\nfunction hidden() { return 2; }\n");
    expect(intentClauses(units).map((c) => c.id)).toEqual(["plain#behaviour"]);
  });

  it("gives routes a clause from their method, path and comment", async () => {
    const { intentClauses } = await import("./index.ts");
    const units = analyzeFile("app.js", '// Returns one user by id.\napp.get("/users/:id", (req, res) => res.json({}));\n');
    expect(intentClauses(units)).toEqual([{ id: "GET /users/:id#route", unit: "GET /users/:id", kind: "route", text: "GET /users/:id: Returns one user by id." }]);
  });
});

describe("boundary-value analysis of promises", () => {
  it("splits error promises into their invalid sides", async () => {
    const { errorBoundaries } = await import("./boundaries.ts");
    const keys = (t: string) => errorBoundaries(t, ["qty", "n"]).map((b) => b.text);
    expect(keys("If qty is not between 1 and 10.")).toEqual(["qty is below 1", "qty is above 10"]);
    expect(keys("when qty is less than 1")).toEqual(["qty is below 1"]);
    expect(keys("if n exceeds 255")).toEqual(["n is above 255"]);
    expect(keys("If n is negative.")).toEqual(["n is negative"]);
    expect(keys("If the user is not logged in.")).toEqual([]);
  });

  it("splits parameter promises into their limits", async () => {
    const { limitBoundaries } = await import("./boundaries.ts");
    const keys = (t: string) => limitBoundaries(t, "x").map((b) => b.key);
    expect(keys("between 1 and 12")).toEqual(["at-1", "at-12"]);
    expect(keys("at least 3 characters")).toEqual(["at-3"]);
    expect(keys("at most 50")).toEqual(["at-50"]);
    expect(keys("a percentage, 0 to 1")).toEqual(["at-0", "at-1"]);
    expect(keys("the user's name")).toEqual([]);
  });
});
