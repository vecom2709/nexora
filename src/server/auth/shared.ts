import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { users } from "@/db/schema";
import { DomainError, type SessionUser } from "@/server/contracts";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/lib/countries";

export type UserRow = typeof users.$inferSelect;
export type UserRole = UserRow["role"];

/** E-Mail-Adressen werden getrimmt und kleingeschrieben gespeichert und verglichen. */
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const uuidSchema = z.uuid();

/**
 * Deaktivierte Konten tragen eine Sperre bis zu diesem Zeitpunkt. Das Schema hat keine
 * eigene Spalte dafuer; die "unendliche" Sperre ist eindeutig von der 15-Minuten-Sperre unterscheidbar.
 */
export const DEACTIVATED_UNTIL = new Date("9999-12-31T00:00:00.000Z");

export function isDeactivated(user: Pick<UserRow, "lockedUntil">): boolean {
  return user.lockedUntil !== null && user.lockedUntil.getTime() >= DEACTIVATED_UNTIL.getTime();
}

/** Vergleich ueber lower(email), passend zum eindeutigen Index users_email_uq. */
export function emailEquals(email: string): SQL {
  return sql`lower(${users.email}) = ${email.toLowerCase()}`;
}

/** Validiert Eingaben an der Modulgrenze; wirft DomainError("invalid_input") mit den betroffenen Feldern. */
export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new DomainError("invalid_input", "Ungueltige Eingabe.", {
      issues: result.error.issues.map((i) => ({ path: i.path.join("."), code: i.code, message: i.message })),
    });
  }
  return result.data;
}

export function toSessionUser(user: UserRow, sessionMfaVerified: boolean): SessionUser {
  const mfaEnabled = user.totpEnabledAt !== null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    locale: user.locale,
    adminLocale: user.adminLocale ?? null,
    mfaEnabled,
    mfaVerified: !mfaEnabled || sessionMfaVerified,
  };
}

export function userLocale(user: Pick<UserRow, "locale">): Locale {
  return isLocale(user.locale) ? user.locale : DEFAULT_LOCALE;
}
