import "server-only";
import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { DomainError } from "@/server/contracts";

export const localeSchema = z.enum(SUPPORTED_LOCALES);
export const uuidSchema = z.uuid();

/** Validiert Eingaben an der Modulgrenze; Fehler werden zu DomainError("invalid_input"). */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issues = result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  const first = issues[0];
  throw new DomainError("invalid_input", first ? `Ungueltige Eingabe (${first.path || "input"}): ${first.message}` : "Ungueltige Eingabe", {
    issues,
  });
}

/**
 * Waehlt die Uebersetzung: gewuenschte Sprache, sonst Standardsprache, sonst die erste vorhandene
 * (alphabetisch nach Sprachcode, damit das Ergebnis stabil ist).
 */
export function pickTranslation<T extends { locale: string }>(rows: readonly T[], locale: Locale, defaultLocale: Locale): T | null {
  const wanted = rows.find((r) => r.locale === locale);
  if (wanted) return wanted;
  const fallback = rows.find((r) => r.locale === defaultLocale);
  if (fallback) return fallback;
  return [...rows].sort((a, b) => a.locale.localeCompare(b.locale))[0] ?? null;
}

/**
 * SQL-Entsprechung zu pickTranslation: liefert den Sprachcode der besten Uebersetzung einer Zeile.
 * `table`/`fk` sind feste Bezeichner aus dem Schema (keine Benutzereingabe).
 */
export function bestLocaleSql(
  table: "product_translations" | "category_translations",
  fk: "product_id" | "category_id",
  ownerId: AnyPgColumn,
  locale: Locale,
  defaultLocale: Locale,
): SQL<string> {
  return sql<string>`(select t.locale from ${sql.raw(table)} t where t.${sql.raw(fk)} = ${ownerId} order by (t.locale = ${locale}) desc, (t.locale = ${defaultLocale}) desc, t.locale asc limit 1)`;
}

/** Suchbegriff fuer ILIKE: Platzhalterzeichen maskieren, beidseitig offen. */
export function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Zerlegt eine Sucheingabe in Begriffe (alle muessen treffen). */
export function searchTerms(search: string | undefined | null): string[] {
  if (!search) return [];
  return search
    .trim()
    .slice(0, 200)
    .split(/\s+/)
    .filter((t) => t.length > 0)
    .slice(0, 8);
}

/** Erkennt eine Verletzung eines Unique-Index (PostgreSQL 23505), optional fuer einen bestimmten Index. */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current && typeof current === "object"; depth++) {
    const e = current as { code?: unknown; constraint?: unknown; message?: unknown; cause?: unknown };
    if (e.code === "23505") {
      if (!constraint) return true;
      if (e.constraint === constraint) return true;
      return typeof e.message === "string" && e.message.includes(constraint);
    }
    current = e.cause;
  }
  return false;
}

/** Erkennt eine Fremdschluesselverletzung (PostgreSQL 23503). */
export function isForeignKeyViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current && typeof current === "object"; depth++) {
    const e = current as { code?: unknown; cause?: unknown };
    if (e.code === "23503") return true;
    current = e.cause;
  }
  return false;
}
