"use client";
/**
 * Coverage per round, line and branch, against the stop target.
 * Follows the dataviz rules: 2px lines, >= 8px end dots with a surface ring,
 * recessive hairline grid, legend with current values (text in ink, colour only on the marks),
 * a hover crosshair + tooltip, and a table for screen readers.
 * Palette (cobalt #2853C2, teal #00897B) passed the dataviz validator.
 */
import type { Coverage } from "@testingtool/core";
import { useEffect, useRef, useState } from "react";
import { formatPct } from "@/lib/format";

type Point = { round: number } & Coverage;

const HEIGHT = 200;
const PAD = { top: 12, right: 16, bottom: 28, left: 36 };
const SERIES = [
  { key: "line" as const, name: "Lines", color: "var(--color-cobalt)" },
  { key: "branch" as const, name: "Branches", color: "var(--color-teal)" },
];

export function CoverageChart({ points, target, maxRounds }: { points: Point[]; target: number; maxRounds: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => entry && setWidth(Math.max(240, entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const rounds = Math.max(maxRounds, points.length, 2);
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const x = (round: number) => PAD.left + ((round - 1) / (rounds - 1)) * plotW;
  const y = (pct: number) => PAD.top + (1 - pct / 100) * plotH;
  const latest = points.at(-1);
  const hovered = hover === null ? null : points.find((p) => p.round === hover) ?? null;

  return (
    <figure className="flex flex-col gap-2" aria-labelledby="coverage-title">
      <figcaption className="flex flex-wrap items-end gap-x-8 gap-y-2">
        <h2 id="coverage-title" className="sr-only">
          Coverage per round
        </h2>
        {SERIES.map((s) => (
          <div key={s.key} className="flex items-end gap-2" data-testid={`coverage-${s.key}`}>
            <span aria-hidden className="mb-3 inline-block h-0.5 w-5 rounded-full" style={{ background: s.color }} />
            <span className="text-figure font-medium leading-none">{latest ? formatPct(latest[s.key]) : "—"}</span>
            <span className="text-ink-muted">{s.name.toLowerCase()}</span>
          </div>
        ))}
        <span className="text-ink-muted">target {target}%</span>
      </figcaption>

      <div ref={box} className="relative" onMouseLeave={() => setHover(null)}>
        <svg width={width} height={HEIGHT} role="img" aria-label="Coverage chart; values are in the table below" className="block">
          {[0, 25, 50, 75, 100].map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} stroke="var(--color-rule)" strokeWidth={1} />
              <text x={PAD.left - 8} y={y(v)} dy="0.32em" textAnchor="end" fontSize={12} fill="var(--color-ink-muted)">
                {v}
              </text>
            </g>
          ))}
          {Array.from({ length: rounds }, (_, i) => i + 1).map((r) => (
            <text key={r} x={x(r)} y={HEIGHT - 8} textAnchor="middle" fontSize={12} fill="var(--color-ink-muted)">
              {r}
            </text>
          ))}

          {/* the stop target: a reference line, labelled directly */}
          <line x1={PAD.left} x2={width - PAD.right} y1={y(target)} y2={y(target)} stroke="var(--color-ink)" strokeWidth={1} />

          {hovered && <line x1={x(hovered.round)} x2={x(hovered.round)} y1={PAD.top} y2={PAD.top + plotH} stroke="var(--color-ink-muted)" strokeWidth={1} />}

          {SERIES.map((s) => (
            <g key={s.key}>
              {points.length > 1 && (
                <polyline
                  points={points.map((p) => `${x(p.round)},${y(p[s.key])}`).join(" ")}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}
              {points.map((p) =>
                p === latest || p.round === hover ? (
                  <circle key={p.round} cx={x(p.round)} cy={y(p[s.key])} r={4} fill={s.color} stroke="var(--color-paper)" strokeWidth={2} />
                ) : null,
              )}
            </g>
          ))}

          {/* hover hit areas: one column per round, wider than the marks */}
          {points.map((p) => (
            <rect
              key={p.round}
              x={x(p.round) - plotW / (rounds - 1) / 2}
              y={PAD.top}
              width={plotW / (rounds - 1)}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHover(p.round)}
            />
          ))}
        </svg>

        {hovered && (
          <div
            role="tooltip"
            className="pointer-events-none absolute top-2 rounded-panel border border-rule bg-white px-3 py-2 text-caption"
            style={{ left: Math.min(x(hovered.round) + 12, width - 150) }}
          >
            <div className="font-medium">Round {hovered.round}</div>
            {SERIES.map((s) => (
              <div key={s.key} className="flex items-center gap-2">
                <span aria-hidden className="inline-block h-0.5 w-3" style={{ background: s.color }} />
                {s.name} {formatPct(hovered[s.key])}
              </div>
            ))}
          </div>
        )}
      </div>

      <table className="sr-only">
        <caption>Coverage per round</caption>
        <thead>
          <tr>
            <th scope="col">Round</th>
            <th scope="col">Lines</th>
            <th scope="col">Branches</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.round}>
              <th scope="row">{p.round}</th>
              <td>{formatPct(p.line)}</td>
              <td>{formatPct(p.branch)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
