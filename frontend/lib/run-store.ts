"use client";
/**
 * Keeps one live RunState per run id, shared by the live view and the possible-bugs tab,
 * so moving between them does not restart the run. Components read it with useRun().
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { EMPTY_RUN, reduce, type RunState } from "./run-state";
import { runSource } from "./run-source";

interface Entry {
  state: RunState;
  listeners: Set<() => void>;
}

const runs = new Map<string, Entry>();

function entryFor(runId: string): Entry {
  let entry = runs.get(runId);
  if (!entry) {
    const created: Entry = { state: EMPTY_RUN, listeners: new Set() };
    runs.set(runId, created);
    // The subscription lives as long as the page session, not one component.
    runSource.subscribe(runId, (e) => {
      created.state = reduce(created.state, e);
      created.listeners.forEach((l) => l());
    });
    entry = created;
  }
  return entry;
}

/** The live state of a run, or the empty state when there is no run (null). */
export function useRun(runId: string | null): RunState {
  return useSyncExternalStore(
    (onChange) => {
      if (runId === null) return () => {};
      const entry = entryFor(runId);
      entry.listeners.add(onChange);
      return () => entry.listeners.delete(onChange);
    },
    () => (runId === null ? EMPTY_RUN : entryFor(runId).state),
    () => EMPTY_RUN,
  );
}

/** The current time, refreshed every `ms` while `active` (for live step timers). */
export function useNow(active: boolean, ms = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [active, ms]);
  return now;
}
