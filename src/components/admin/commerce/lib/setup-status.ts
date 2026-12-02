/**
 * Der Einrichtungsstatus ("@/server/settings/status" -> getSetupStatus) entsteht parallel zu dieser Seite.
 * Diese Funktion bringt dessen Ergebnis defensiv in eine einheitliche Liste, ohne sich auf eine bestimmte
 * Form zu verlassen: Liste von Schritten, Objekt mit einer Liste (items/steps/checks/tasks) oder
 * Objekt aus Schluessel -> boolean bzw. Schluessel -> Schritt.
 */
export type SetupItem = { key: string; label: string; done: boolean; hint: string | null; href: string | null };

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function doneOf(row: Record<string, unknown>): boolean | null {
  for (const key of ["done", "ok", "complete", "completed", "ready", "fulfilled", "passed"]) {
    if (typeof row[key] === "boolean") return row[key];
  }
  const status = text(row.status)?.toLowerCase();
  if (status) return ["done", "ok", "complete", "completed", "ready"].includes(status);
  return null;
}

/** Nur interne Verwaltungspfade verlinken. */
function safeHref(value: unknown): string | null {
  const href = text(value);
  return href && /^\/admin(?:[/?#]|$)/.test(href) ? href : null;
}

function toItem(value: unknown, fallbackKey: string): SetupItem | null {
  if (typeof value === "boolean") return { key: fallbackKey, label: fallbackKey, done: value, hint: null, href: null };
  if (!isRecord(value)) return null;
  const done = doneOf(value);
  if (done === null) return null;
  const key = text(value.key) ?? text(value.id) ?? fallbackKey;
  return {
    key,
    label: text(value.label) ?? text(value.title) ?? text(value.name) ?? key,
    done,
    hint: text(value.hint) ?? text(value.message) ?? text(value.description) ?? text(value.detail),
    href: safeHref(value.href ?? value.link ?? value.url),
  };
}

export function normalizeSetupStatus(raw: unknown): SetupItem[] {
  let entries: [string, unknown][] = [];
  if (Array.isArray(raw)) {
    entries = raw.map((value, index) => [String(index), value]);
  } else if (isRecord(raw)) {
    const listKey = ["items", "steps", "checks", "tasks"].find((key) => Array.isArray(raw[key]));
    if (listKey) entries = (raw[listKey] as unknown[]).map((value, index) => [String(index), value]);
    else entries = Object.entries(raw);
  }
  const items: SetupItem[] = [];
  for (const [key, value] of entries) {
    const item = toItem(value, key);
    if (item) items.push(item);
  }
  return items;
}
