import "server-only";
import { asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { discountCodes, shippingRates } from "@/db/schema";
import { DomainError } from "@/server/contracts";
import { normalizeDiscountCode } from "./discounts";

export type ShippingRateRow = typeof shippingRates.$inferSelect;
export type DiscountCodeAdminRow = typeof discountCodes.$inferSelect;

function validationError(error: z.ZodError): DomainError {
  return new DomainError("validation_failed", "Eingaben unvollstaendig oder ungueltig", {
    issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
  });
}

const idSchema = z.uuid();
function parseId(id: string): string {
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) throw new DomainError("validation_failed", "Ungueltige ID", { field: "id" });
  return parsed.data;
}

/* ------------------------------------------------------------------ */
/* Versandtarife                                                       */
/* ------------------------------------------------------------------ */

const shippingRateFields = {
  name: z.string().trim().min(1).max(120),
  countries: z
    .array(
      z
        .string()
        .trim()
        .transform((v) => v.toUpperCase())
        .pipe(z.string().regex(/^[A-Z]{2}$/)),
    )
    .min(1)
    .transform((list) => [...new Set(list)]),
  minWeightGrams: z.number().int().min(0),
  maxWeightGrams: z.number().int().min(0).nullable(),
  priceCents: z.number().int().min(0),
  freeAboveCents: z.number().int().min(0).nullable(),
  deliveryDaysMin: z.number().int().min(0).max(365),
  deliveryDaysMax: z.number().int().min(0).max(365),
  active: z.boolean(),
};

const shippingRateCreateSchema = z.object({
  ...shippingRateFields,
  minWeightGrams: shippingRateFields.minWeightGrams.default(0),
  maxWeightGrams: shippingRateFields.maxWeightGrams.default(null),
  freeAboveCents: shippingRateFields.freeAboveCents.default(null),
  deliveryDaysMin: shippingRateFields.deliveryDaysMin.default(3),
  deliveryDaysMax: shippingRateFields.deliveryDaysMax.default(7),
  active: shippingRateFields.active.default(true),
});
const shippingRatePatchSchema = z.object(shippingRateFields).partial();

export type ShippingRateInput = z.input<typeof shippingRateCreateSchema>;
export type ShippingRatePatch = z.input<typeof shippingRatePatchSchema>;

function assertShippingRateConsistent(r: {
  minWeightGrams: number;
  maxWeightGrams: number | null;
  deliveryDaysMin: number;
  deliveryDaysMax: number;
}): void {
  if (r.maxWeightGrams !== null && r.maxWeightGrams < r.minWeightGrams) {
    throw new DomainError("validation_failed", "Hoechstgewicht liegt unter dem Mindestgewicht", { field: "maxWeightGrams" });
  }
  if (r.deliveryDaysMax < r.deliveryDaysMin) {
    throw new DomainError("validation_failed", "Lieferzeit: Maximum liegt unter dem Minimum", { field: "deliveryDaysMax" });
  }
}

export async function listShippingRates(): Promise<ShippingRateRow[]> {
  const db = await getDb();
  return db.select().from(shippingRates).orderBy(asc(shippingRates.name), asc(shippingRates.minWeightGrams));
}

export async function createShippingRate(input: ShippingRateInput): Promise<ShippingRateRow> {
  const parsed = shippingRateCreateSchema.safeParse(input);
  if (!parsed.success) throw validationError(parsed.error);
  assertShippingRateConsistent(parsed.data);
  const db = await getDb();
  const rows = await db.insert(shippingRates).values(parsed.data).returning();
  const row = rows[0];
  if (!row) throw new Error("Versandtarif konnte nicht angelegt werden");
  return row;
}

export async function updateShippingRate(id: string, patch: ShippingRatePatch): Promise<ShippingRateRow> {
  const rateId = parseId(id);
  const parsed = shippingRatePatchSchema.safeParse(patch);
  if (!parsed.success) throw validationError(parsed.error);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const current = (await tx.select().from(shippingRates).where(eq(shippingRates.id, rateId)).for("update"))[0];
    if (!current) throw new DomainError("shipping_rate_not_found", "Versandtarif nicht gefunden");
    const next = { ...current, ...parsed.data };
    assertShippingRateConsistent(next);
    const rows = await tx
      .update(shippingRates)
      .set({
        name: next.name,
        countries: next.countries,
        minWeightGrams: next.minWeightGrams,
        maxWeightGrams: next.maxWeightGrams,
        priceCents: next.priceCents,
        freeAboveCents: next.freeAboveCents,
        deliveryDaysMin: next.deliveryDaysMin,
        deliveryDaysMax: next.deliveryDaysMax,
        active: next.active,
      })
      .where(eq(shippingRates.id, rateId))
      .returning();
    return rows[0] ?? current;
  });
}

/** Loescht den Tarif. Bestehende Bestellungen behalten Name und Preis als Snapshot. */
export async function deleteShippingRate(id: string): Promise<void> {
  const rateId = parseId(id);
  const db = await getDb();
  const rows = await db.delete(shippingRates).where(eq(shippingRates.id, rateId)).returning({ id: shippingRates.id });
  if (rows.length === 0) throw new DomainError("shipping_rate_not_found", "Versandtarif nicht gefunden");
}

/* ------------------------------------------------------------------ */
/* Rabattcodes                                                         */
/* ------------------------------------------------------------------ */

const discountFields = {
  code: z
    .string()
    .transform((v) => normalizeDiscountCode(v))
    .pipe(z.string().regex(/^[A-Z0-9_-]{3,40}$/, "Code: 3-40 Zeichen aus A-Z, 0-9, _ und -")),
  type: z.enum(["percent", "fixed"]),
  /** percent: Basispunkte (1..10000); fixed: Cent. */
  value: z.number().int().min(1),
  minOrderCents: z.number().int().min(0),
  startsAt: z.date().nullable(),
  endsAt: z.date().nullable(),
  maxUses: z.number().int().min(1).nullable(),
  active: z.boolean(),
};

const discountCreateSchema = z.object({
  ...discountFields,
  minOrderCents: discountFields.minOrderCents.default(0),
  startsAt: discountFields.startsAt.default(null),
  endsAt: discountFields.endsAt.default(null),
  maxUses: discountFields.maxUses.default(null),
  active: discountFields.active.default(true),
});
const discountPatchSchema = z.object(discountFields).partial();

export type DiscountCodeInput = z.input<typeof discountCreateSchema>;
export type DiscountCodePatch = z.input<typeof discountPatchSchema>;

function assertDiscountConsistent(d: { type: "percent" | "fixed"; value: number; startsAt: Date | null; endsAt: Date | null }): void {
  if (d.type === "percent" && d.value > 10000) {
    throw new DomainError("validation_failed", "Prozentrabatt hoechstens 100 % (10000 Basispunkte)", { field: "value" });
  }
  if (d.startsAt && d.endsAt && d.endsAt.getTime() <= d.startsAt.getTime()) {
    throw new DomainError("validation_failed", "Ende liegt nicht nach dem Beginn", { field: "endsAt" });
  }
}

export async function listDiscountCodes(): Promise<DiscountCodeAdminRow[]> {
  const db = await getDb();
  return db.select().from(discountCodes).orderBy(desc(discountCodes.createdAt), asc(discountCodes.code));
}

export async function createDiscountCode(input: DiscountCodeInput): Promise<DiscountCodeAdminRow> {
  const parsed = discountCreateSchema.safeParse(input);
  if (!parsed.success) throw validationError(parsed.error);
  assertDiscountConsistent(parsed.data);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const clash = await tx
      .select({ id: discountCodes.id })
      .from(discountCodes)
      .where(sql`upper(${discountCodes.code}) = ${parsed.data.code}`)
      .limit(1);
    if (clash.length > 0) throw new DomainError("discount_code_exists", "Rabattcode existiert bereits", { code: parsed.data.code });
    const rows = await tx.insert(discountCodes).values(parsed.data).returning();
    const row = rows[0];
    if (!row) throw new Error("Rabattcode konnte nicht angelegt werden");
    return row;
  });
}

export async function updateDiscountCode(id: string, patch: DiscountCodePatch): Promise<DiscountCodeAdminRow> {
  const codeId = parseId(id);
  const parsed = discountPatchSchema.safeParse(patch);
  if (!parsed.success) throw validationError(parsed.error);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const current = (await tx.select().from(discountCodes).where(eq(discountCodes.id, codeId)).for("update"))[0];
    if (!current) throw new DomainError("discount_code_not_found", "Rabattcode nicht gefunden");
    const next = { ...current, ...parsed.data };
    assertDiscountConsistent(next);
    if (next.code !== current.code) {
      const clash = await tx
        .select({ id: discountCodes.id })
        .from(discountCodes)
        .where(sql`upper(${discountCodes.code}) = ${next.code} and ${discountCodes.id} <> ${codeId}`)
        .limit(1);
      if (clash.length > 0) throw new DomainError("discount_code_exists", "Rabattcode existiert bereits", { code: next.code });
    }
    const rows = await tx
      .update(discountCodes)
      .set({
        code: next.code,
        type: next.type,
        value: next.value,
        minOrderCents: next.minOrderCents,
        startsAt: next.startsAt,
        endsAt: next.endsAt,
        maxUses: next.maxUses,
        active: next.active,
      })
      .where(eq(discountCodes.id, codeId))
      .returning();
    return rows[0] ?? current;
  });
}

/** Loescht den Code. Bestellungen behalten den verwendeten Code als Text. */
export async function deleteDiscountCode(id: string): Promise<void> {
  const codeId = parseId(id);
  const db = await getDb();
  const rows = await db.delete(discountCodes).where(eq(discountCodes.id, codeId)).returning({ id: discountCodes.id });
  if (rows.length === 0) throw new DomainError("discount_code_not_found", "Rabattcode nicht gefunden");
}
