/**
 * Turns each unit's documented intent into a checklist of promises (intent clauses).
 * Deterministic: no AI involved, so the checklist is the same on every run.
 *
 * Which units get a checklist: exported functions, methods and routes that are not marked
 * private (@private / @api private are implementation details, tested through the public API).
 * Every such unit gets at least a "behaviour" clause, so each public function needs a test.
 * Promises that contain a range are split into one item per boundary (see boundaries.ts).
 */
import type { IntentClause, Unit } from "@testingtool/core";
import { errorBoundaries, limitBoundaries } from "./boundaries.ts";

const isPrivate = (u: Unit) => u.intent.otherTags.some((t) => /^@(private|api\s+private)\b/.test(t));

function clip(text: string, max = 200): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

export function intentClauses(units: readonly Unit[]): IntentClause[] {
  const out: IntentClause[] = [];
  for (const u of units) {
    if (!u.exported || isPrivate(u)) continue;
    const i = u.intent;
    const add = (kind: IntentClause["kind"], detail: string | null, text: string) =>
      out.push({ id: `${u.name}#${kind}${detail === null ? "" : `-${detail}`}`, unit: u.name, kind, text: clip(text) });

    if (u.kind === "route") {
      add("route", null, `${i.signature}${i.comments[0] ? `: ${i.comments[0]}` : ""}`);
      continue;
    }
    add("behaviour", null, i.summary ? `${u.name}: ${i.summary}` : `${u.name}: its main behaviour (${i.signature})`);
    const paramNames = i.params.map((p) => p.name);
    for (const p of i.params) {
      if (!p.doc) continue;
      const limits = limitBoundaries(p.doc, p.name);
      if (limits.length === 0) add("param", p.name, `${u.name}, parameter ${p.name}: ${p.doc}`);
      for (const b of limits) add("param", `${p.name}:${b.key}`, `${u.name} with ${b.text} (${p.doc})`);
    }
    if (i.returns?.doc) add("returns", null, `${u.name} returns${i.returns.type ? ` {${i.returns.type}}` : ""}: ${i.returns.doc}`);
    i.throws.forEach((t, n) => {
      const what = `${u.name} throws${t.type ? ` ${t.type}` : ""}`;
      const sides = t.doc ? errorBoundaries(t.doc, paramNames) : [];
      if (sides.length === 0) add("throws", String(n), `${what}${t.doc ? `: ${t.doc}` : ""}`);
      for (const b of sides) add("throws", `${n}:${b.key}`, `${what} when ${b.text} (${t.doc})`);
    });
    if (!i.summary && i.comments[0]) add("comment", null, `${u.name}: ${i.comments[0]}`);
  }
  return out;
}
