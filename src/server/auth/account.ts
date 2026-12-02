import "server-only";
import { and, desc, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { addresses, users } from "@/db/schema";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { DomainError } from "@/server/contracts";
import { currentIpOrNull, writeAudit } from "./audit";
import { assertPasswordPolicy, dummyVerify, hashPassword, verifyPassword } from "./password";
import { rateLimit } from "./rate-limit";
import { deleteUserSessions, getSessionContext } from "./sessions";
import { parseInput, userLocale, uuidSchema, type UserRow } from "./shared";

export type Address = typeof addresses.$inferSelect;

export type MarketingConsentSync = {
  /** true = Einwilligung erteilt (Double-Opt-in starten), false = widerrufen. */
  granted: boolean;
  email: string;
  userId: string;
  locale: Locale;
  /** Herkunft fuer den Nachweis in marketing_consents. */
  source: "registration" | "account";
};

export type MarketingConsentSyncResult = "recorded" | "withdrawn" | "failed";

/**
 * Meldet eine Aenderung der Werbeeinwilligung an das Marketing-Modul. Massgeblich fuer Werbemails ist
 * dort allein marketing_consents (bestaetigt per Double-Opt-in), nicht users.marketing_consent_at.
 * Erteilt: recordConsent mit Bestaetigungsmail; widerrufen: withdrawConsent fuer die Adresse.
 * Ein Fehler (z. B. Mailserver) bricht Registrierung oder Profilaenderung nicht ab, sondern wird protokolliert.
 * Dynamischer Import: das Marketing-Modul importiert selbst aus @/server/auth.
 */
export async function syncMarketingConsent(input: MarketingConsentSync): Promise<MarketingConsentSyncResult> {
  try {
    const marketing = await import("@/server/marketing");
    if (input.granted) {
      await marketing.recordConsent({
        email: input.email,
        userId: input.userId,
        source: input.source,
        locale: input.locale,
        consentVersion: marketing.NEWSLETTER_CONSENT_VERSION,
      });
      return "recorded";
    }
    await marketing.withdrawConsent({ email: input.email });
    return "withdrawn";
  } catch (err) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        msg: "marketing_consent_sync_failed",
        userId: input.userId,
        source: input.source,
        granted: input.granted,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return "failed";
  }
}

export type UserProfile = {
  id: string;
  email: string;
  name: string | null;
  locale: string;
  role: UserRow["role"];
  emailVerified: boolean;
  marketingConsent: boolean;
  mfaEnabled: boolean;
  createdAt: Date;
};

const MAX_ADDRESSES = 20;

function toProfile(user: UserRow): UserProfile {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    locale: user.locale,
    role: user.role,
    emailVerified: user.emailVerifiedAt !== null,
    marketingConsent: user.marketingConsentAt !== null,
    mfaEnabled: user.totpEnabledAt !== null,
    createdAt: user.createdAt,
  };
}

async function loadActiveUser(userId: string): Promise<UserRow> {
  const id = parseInput(uuidSchema, userId);
  const db = await getDb();
  const user = (await db.select().from(users).where(and(eq(users.id, id), isNull(users.deletedAt))).limit(1))[0];
  if (!user) throw new DomainError("user_not_found", "Benutzer nicht gefunden.");
  return user;
}

export async function getProfile(userId: string): Promise<UserProfile> {
  return toProfile(await loadActiveUser(userId));
}

const profileSchema = z
  .object({
    name: z.string().trim().max(120).nullable(),
    locale: z.enum(SUPPORTED_LOCALES),
    /** true erteilt die Werbeeinwilligung (Zeitpunkt wird festgehalten), false widerruft sie. */
    marketingConsent: z.boolean(),
  })
  .partial();

export type ProfileInput = z.input<typeof profileSchema>;

/** Aendert Name, Sprache und Werbeeinwilligung. Die E-Mail-Adresse ist hier bewusst nicht aenderbar. */
export async function updateProfile(userId: string, input: ProfileInput): Promise<UserProfile> {
  const user = await loadActiveUser(userId);
  const data = parseInput(profileSchema, input);
  const now = new Date();
  const patch: Partial<typeof users.$inferInsert> = { updatedAt: now };
  if (data.name !== undefined) patch.name = data.name === null || data.name === "" ? null : data.name;
  if (data.locale !== undefined) patch.locale = data.locale;
  if (data.marketingConsent !== undefined) {
    // Bestehende Einwilligung behaelt ihren urspruenglichen Zeitpunkt.
    patch.marketingConsentAt = data.marketingConsent ? (user.marketingConsentAt ?? now) : null;
  }
  const db = await getDb();
  const updated = (await db.update(users).set(patch).where(eq(users.id, user.id)).returning())[0];
  if (!updated) throw new DomainError("user_not_found", "Benutzer nicht gefunden.");
  if (data.marketingConsent !== undefined && (user.marketingConsentAt !== null) !== data.marketingConsent) {
    await writeAudit({
      action: data.marketingConsent ? "consent.marketing_granted" : "consent.marketing_withdrawn",
      entity: "user",
      entityId: user.id,
      actorId: user.id,
      actorEmail: user.email,
      ip: await currentIpOrNull(),
    });
    // Nur bei einer tatsaechlichen Aenderung - ein erneutes Speichern verschickt keine weitere Bestaetigungsmail.
    await syncMarketingConsent({
      granted: data.marketingConsent,
      email: updated.email,
      userId: updated.id,
      locale: userLocale(updated),
      source: "account",
    });
  }
  return toProfile(updated);
}

const changePasswordSchema = z.object({
  currentPassword: z.string().max(1000),
  newPassword: z.string().max(1000),
});

/**
 * Aendert das Passwort; das bisherige ist noetig (DomainError("invalid_credentials")).
 * Alle anderen Sitzungen werden beendet, die aktuelle bleibt bestehen.
 */
export async function changePassword(userId: string, input: { currentPassword: string; newPassword: string }): Promise<void> {
  const user = await loadActiveUser(userId);
  const data = parseInput(changePasswordSchema, input);
  await rateLimit(`password-check:${user.id}`, 5, 15 * 60);
  const ok = user.passwordHash ? await verifyPassword(data.currentPassword, user.passwordHash) : await dummyVerify(data.currentPassword);
  if (!ok) throw new DomainError("invalid_credentials", "Das aktuelle Passwort ist falsch.");
  assertPasswordPolicy(data.newPassword, { email: user.email, role: user.role });
  if (data.newPassword === data.currentPassword) {
    throw new DomainError("weak_password", "Das neue Passwort muss sich vom bisherigen unterscheiden.", { reason: "unchanged" });
  }
  const passwordHash = await hashPassword(data.newPassword);
  const ctx = await getSessionContext();
  const keepSessionId = ctx && ctx.user.id === user.id ? ctx.sessionId : null;
  const ip = await currentIpOrNull();
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, user.id));
    await deleteUserSessions(user.id, { exceptSessionId: keepSessionId, tx });
    await writeAudit({ action: "auth.password_changed", entity: "user", entityId: user.id, actorId: user.id, actorEmail: user.email, ip }, tx);
  });
}

/* ------------------------------------------------------------------ */
/* Adressen                                                            */
/* ------------------------------------------------------------------ */

/** Optionales Textfeld: leer, null und undefined werden zu null. */
function optional<T extends z.ZodType<string>>(inner: T) {
  return z
    .preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), inner.nullish())
    .transform((v) => v ?? null);
}

const addressSchema = z.object({
  name: z.string().trim().min(1).max(120),
  company: optional(z.string().trim().max(120)),
  line1: z.string().trim().min(1).max(200),
  line2: optional(z.string().trim().max(200)),
  postalCode: z.string().trim().min(2).max(16),
  city: z.string().trim().min(1).max(120),
  province: optional(z.string().trim().max(40)),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/),
  phone: optional(
    z
      .string()
      .trim()
      .regex(/^\+?[0-9 ()/.-]{5,30}$/),
  ),
  /** USt-IdNr. inkl. Laenderpraefix, z. B. "IT12345678901". */
  vatNumber: optional(
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}[A-Z0-9+*]{2,14}$/),
  ),
  /** Codice fiscale: 16 Zeichen (natuerliche Person) oder 11 Ziffern (Unternehmen). */
  codiceFiscale: optional(
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^([A-Z0-9]{16}|[0-9]{11})$/),
  ),
  /** Codice destinatario SdI: 7 Zeichen (6 bei oeffentlicher Verwaltung). */
  sdiCode: optional(
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{6,7}$/),
  ),
  pec: optional(z.string().trim().toLowerCase().pipe(z.email().max(254))),
  isDefault: z.boolean().default(false),
});

export type AddressInput = z.input<typeof addressSchema>;

/** Adressen des Benutzers, Standardadresse zuerst. */
export async function listAddresses(userId: string): Promise<Address[]> {
  const id = parseInput(uuidSchema, userId);
  const db = await getDb();
  return db.select().from(addresses).where(eq(addresses.userId, id)).orderBy(desc(addresses.isDefault), desc(addresses.createdAt));
}

/** Legt eine Adresse an. Die erste Adresse wird automatisch Standardadresse. */
export async function createAddress(userId: string, input: AddressInput): Promise<Address> {
  const user = await loadActiveUser(userId);
  const data = parseInput(addressSchema, input);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const existing = await tx.select({ id: addresses.id }).from(addresses).where(eq(addresses.userId, user.id));
    if (existing.length >= MAX_ADDRESSES) {
      throw new DomainError("address_limit_reached", `Hoechstens ${MAX_ADDRESSES} Adressen je Konto.`, { max: MAX_ADDRESSES });
    }
    const makeDefault = data.isDefault || existing.length === 0;
    if (makeDefault) await tx.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, user.id));
    const created = (await tx.insert(addresses).values({ ...data, userId: user.id, isDefault: makeDefault }).returning())[0];
    if (!created) throw new DomainError("address_not_saved", "Adresse konnte nicht gespeichert werden.");
    return created;
  });
}

/** Aendert eine eigene Adresse. Wirft DomainError("address_not_found"). */
export async function updateAddress(userId: string, addressId: string, input: AddressInput): Promise<Address> {
  const uid = parseInput(uuidSchema, userId);
  const aid = parseInput(uuidSchema, addressId);
  const data = parseInput(addressSchema, input);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const current = (await tx.select().from(addresses).where(and(eq(addresses.id, aid), eq(addresses.userId, uid))).limit(1))[0];
    if (!current) throw new DomainError("address_not_found", "Adresse nicht gefunden.");
    // Die Standardadresse verliert ihren Status nur ueber setDefaultAddress einer anderen Adresse.
    const isDefault = data.isDefault || current.isDefault;
    if (isDefault && !current.isDefault) {
      await tx.update(addresses).set({ isDefault: false }).where(and(eq(addresses.userId, uid), ne(addresses.id, aid)));
    }
    const updated = (await tx.update(addresses).set({ ...data, isDefault }).where(eq(addresses.id, aid)).returning())[0];
    if (!updated) throw new DomainError("address_not_found", "Adresse nicht gefunden.");
    return updated;
  });
}

/** Loescht eine eigene Adresse; war sie Standard, rueckt die zuletzt angelegte nach. */
export async function deleteAddress(userId: string, addressId: string): Promise<void> {
  const uid = parseInput(uuidSchema, userId);
  const aid = parseInput(uuidSchema, addressId);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const removed = (await tx.delete(addresses).where(and(eq(addresses.id, aid), eq(addresses.userId, uid))).returning())[0];
    if (!removed) throw new DomainError("address_not_found", "Adresse nicht gefunden.");
    if (!removed.isDefault) return;
    const next = (await tx.select({ id: addresses.id }).from(addresses).where(eq(addresses.userId, uid)).orderBy(desc(addresses.createdAt)).limit(1))[0];
    if (next) await tx.update(addresses).set({ isDefault: true }).where(eq(addresses.id, next.id));
  });
}

/** Macht eine eigene Adresse zur Standardadresse. */
export async function setDefaultAddress(userId: string, addressId: string): Promise<void> {
  const uid = parseInput(uuidSchema, userId);
  const aid = parseInput(uuidSchema, addressId);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const target = (await tx.select({ id: addresses.id }).from(addresses).where(and(eq(addresses.id, aid), eq(addresses.userId, uid))).limit(1))[0];
    if (!target) throw new DomainError("address_not_found", "Adresse nicht gefunden.");
    await tx.update(addresses).set({ isDefault: false }).where(and(eq(addresses.userId, uid), ne(addresses.id, aid)));
    await tx.update(addresses).set({ isDefault: true }).where(eq(addresses.id, aid));
  });
}
