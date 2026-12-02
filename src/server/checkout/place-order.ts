import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/db";
import { carts, discountCodes, orderItems, orders, type AddressSnapshot } from "@/db/schema";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { netFromGross, roundHalfUp } from "@/lib/money";
import { hashToken, randomToken } from "@/server/auth";
import { reserveStock } from "@/server/catalog";
import {
  DomainError,
  type CheckoutInput,
  type CheckoutQuote,
  type CustomerType,
  type ShippingOption,
  type TaxCalculationResult,
  type TaxLineInput,
} from "@/server/contracts";
import { enqueueJob } from "@/server/jobs";
import { cancelUnpaidOrder, nextNumber } from "@/server/orders";
import { getSettings } from "@/server/settings";
import { calculateTax, isValidCodiceFiscale, validateVatNumber } from "@/server/tax";
import { findCartByToken, loadCartState, toCartView, type CartState } from "./cart";
import { findShippingOptions, normalizeCountry } from "./shipping";

/** Referenz der Versandzeile in der Steuerberechnung. */
export const SHIPPING_TAX_REF = "shipping";
/** Stripe verarbeitet keine Betraege unter 0,50 EUR. */
export const MIN_ORDER_TOTAL_CENTS = 50;

const emptyToNull = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const countrySchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(z.string().regex(/^[A-Z]{2}$/));

const addressSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    company: emptyToNull(200),
    line1: z.string().trim().min(1).max(200),
    line2: emptyToNull(200),
    postalCode: z.string().trim().min(1).max(20),
    city: z.string().trim().min(1).max(120),
    province: emptyToNull(60),
    country: countrySchema,
    phone: emptyToNull(40),
  })
  .superRefine((a, ctx) => {
    // Italien: CAP fuenfstellig, Provinzkuerzel zweistellig (Pflichtangaben der FatturaPA).
    if (a.country !== "IT") return;
    if (!/^\d{5}$/.test(a.postalCode)) ctx.addIssue({ code: "custom", path: ["postalCode"], message: "CAP muss 5 Ziffern haben" });
    if (!a.province || !/^[A-Za-z]{2}$/.test(a.province)) {
      ctx.addIssue({ code: "custom", path: ["province"], message: "Provinzkuerzel (2 Buchstaben) erforderlich" });
    }
  })
  .transform((a): AddressSnapshot => ({ ...a, province: a.country === "IT" && a.province ? a.province.toUpperCase() : a.province }));

/** Stornogrund der aelteren unbezahlten Bestellung, wenn derselbe Warenkorb erneut abgesendet wird. */
const SUPERSEDED_REASON = "superseded";

const checkoutSchema = z.object({
  cartToken: z.string().min(16).max(256),
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  locale: z.enum(SUPPORTED_LOCALES),
  userId: z.uuid().nullish().transform((v) => v ?? null),
  customerType: z.enum(["b2c", "b2b"]),
  vatNumber: emptyToNull(20).transform((v) => (v ? v.toUpperCase().replace(/[\s.\-]/g, "") : null)),
  codiceFiscale: emptyToNull(20)
    .transform((v) => (v ? v.toUpperCase().replace(/\s/g, "") : null))
    // Aufbau und Pruefzeichen (16-stellig) bzw. Pruefziffer (11-stellig) ueber das Steuermodul.
    .refine((v) => v === null || isValidCodiceFiscale(v), "Codice fiscale ungueltig"),
  sdiCode: emptyToNull(10)
    .transform((v) => (v ? v.toUpperCase() : null))
    .refine((v) => v === null || /^[A-Z0-9]{7}$/.test(v), "Codice destinatario muss 7 Zeichen haben"),
  pec: emptyToNull(254)
    .transform((v) => (v ? v.toLowerCase() : null))
    .refine((v) => v === null || z.email().safeParse(v).success, "PEC-Adresse ungueltig"),
  invoiceRequested: z.boolean().optional().default(false),
  billingAddress: addressSchema,
  shippingAddress: addressSchema,
  shippingRateId: z.uuid(),
  customerNote: emptyToNull(1000),
  termsAccepted: z.literal(true),
});

type ValidCheckout = z.infer<typeof checkoutSchema>;

const quoteSchema = z.object({
  cartToken: z.string().min(16).max(256),
  locale: z.enum(SUPPORTED_LOCALES),
  shipToCountry: countrySchema,
  shippingRateId: z.uuid().nullish().transform((v) => v ?? null),
  customerType: z.enum(["b2c", "b2b"]),
  vatNumber: emptyToNull(20).transform((v) => (v ? v.toUpperCase().replace(/[\s.\-]/g, "") : null)),
  billingCountry: countrySchema.nullish().transform((v) => v ?? null),
});

function validationError(error: z.ZodError): DomainError {
  return new DomainError("validation_failed", "Eingaben unvollstaendig oder ungueltig", {
    issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
  });
}

/** Ergaenzt das Laenderpraefix, falls nur die nationale Nummer angegeben wurde (Griechenland: "EL"). */
function withCountryPrefix(vatNumber: string, country: string): string {
  if (/^[A-Z]{2}/.test(vatNumber)) return vatNumber;
  return `${country === "GR" ? "EL" : country}${vatNumber}`;
}

/**
 * USt-IdNr. fuer die Steuerberechnung: nur bei Geschaeftskunden, ein fehlendes Laenderpraefix wird aus dem
 * Rechnungsland ergaenzt. Vorschau und Bestellung nutzen dieselbe Quelle, damit beide zum selben Ergebnis kommen.
 */
function resolveVatNumber(customerType: CustomerType, vatNumber: string | null, billingCountry: string): string | null {
  if (customerType !== "b2b" || !vatNumber) return null;
  return withCountryPrefix(vatNumber, normalizeCountry(billingCountry));
}

/** Steuerzeilen: Positionen nach Rabatt; Versand folgt der Steuerklasse der Position mit dem hoechsten Betrag. */
export function buildTaxLines(state: CartState, shipping: ShippingOption | null): TaxLineInput[] {
  const lines: TaxLineInput[] = state.orderable.map((l) => ({
    ref: l.variantId,
    vatClass: l.vatClass,
    amountCents: l.lineTotalCents - (state.allocations.get(l.variantId) ?? 0),
  }));
  if (shipping && shipping.priceCents > 0) {
    let top: TaxLineInput | undefined;
    for (const l of lines) if (!top || l.amountCents > top.amountCents) top = l;
    lines.push({ ref: SHIPPING_TAX_REF, vatClass: top?.vatClass ?? "standard", amountCents: shipping.priceCents });
  }
  return lines;
}

async function shippingOptionsFor(db: DbOrTx, state: CartState, country: string, shipToCountries: string[]): Promise<ShippingOption[]> {
  if (state.orderable.length === 0 || !shipToCountries.includes(country)) return [];
  return findShippingOptions(db, {
    country,
    weightGrams: state.weightGrams,
    subtotalAfterDiscountCents: state.subtotalCents - (state.discount?.cents ?? 0),
  });
}

export async function listShippingOptions(cartToken: string, country: string): Promise<ShippingOption[]> {
  const parsedCountry = countrySchema.safeParse(country);
  if (!parsedCountry.success) throw new DomainError("validation_failed", "Ungueltiges Land", { field: "country" });
  const settings = await getSettings();
  const db = await getDb();
  const cart = await findCartByToken(db, cartToken);
  if (!cart) throw new DomainError("cart_not_found", "Warenkorb nicht gefunden");
  const state = await loadCartState(db, cart, settings.shop.defaultLocale, settings.shop.defaultLocale);
  return shippingOptionsFor(db, state, parsedCountry.data, settings.shop.shipToCountries);
}

/* VIES-Ergebnisse fuer die Vorschau kurz zwischenspeichern (nur eindeutige Antworten). */
const VIES_CACHE_TTL_MS = 10 * 60 * 1000;
const viesCache = new Map<string, { valid: boolean; at: number }>();

async function isVatNumberValid(vatNumber: string, useCache: boolean): Promise<boolean> {
  const cached = viesCache.get(vatNumber);
  if (useCache && cached && Date.now() - cached.at < VIES_CACHE_TTL_MS) return cached.valid;
  let valid: boolean | null;
  try {
    valid = (await validateVatNumber(vatNumber)).valid;
  } catch {
    // Dienst nicht erreichbar: wie "nicht validiert" behandeln.
    valid = null;
  }
  if (valid !== null) {
    if (viesCache.size > 500) viesCache.clear();
    viesCache.set(vatNumber, { valid, at: Date.now() });
  }
  return valid === true;
}

export async function quoteCheckout(input: {
  cartToken: string;
  locale: CheckoutInput["locale"];
  shipToCountry: string;
  shippingRateId?: string | null;
  customerType: CustomerType;
  vatNumber?: string | null;
  /**
   * Rechnungsland fuer das Laenderpraefix einer USt-IdNr. ohne Praefix (wie bei placeOrder). Ohne Angabe gilt
   * das Lieferland; die Kasse sollte das Rechnungsland mitgeben, sobald der Kunde es eingegeben hat.
   */
  billingCountry?: string | null;
}): Promise<CheckoutQuote> {
  const parsed = quoteSchema.safeParse(input);
  if (!parsed.success) throw validationError(parsed.error);
  const data = parsed.data;
  const settings = await getSettings();
  const db = await getDb();
  const cart = await findCartByToken(db, data.cartToken);
  if (!cart) throw new DomainError("cart_not_found", "Warenkorb nicht gefunden");

  const state = await loadCartState(db, cart, data.locale, settings.shop.defaultLocale);
  const shippingOptions = await shippingOptionsFor(db, state, data.shipToCountry, settings.shop.shipToCountries);
  const selectedShipping = data.shippingRateId ? (shippingOptions.find((o) => o.rateId === data.shippingRateId) ?? null) : null;

  let tax: TaxCalculationResult | null = null;
  if (state.orderable.length > 0) {
    const vatNumber = resolveVatNumber(data.customerType, data.vatNumber, data.billingCountry ?? data.shipToCountry);
    tax = await calculateTax({
      lines: buildTaxLines(state, selectedShipping),
      shipToCountry: data.shipToCountry,
      customerType: data.customerType,
      vatNumber,
      vatNumberValidated: vatNumber ? await isVatNumberValid(vatNumber, true) : false,
    });
  }
  return {
    cart: toCartView(state),
    shippingOptions,
    selectedShipping,
    tax,
    totalCents: tax && selectedShipping ? tax.grossCents : null,
  };
}

/** Alles, was den Preis bestimmt; aendert sich davon etwas zwischen Berechnung und Transaktion, wird neu gerechnet. */
function fingerprint(state: CartState, shipping: ShippingOption): string {
  return JSON.stringify({
    lines: state.lines.map((l) => [l.variantId, l.quantity, l.unitPriceCents, l.vatClass, l.available]),
    discount: state.discount ? [state.discount.code, state.discount.cents] : null,
    shipping: [shipping.rateId, shipping.priceCents],
  });
}

function assertOrderable(state: CartState): void {
  if (state.lines.length === 0) throw new DomainError("cart_empty", "Der Warenkorb ist leer");
  const unavailable = state.lines.filter((l) => !l.available).map((l) => l.variantId);
  if (unavailable.length > 0) {
    throw new DomainError("cart_item_unavailable", "Mindestens eine Position ist nicht mehr verfuegbar", { variantIds: unavailable });
  }
}

function assertBusinessRules(data: ValidCheckout, shipToCountries: string[]): void {
  if (!shipToCountries.includes(data.shippingAddress.country)) {
    throw new DomainError("country_not_supported", "In dieses Land wird nicht geliefert", { country: data.shippingAddress.country });
  }
  if (data.customerType === "b2b") {
    if (!data.vatNumber) throw new DomainError("vat_number_required", "USt-IdNr. ist fuer Geschaeftskunden erforderlich");
    if (!/^(?:[A-Z]{2})?[A-Z0-9+*]{2,12}$/.test(data.vatNumber)) {
      throw new DomainError("vat_number_invalid", "USt-IdNr. hat ein ungueltiges Format");
    }
    // Italienische Geschaeftskunden: elektronische Rechnung braucht Codice destinatario oder PEC.
    if (data.billingAddress.country === "IT" && !data.sdiCode && !data.pec) {
      throw new DomainError("sdi_or_pec_required", "Codice destinatario (SdI) oder PEC erforderlich");
    }
  } else if (data.invoiceRequested && data.billingAddress.country === "IT" && !data.codiceFiscale) {
    throw new DomainError("codice_fiscale_required", "Codice fiscale ist fuer die Rechnung erforderlich");
  }
}

export async function placeOrder(input: CheckoutInput): Promise<{ orderId: string; orderNumber: string; accessToken: string }> {
  if ((input as { termsAccepted?: unknown } | null | undefined)?.termsAccepted !== true) {
    throw new DomainError("terms_required", "AGB und Widerrufsbelehrung muessen akzeptiert werden");
  }
  const parsed = checkoutSchema.safeParse(input);
  if (!parsed.success) throw validationError(parsed.error);
  const data = parsed.data;

  // Not-Aus "Verkaeufe" (Control Center): keine neue Bestellung, bevor irgendetwas veraendert wird
  // (auch keine Stornierung einer aelteren unbezahlten Bestellung desselben Warenkorbs). Wirft "sales_paused".
  // Direkt aus gate.ts (wie suppliers/purchase-orders): ohne die Job-Registrierung des Control-Center-Index.
  const { assertSalesOpen } = await import("@/server/control/gate");
  await assertSalesOpen();

  const settings = await getSettings();
  assertBusinessRules(data, settings.shop.shipToCountries);
  const shipToCountry = normalizeCountry(data.shippingAddress.country);

  const vatNumber = resolveVatNumber(data.customerType, data.vatNumber, data.billingAddress.country);
  // VIES: nur ein ausdrueckliches "gueltig" zaehlt; nicht erreichbar oder ungueltig = kein Reverse Charge.
  const vatNumberValidated = vatNumber ? await isVatNumberValid(vatNumber, false) : false;

  const db = await getDb();
  const MAX_ATTEMPTS = 3;
  for (let attempt = 1; ; attempt++) {
    // Phase 1 (ohne Transaktion): Preise aus der Datenbank lesen und Steuer berechnen.
    const cart = await findCartByToken(db, data.cartToken);
    if (!cart) throw new DomainError("cart_not_found", "Warenkorb nicht gefunden");

    // Doppeltes Absenden: eine noch unbezahlte Bestellung desselben Warenkorbs wird ersetzt (storniert, Bestand
    // freigegeben, Stripe-Session geschlossen), damit nie zwei Reservierungen fuer denselben Warenkorb bestehen.
    // Ist die aeltere Bestellung bereits bezahlt, wirft cancelUnpaidOrder "checkout_already_completed".
    const superseded = await db
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.cartId, cart.id), eq(orders.status, "pending_payment")));
    for (const old of superseded) await cancelUnpaidOrder(old.id, SUPERSEDED_REASON);

    const now = new Date();
    const state = await loadCartState(db, cart, data.locale, settings.shop.defaultLocale, now);
    assertOrderable(state);
    const options = await shippingOptionsFor(db, state, shipToCountry, settings.shop.shipToCountries);
    const shipping = options.find((o) => o.rateId === data.shippingRateId);
    if (!shipping) throw new DomainError("shipping_rate_invalid", "Versandart ist fuer diese Bestellung nicht verfuegbar");

    const tax = await calculateTax({
      lines: buildTaxLines(state, shipping),
      shipToCountry,
      customerType: data.customerType,
      vatNumber,
      vatNumberValidated,
      at: now,
    });
    if (tax.netCents + tax.vatCents !== tax.grossCents) throw new Error("Steuerergebnis ist inkonsistent (netto + Steuer != brutto)");
    if (tax.grossCents < MIN_ORDER_TOTAL_CENTS) {
      throw new DomainError("order_total_too_low", "Bestellwert unter dem zahlbaren Mindestbetrag", { totalCents: tax.grossCents });
    }
    const expected = fingerprint(state, shipping);

    try {
      // Phase 2: eine Transaktion fuer Pruefung, Bestandsreservierung, Nummer, Bestellung, Job.
      return await db.transaction(async (tx) => {
        const locked = (await tx.select().from(carts).where(eq(carts.id, cart.id)).for("update"))[0];
        if (!locked) throw new DomainError("cart_not_found", "Warenkorb nicht gefunden");
        const fresh = await loadCartState(tx, locked, data.locale, settings.shop.defaultLocale, now);
        assertOrderable(fresh);
        const freshShipping = (await shippingOptionsFor(tx, fresh, shipToCountry, settings.shop.shipToCountries)).find(
          (o) => o.rateId === data.shippingRateId,
        );
        if (!freshShipping || fingerprint(fresh, freshShipping) !== expected) {
          throw new DomainError("cart_changed", "Warenkorb oder Preise haben sich geaendert");
        }
        // Zwischen Vorpruefung und Sperre kann ein paralleler Aufruf dieselbe Bestellung angelegt haben.
        const stillPending = await tx
          .select({ id: orders.id })
          .from(orders)
          .where(and(eq(orders.cartId, locked.id), eq(orders.status, "pending_payment")))
          .limit(1);
        if (stillPending.length > 0) throw new DomainError("cart_changed", "Fuer diesen Warenkorb wurde parallel eine Bestellung angelegt");

        if (fresh.discount) {
          // Kontingent (maxUses) unter Zeilensperre reservieren: eingeloeste Codes plus offene, noch unbezahlte
          // Bestellungen mit diesem Code duerfen das Kontingent nicht ueberschreiten.
          const code = (
            await tx
              .select({ maxUses: discountCodes.maxUses, usedCount: discountCodes.usedCount })
              .from(discountCodes)
              .where(sql`upper(${discountCodes.code}) = ${fresh.discount.code.toUpperCase()}`)
              .for("update")
          )[0];
          if (code && code.maxUses !== null) {
            const pending = (
              await tx
                .select({ n: sql<number>`count(*)::int` })
                .from(orders)
                .where(and(eq(orders.status, "pending_payment"), sql`${orders.cartId} is distinct from ${locked.id}`, sql`upper(${orders.discountCode}) = ${fresh.discount.code.toUpperCase()}`))
            )[0];
            if (code.usedCount + (pending?.n ?? 0) >= code.maxUses) {
              throw new DomainError("discount_exhausted", "Rabattcode ist ausgeschoepft", { code: fresh.discount.code });
            }
          }
        }

        await reserveStock(
          tx,
          fresh.orderable.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
        );
        const orderNumber = await nextNumber(tx, "order");
        const accessToken = randomToken(32);

        const taxLine = (ref: string) => tax.lines.find((l) => l.ref === ref);
        const shippingNetCents = taxLine(SHIPPING_TAX_REF)?.netCents ?? 0;
        const itemRows = fresh.orderable.map((l) => {
          const t = taxLine(l.variantId);
          if (!t) throw new Error(`Steuerergebnis ohne Zeile fuer Variante ${l.variantId}`);
          const discountCents = fresh.allocations.get(l.variantId) ?? 0;
          const discounted = l.lineTotalCents - discountCents;
          // Nettoanteil des Rabatts im selben Verhaeltnis wie die Position selbst.
          const discountNetCents =
            discountCents === 0
              ? 0
              : discounted > 0
                ? roundHalfUp((t.netCents * discountCents) / discounted)
                : settings.tax.pricesIncludeVat
                  ? netFromGross(discountCents, t.rateBp)
                  : discountCents;
          return { line: l, tax: t, discountNetCents };
        });
        const discountNetCents = itemRows.reduce((sum, r) => sum + r.discountNetCents, 0);

        const inserted = await tx
          .insert(orders)
          .values({
            number: orderNumber,
            userId: data.userId,
            email: data.email,
            status: "pending_payment",
            locale: data.locale,
            currency: "EUR",
            customerType: data.customerType,
            vatNumber,
            vatNumberValidated,
            codiceFiscale: data.codiceFiscale,
            sdiCode: data.sdiCode,
            pec: data.pec,
            invoiceRequested: data.invoiceRequested,
            billingAddress: data.billingAddress,
            shippingAddress: data.shippingAddress,
            shippingRateId: freshShipping.rateId,
            shippingMethodName: freshShipping.name,
            discountCode: fresh.discount?.code ?? null,
            cartId: locked.id,
            // total = itemsNet + shippingNet - discountNet + tax
            itemsNetCents: tax.netCents - shippingNetCents + discountNetCents,
            shippingNetCents,
            discountNetCents,
            taxCents: tax.vatCents,
            totalCents: tax.grossCents,
            taxCountry: tax.taxCountry,
            taxRegime: tax.regime,
            taxTreatment: tax.treatment,
            taxBreakdown: tax.breakdown,
            accessTokenHash: hashToken(accessToken),
            customerNote: data.customerNote,
            termsAcceptedAt: now,
          })
          .returning({ id: orders.id });
        const orderId = inserted[0]?.id;
        if (!orderId) throw new Error("Bestellung konnte nicht angelegt werden");

        await tx.insert(orderItems).values(
          itemRows.map(({ line, tax: t }, position) => ({
            orderId,
            position,
            productId: line.productId,
            variantId: line.variantId,
            supplierId: line.supplierId,
            sku: line.sku,
            supplierSku: line.supplierSku,
            name: line.name,
            variantTitle: line.variantTitle,
            quantity: line.quantity,
            unitNetCents: roundHalfUp(t.netCents / line.quantity),
            unitGrossCents: roundHalfUp(t.grossCents / line.quantity),
            vatRateBp: t.rateBp,
            netCents: t.netCents,
            vatCents: t.vatCents,
            grossCents: t.grossCents,
            unitCostCents: line.unitCostCents,
            weightGrams: line.unitWeightGrams,
          })),
        );

        // Warenkorb dem Konto zuordnen, damit er nach der Zahlung geleert werden kann.
        if (data.userId && locked.userId !== data.userId) {
          await tx.update(carts).set({ userId: data.userId }).where(eq(carts.id, locked.id));
        }

        await enqueueJob(
          "orders.cancel_unpaid",
          { orderId },
          {
            runAt: new Date(now.getTime() + settings.shop.unpaidOrderTimeoutMinutes * 60_000),
            dedupeKey: `orders.cancel_unpaid:${orderId}`,
            tx,
          },
        );
        return { orderId, orderNumber, accessToken };
      });
    } catch (error) {
      if (error instanceof DomainError && error.code === "cart_changed" && attempt < MAX_ATTEMPTS) continue;
      throw error;
    }
  }
}
