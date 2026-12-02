/** Geometrie-Hilfen fuer die SVG-Diagramme (reine Darstellung, keine Geldrechnung). */

export type ChartDatum = { label: string; value: number };
export type Scale = { min: number; max: number; ticks: number[] };

/** "Schoene" Achse, die 0 immer einschliesst (Schrittweiten 1/2/5 x 10^n). */
export function niceScale(minValue: number, maxValue: number, targetTicks = 4): Scale {
  const lo = Math.min(0, Number.isFinite(minValue) ? minValue : 0);
  const hi = Math.max(0, Number.isFinite(maxValue) ? maxValue : 0);
  if (hi === lo) return { min: 0, max: 1, ticks: [0, 1] };
  const rough = (hi - lo) / Math.max(1, targetTicks);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalized = rough / magnitude;
  // Auf den naechstgelegenen runden Schritt runden (nicht aufrunden), sonst bleiben zu wenige Achsenlinien.
  const step = (normalized < 1.5 ? 1 : normalized < 3.5 ? 2 : normalized < 7.5 ? 5 : 10) * magnitude;
  const first = Math.floor(lo / step);
  const last = Math.ceil(hi / step);
  const ticks: number[] = [];
  for (let i = first; i <= last; i++) ticks.push(i * step);
  return { min: first * step, max: last * step, ticks };
}

/** Wert auf eine Pixelkoordinate abbilden (y waechst im SVG nach unten). */
export function scaleY(value: number, scale: Scale, top: number, height: number): number {
  const span = scale.max - scale.min;
  if (span === 0) return top + height;
  return top + height - ((value - scale.min) / span) * height;
}

/** x-Positionen gleichmaessig verteilter Punkte; ein einzelner Punkt liegt mittig. */
export function pointX(index: number, count: number, left: number, width: number): number {
  if (count <= 1) return left + width / 2;
  return left + (index / (count - 1)) * width;
}

export function round(value: number): number {
  return Math.round(value * 100) / 100;
}

export function linePath(points: { x: number; y: number }[]): string {
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${round(p.x)} ${round(p.y)}`).join(" ");
}

/** Jede n-te Beschriftung zeigen, damit sich die x-Achse nicht ueberlappt. */
export function labelStep(count: number, maxLabels: number): number {
  if (count <= maxLabels || maxLabels <= 0) return 1;
  return Math.ceil(count / maxLabels);
}
