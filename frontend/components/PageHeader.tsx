import type { ReactNode } from "react";

/** Every page starts the same way: what it is, one line on what it is for, and its main action. */
export function PageHeader({ title, lead, action, breadcrumb }: { title: ReactNode; lead?: ReactNode; action?: ReactNode; breadcrumb?: ReactNode }) {
  return (
    <header className="border-b border-rule bg-surface px-4 py-4 sm:px-8">
      {breadcrumb}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 max-w-[72ch] flex-col gap-1">
          <h1 className="text-page font-semibold">{title}</h1>
          {lead && <p className="text-ink-muted">{lead}</p>}
        </div>
        {action}
      </div>
    </header>
  );
}
