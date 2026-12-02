export type PaginationEntry = number | "ellipsis";

/**
 * Seitenzahlen fuer die Blaetterleiste: erste, letzte, aktuelle +/- siblings, Luecken als "ellipsis".
 * Eine Luecke von genau einer Seite wird als Zahl ausgegeben.
 */
export function paginationRange(page: number, pageCount: number, siblings = 1): PaginationEntry[] {
  const total = Math.max(1, Math.floor(pageCount));
  const current = Math.min(Math.max(1, Math.floor(page)), total);
  const sib = Math.max(0, Math.floor(siblings));
  const wanted = new Set<number>([1, total]);
  for (let p = current - sib; p <= current + sib; p++) {
    if (p >= 1 && p <= total) wanted.add(p);
  }
  const sorted = [...wanted].sort((a, b) => a - b);
  const out: PaginationEntry[] = [];
  let previous = 0;
  for (const p of sorted) {
    if (p - previous === 2) out.push(p - 1);
    else if (p - previous > 2) out.push("ellipsis");
    out.push(p);
    previous = p;
  }
  return out;
}

export function pageCountOf(total: number, pageSize: number): number {
  if (pageSize <= 0) return 1;
  return Math.max(1, Math.ceil(total / pageSize));
}
