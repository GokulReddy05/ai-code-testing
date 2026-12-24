"use client";
/** Home: what TestingTool does, how it works, and the latest runs (docs/UI-DESIGN.md 3c). */
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { RunsTable, useRuns } from "@/components/RunsTable";

const STEPS = [
  { title: "AI writes tests", text: "It reads your code and its comments and writes unit and API tests for every function." },
  { title: "Tests run in a sandbox", text: "Your code runs only inside a locked Docker container, with no network and no secrets." },
  {
    title: "Failing tests are fixed, or reported",
    text: "When a test fails, the AI tries to fix the test, at most twice. A test that still fails after that is reported as a possible bug in your code.",
  },
];

export default function Home() {
  const { runs, error } = useRuns();
  return (
    <>
      <PageHeader
        title="Test your code"
        lead="TestingTool writes tests for your JavaScript or TypeScript, runs them safely round after round, and tells you which failures are possible bugs in your code."
        action={
          <Link href="/new" className="rounded-input bg-cobalt px-5 py-2 font-medium text-white hover:bg-[#2148a9]">
            New test run
          </Link>
        }
      />
      <div className="flex flex-col gap-8 px-4 py-6 sm:px-3">
        <section aria-labelledby="how-title" className="flex flex-col gap-3">
          <h2 id="how-title" className="text-section font-semibold">
            How it works
          </h2>
          <ol className="grid gap-4 md:grid-cols-3" data-testid="how-it-works">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-3 rounded-panel border border-rule bg-surface p-4">
                <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-ink text-caption font-semibold text-white">
                  {i + 1}
                </span>
                <div className="flex flex-col gap-1">
                  <h3 className="font-semibold">{s.title}</h3>
                  <p className="text-ink-muted">{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="text-ink-muted">It repeats these steps in rounds until most of the code is tested, then shows you every test and what it found.</p>
        </section>

        <section aria-labelledby="recent-title" className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-4">
            <h2 id="recent-title" className="text-section font-semibold">
              Recent runs
            </h2>
            <Link href="/runs" className="text-cobalt hover:underline">
              See all runs
            </Link>
          </div>
          {error && (
            <p role="alert" className="text-carmine">
              {error}
            </p>
          )}
          {runs === null ? (
            <p className="text-ink-muted">Loading runs…</p>
          ) : runs.length === 0 ? (
            <p className="rounded-panel border border-dashed border-rule bg-surface p-6 text-ink-muted">
              No runs yet. Start a{" "}
              <Link href="/new" className="text-cobalt hover:underline">
                new test run
              </Link>{" "}
              to see its results here.
            </p>
          ) : (
            <RunsTable runs={runs} limit={5} />
          )}
        </section>
      </div>
    </>
  );
}
