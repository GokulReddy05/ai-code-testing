import { STATUS_LABEL, type TestState, type TestStatus } from "@/lib/run-state";

/** Colour means blame: only verdict states get a hue. Passed is ink with a check. */
const STATUS_STYLE: Record<TestStatus, { mark: string; className: string }> = {
  waiting: { mark: "○", className: "text-ink-muted" },
  passed: { mark: "✓", className: "text-ink" },
  failed: { mark: "●", className: "text-ink" },
  "code-bug": { mark: "●", className: "text-carmine" },
  "test-bug": { mark: "●", className: "text-cobalt" },
  repaired: { mark: "●", className: "text-cobalt" },
  unsure: { mark: "◌", className: "text-ochre" },
  dropped: { mark: "–", className: "text-ink-muted" },
};

export function TestList({ tests }: { tests: TestState[] }) {
  if (tests.length === 0) {
    return <p className="text-ink-muted">No tests yet. They appear here as soon as the first round writes them.</p>;
  }
  return (
    <ul className="divide-y divide-rule border-y border-rule" aria-label="Tests written">
      {tests.map((t) => {
        const s = STATUS_STYLE[t.status];
        return (
          <li key={t.id} data-testid={`test-${t.id}`} data-status={t.status} className="grid grid-cols-[1.25rem_1fr_auto] items-baseline gap-2 py-2">
            <span aria-hidden className={s.className}>
              {s.mark}
            </span>
            <span className="min-w-0 break-words">{t.name}</span>
            <span className={`text-right ${s.className}`}>{STATUS_LABEL[t.status]}</span>
          </li>
        );
      })}
    </ul>
  );
}
