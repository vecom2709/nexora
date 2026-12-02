import "server-only";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { ADMIN_LOCALE_COOKIE_NAME } from "@/i18n/admin-messages";
import { env } from "@/lib/env";
import type { SessionUser } from "@/server/contracts";
import { currentIpOrNull, writeAudit } from "./audit";
import { requireBackoffice } from "./sessions";
import { parseInput } from "./shared";

/** Cookie mit der Verwaltungssprache (Rueckfall, wenn am Konto nichts gespeichert ist). */
export const ADMIN_LOCALE_COOKIE = ADMIN_LOCALE_COOKIE_NAME;

const adminLocaleSchema = z.enum(["de", "it"]);

/**
 * Setzt die Verwaltungssprache des angemeldeten Backoffice-Kontos (users.admin_locale) und das Cookie
 * admin_locale. Nur in Server Actions / Route-Handlern aufrufbar (setzt ein Cookie). Schreibt einen Audit-Eintrag.
 * Wirft DomainError("unauthenticated" | "forbidden" | "invalid_input").
 */
export async function setAdminLocale(locale: "de" | "it"): Promise<SessionUser> {
  const user = await requireBackoffice();
  const next = parseInput(adminLocaleSchema, locale);
  const store = await cookies();
  store.set(ADMIN_LOCALE_COOKIE, next, {
    httpOnly: true,
    secure: env().NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 365 * 24 * 60 * 60,
  });
  if (user.adminLocale === next) return user;
  const db = await getDb();
  await db.update(users).set({ adminLocale: next, updatedAt: new Date() }).where(eq(users.id, user.id));
  await writeAudit({
    action: "user.admin_locale_changed",
    entity: "user",
    entityId: user.id,
    data: { from: user.adminLocale, to: next },
    actorId: user.id,
    actorEmail: user.email,
    ip: await currentIpOrNull(),
  });
  return { ...user, adminLocale: next };
}
