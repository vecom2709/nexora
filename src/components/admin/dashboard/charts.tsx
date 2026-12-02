import { useId } from "react";
import { labelStep, niceScale, round, scaleY } from "@/lib/ui/chart";
import { cn } from "@/lib/ui/cn";

/**
 * Eigene SVG-Diagramme der Verwaltung (ohne Diagramm-Paket). Server Components: keine Client-Logik,
 * immer mit Datentabelle zum Aufklappen fuer Screenreader und Tastatur.
 */

export type PairDatum = { label: string; a: number; b: number };

const WIDTH = 720;
const MARGIN = { top: 14, right: 12, bottom: 30, left: 72 };

/**
 * Gruppiertes Balkendiagramm mit zwei Reihen (z. B. Umsatz netto und Deckungsbeitrag), negative Werte unter der Nulllinie.
 */
export function PairBarChart({
  title,
  description,
  data,
  seriesA,
  seriesB,
  formatValue,
  labelHeader,
  tableLabel,
  emptyLabel,
  height = 260,
  className,
}: {
  title: string;
  description?: string;
  data: PairDatum[];
  seriesA: string;
  seriesB: string;
  formatValue: (value: number) => string;
  labelHeader: string;
  tableLabel: string;
  emptyLabel: string;
  height?: number;
  className?: string;
}) {
  const id = useId();
  const hasData = data.some((d) => d.a !== 0 || d.b !== 0);
  if (!hasData) {
    return (
      <figure className={cn("flex flex-col gap-2", className)}>
        <figcaption className="text-sm font-medium text-foreground">{title}</figcaption>
        <p className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">{emptyLabel}</p>
      </figure>
    );
  }
  const values = data.flatMap((d) => [d.a, d.b]);
  const scale = niceScale(Math.min(0, ...values), Math.max(0, ...values));
  const plotWidth = WIDTH - MARGIN.left - MARGIN.right;
  const plotHeight = height - MARGIN.top - MARGIN.bottom;
  const zeroY = scaleY(0, scale, MARGIN.top, plotHeight);
  const slot = plotWidth / data.length;
  const barWidth = Math.max(1.5, Math.min(18, slot * 0.36));
  const step = labelStep(data.length, 10);
  const bar = (value: number, x: number, cls: string, key: string, label: string) => {
    const y = scaleY(value, scale, MARGIN.top, plotHeight);
    const top = Math.min(y, zeroY);
    const h = Math.max(value === 0 ? 0 : 1, Math.abs(zeroY - y));
    return (
      <rect key={key} x={round(x)} y={round(top)} width={round(barWidth)} height={round(h)} rx={2} className={cls}>
        <title>{label}</title>
      </rect>
    );
  };
  return (
    <figure className={cn("flex flex-col gap-3", className)} aria-labelledby={`${id}-title`}>
      <figcaption className="flex flex-wrap items-center justify-between gap-2">
        <span id={`${id}-title`} className="text-sm font-medium text-foreground">
          {title}
        </span>
        <span className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground" aria-hidden="true">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-accent" />
            {seriesA}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-success" />
            {seriesB}
          </span>
        </span>
      </figcaption>
      {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      <svg viewBox={`0 0 ${WIDTH} ${height}`} role="img" aria-label={`${title}. ${seriesA}, ${seriesB}.`} className="h-auto w-full overflow-visible">
        <g aria-hidden="true" className="text-subtle">
          {scale.ticks.map((tick) => {
            const y = round(scaleY(tick, scale, MARGIN.top, plotHeight));
            return (
              <g key={tick}>
                <line x1={MARGIN.left} x2={WIDTH - MARGIN.right} y1={y} y2={y} stroke="var(--border)" strokeWidth={1} strokeDasharray={tick === 0 ? undefined : "3 4"} />
                <text x={MARGIN.left - 8} y={y} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="currentColor">
                  {formatValue(tick)}
                </text>
              </g>
            );
          })}
          {data.map((d, i) =>
            i % step === 0 ? (
              <text key={d.label} x={round(MARGIN.left + slot * i + slot / 2)} y={height - 8} textAnchor="middle" fontSize={11} fill="currentColor">
                {d.label}
              </text>
            ) : null,
          )}
        </g>
        <g>
          {data.map((d, i) => {
            const center = MARGIN.left + slot * i + slot / 2;
            return (
              <g key={d.label}>
                {bar(d.a, center - barWidth - 1, "fill-accent", `${d.label}-a`, `${d.label}: ${seriesA} ${formatValue(d.a)}`)}
                {bar(d.b, center + 1, d.b < 0 ? "fill-danger" : "fill-success", `${d.label}-b`, `${d.label}: ${seriesB} ${formatValue(d.b)}`)}
              </g>
            );
          })}
        </g>
      </svg>
      <details className="text-sm">
        <summary className="cursor-pointer rounded-xs font-medium text-accent underline-offset-4 hover:underline">{tableLabel}</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th scope="col" className="py-1.5 pr-4 font-medium">
                  {labelHeader}
                </th>
                <th scope="col" className="py-1.5 pr-4 text-right font-medium">
                  {seriesA}
                </th>
                <th scope="col" className="py-1.5 text-right font-medium">
                  {seriesB}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.label} className="border-b border-border/60 last:border-0">
                  <th scope="row" className="py-1.5 pr-4 font-normal">
                    {d.label}
                  </th>
                  <td className="py-1.5 pr-4 text-right tabular-nums">{formatValue(d.a)}</td>
                  <td className={cn("py-1.5 text-right tabular-nums", d.b < 0 && "text-danger")}>{formatValue(d.b)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

/**
 * Gestapelter Balken fuer eine Aufteilung (z. B. Ruecklagen). Anteile < 0 werden ignoriert.
 */
export function SplitBar({ items, label }: { items: { label: string; value: number; className: string }[]; label: string }) {
  const total = items.reduce((s, i) => s + Math.max(0, i.value), 0);
  if (total <= 0) return null;
  return (
    <div role="img" aria-label={label} className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
      {items
        .filter((i) => i.value > 0)
        .map((i) => (
          <span key={i.label} className={cn("h-full", i.className)} style={{ width: `${(i.value / total) * 100}%` }} title={i.label} />
        ))}
    </div>
  );
}
