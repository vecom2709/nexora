import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx, type Tx } from "@/db";
import {
  invoiceCounters,
  invoices,
  orderItems,
  orders,
  refunds,
  settings as settingsTable,
  type InvoiceCustomerSnapshot,
  type InvoiceLine,
  type TaxBreakdownLine,
} from "@/db/schema";
import { netFromGross, vatOnNet } from "@/lib/money";
import { DomainError, type AccountingModule, type TaxRegime } from "@/server/contracts";
import { getSettings, shopSettingsSchema, type ShopSettings } from "@/server/settings";
import { buildFatturapaXml } from "./fatturapa";
import { recordLedgerEntry } from "./ledger";
import {
  allocateProportional,
  bpToPercent,
  breakdownFromLines,
  naturaFor,
  parseInput,
  regimeFiscaleFor,
  romeDate,
  romeYear,
  sellerSnapshotSchema,
  uuidSchema,
  type SellerSnapshot,
} from "./shared";
import { LINE_LABELS, buildLegalNotes, documentLocale } from "./texts";

type InvoiceRow = typeof invoices.$inferSelect;
type OrderRow = typeof orders.$inferSelect;
type OrderItemRow = typeof orderItems.$inferSelect;
type DocumentType = "invoice" | "credit_note" | "receipt";

/** Imposta di bollo: 2,00 EUR auf Dokumente ohne IVA ueber 77,47 EUR. */
export const BOLLO_CENTS = 200;
export const BOLLO_THRESHOLD_CENTS = 7747;

const SETTINGS_KEY = "shop";

/* ------------------------------------------------------------------ */
/* Bausteine                                                           */
/* ------------------------------------------------------------------ */

/** Naechste Nummer der Serie im Jahr - luecklos, weil Zaehler und Dokument in derselben Transaktion stehen. */
export async function nextDocumentNumber(tx: DbOrTx, series: string, year: number): Promise<{ number: number; fullNumber: string }> {
  const [row] = await tx
    .insert(invoiceCounters)
    .values({ series, year, lastNumber: 1 })
    .onConflictDoUpdate({
      target: [invoiceCounters.series, invoiceCounters.year],
      set: { lastNumber: sql`${invoiceCounters.lastNumber} + 1` },
    })
    .returning({ lastNumber: invoiceCounters.lastNumber });
  if (!row) throw new DomainError("invoice_counter_failed", "Nummernkreis konnte nicht fortgeschrieben werden", { series, year });
  return { number: row.lastNumber, fullNumber: `${series} ${year}/${String(row.lastNumber).padStart(6, "0")}` };
}

/**
 * Erhoeht settings.tax.fatturapaProgressive in der laufenden Transaktion (Zeilensperre),
 * damit jeder Dateiname genau einmal vergeben wird.
 */
async function nextFatturapaProgressive(tx: Tx): Promise<number> {
  await tx
    .insert(settingsTable)
    .values({ key: SETTINGS_KEY, value: shopSettingsSchema.parse({}) })
    .onConflictDoNothing({ target: settingsTable.key });
  const [row] = await tx.select().from(settingsTable).where(eq(settingsTable.key, SETTINGS_KEY)).for("update");
  const current = shopSettingsSchema.parse(row?.value ?? {});
  const next = current.tax.fatturapaProgressive + 1;
  const value: ShopSettings = { ...current, tax: { ...current.tax, fatturapaProgressive: next } };
  await tx.update(settingsTable).set({ value, updatedAt: new Date() }).where(eq(settingsTable.key, SETTINGS_KEY));
  return next;
}

export function buildSellerSnapshot(settings: ShopSettings, regime: TaxRegime): SellerSnapshot {
  const c = settings.company;
  return {
    shopName: settings.shop.name,
    legalName: c.legalName.trim(),
    vatNumber: c.vatNumber.trim().replace(/^IT/i, "").replace(/\s+/g, ""),
    codiceFiscale: c.codiceFiscale.trim().toUpperCase(),
    address: {
      line1: c.address.line1.trim(),
      postalCode: c.address.postalCode.trim(),
      city: c.address.city.trim(),
      province: c.address.province.trim().toUpperCase(),
      country: c.address.country.toUpperCase(),
    },
    pec: c.pec.trim(),
    email: c.email.trim(),
    phone: c.phone.trim(),
    reaNumber: c.reaNumber.trim(),
    iban: c.iban.trim(),
    regime,
    regimeFiscale: regimeFiscaleFor(regime),
  };
}

function buildCustomerSnapshot(order: OrderRow): InvoiceCustomerSnapshot {
  const billing = order.billingAddress;
  return {
    type: order.customerType,
    name: billing.name,
    company: billing.company ?? null,
    email: order.email,
    address: billing,
    vatNumber: order.vatNumber,
    codiceFiscale: order.codiceFiscale,
    sdiCode: order.sdiCode,
    pec: order.pec,
  };
}

/**
 * Dokumentzeilen aus den Bestellpositionen plus Versand. Der Rabatt ist bereits in den Positionen verteilt.
 * Die Versandzeile ergibt sich als Differenz zwischen der Steueraufstellung der Bestellung und den Positionen,
 * dadurch stimmen die Dokumentsummen centgenau mit der Bestellung ueberein.
 */
function buildOrderLines(order: OrderRow, items: OrderItemRow[], locale: ReturnType<typeof documentLocale>): InvoiceLine[] {
  const natura = naturaFor(order.taxTreatment);
  const labels = LINE_LABELS[locale];
  const lines: InvoiceLine[] = items.map((item) => ({
    description: item.variantTitle.trim().length > 0 ? `${item.name} - ${item.variantTitle}` : item.name,
    sku: item.sku,
    quantity: item.quantity,
    unitNetCents: item.unitNetCents,
    netCents: item.netCents,
    rateBp: item.vatRateBp,
    vatCents: item.vatCents,
    grossCents: item.grossCents,
    natura,
  }));

  const itemTotals = breakdownFromLines(lines);
  const orderBreakdown = order.taxBreakdown ?? [];
  const breakdownUsable =
    orderBreakdown.length > 0 &&
    orderBreakdown.reduce((sum, b) => sum + b.grossCents, 0) === order.totalCents &&
    orderBreakdown.every((b) => b.netCents + b.vatCents === b.grossCents);

  const residuals: TaxBreakdownLine[] = [];
  if (breakdownUsable) {
    const rates = new Set<number>([...orderBreakdown.map((b) => b.rateBp), ...itemTotals.map((b) => b.rateBp)]);
    for (const rateBp of [...rates].sort((a, b) => a - b)) {
      const target = orderBreakdown.filter((b) => b.rateBp === rateBp);
      const have = itemTotals.find((b) => b.rateBp === rateBp);
      const net = target.reduce((s, b) => s + b.netCents, 0) - (have?.netCents ?? 0);
      const vat = target.reduce((s, b) => s + b.vatCents, 0) - (have?.vatCents ?? 0);
      residuals.push({ rateBp, netCents: net, vatCents: vat, grossCents: net + vat });
    }
  } else {
    // Ohne verwertbare Steueraufstellung: Differenz aus den Bestellsummen.
    const itemGross = itemTotals.reduce((s, b) => s + b.grossCents, 0);
    const itemVat = itemTotals.reduce((s, b) => s + b.vatCents, 0);
    const gross = order.totalCents - itemGross;
    const vat = order.taxCents - itemVat;
    const net = gross - vat;
    let rateBp = 0;
    if (vat !== 0 && net !== 0) {
      // Satz der Position waehlen, der die Differenz am besten erklaert.
      let best = Number.POSITIVE_INFINITY;
      for (const group of itemTotals) {
        const deviation = Math.abs(vatOnNet(net, group.rateBp) - vat);
        if (deviation < best) {
          best = deviation;
          rateBp = group.rateBp;
        }
      }
    }
    residuals.push({ rateBp, netCents: net, vatCents: vat, grossCents: gross });
  }

  for (const residual of residuals) {
    if (residual.netCents === 0 && residual.vatCents === 0) continue;
    const tiny = Math.abs(residual.grossCents) <= 2 && order.shippingNetCents === 0;
    let description: string;
    if (tiny) description = labels.rounding;
    else if (residual.grossCents >= 0) {
      description = order.shippingMethodName ? `${labels.shipping} - ${order.shippingMethodName}` : labels.shipping;
    } else {
      description = order.discountCode ? `${labels.discount} - ${order.discountCode}` : labels.discount;
    }
    lines.push({
      description,
      sku: null,
      quantity: 1,
      unitNetCents: residual.netCents,
      netCents: residual.netCents,
      rateBp: residual.rateBp,
      vatCents: residual.vatCents,
      grossCents: residual.grossCents,
      natura,
    });
  }
  return lines;
}

async function findSalesDocument(db: DbOrTx, orderId: string): Promise<string | null> {
  const rows = await db
    .select({ id: invoices.id })
    .from(invoices)
    .where(and(eq(invoices.orderId, orderId), inArray(invoices.type, ["invoice", "receipt"])))
    .limit(1);
  return rows[0]?.id ?? null;
}

async function findCreditNote(db: DbOrTx, refundId: string): Promise<string | null> {
  const rows = await db
    .select({ id: invoices.id })
    .from(invoices)
    .where(and(eq(invoices.refundId, refundId), eq(invoices.type, "credit_note")))
    .limit(1);
  return rows[0]?.id ?? null;
}

type XmlAttempt = { xml: string | null; filename: string | null };

/**
 * Erzeugt das XML innerhalb der Transaktion. Fehlen Stammdaten, bleibt das Dokument ohne XML
 * (sdiStatus pending) und kann spaeter ueber regenerateFatturapaXml vervollstaendigt werden.
 */
async function tryBuildXml(
  tx: Tx,
  input: Omit<Parameters<typeof buildFatturapaXml>[0], "progressive">,
): Promise<XmlAttempt> {
  try {
    // Erst pruefen (ohne Zaehler zu verbrauchen), dann Progressivo ziehen.
    buildFatturapaXml({ ...input, progressive: 1 });
  } catch (error) {
    if (error instanceof DomainError) return { xml: null, filename: null };
    throw error;
  }
  const progressive = await nextFatturapaProgressive(tx);
  return buildFatturapaXml({ ...input, progressive });
}

/* ------------------------------------------------------------------ */
/* Verkaufsdokument                                                    */
/* ------------------------------------------------------------------ */

export const issueDocumentForOrder: AccountingModule["issueDocumentForOrder"] = async (orderId) => {
  const id = parseInput(uuidSchema, orderId);
  const db = await getDb();
  const existing = await findSalesDocument(db, id);
  if (existing) return { invoiceId: existing };

  // Einstellungen vor der Transaktion lesen (eine Verbindung, keine verschachtelten Zugriffe).
  const settings = await getSettings();

  return db.transaction(async (tx) => {
    // Zeilensperre auf der Bestellung serialisiert parallele Aufrufe fuer dieselbe Bestellung.
    const [order] = await tx.select().from(orders).where(eq(orders.id, id)).for("update");
    if (!order) throw new DomainError("order_not_found", "Bestellung nicht gefunden", { orderId: id });
    const again = await findSalesDocument(tx, id);
    if (again) return { invoiceId: again };
    if (!order.paidAt || order.status === "pending_payment") {
      throw new DomainError("order_not_paid", "Dokumente werden nur fuer bezahlte Bestellungen erstellt", { orderId: id, status: order.status });
    }

    // Reihenfolge der Bestellung (order_items.position); ctid ordnet aeltere Bestellungen ohne Position wie eingefuegt.
    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, id)).orderBy(asc(orderItems.position), sql`${orderItems}.ctid`);
    if (items.length === 0) throw new DomainError("order_has_no_items", "Bestellung ohne Positionen", { orderId: id });

    const type: DocumentType = order.customerType === "b2b" || order.invoiceRequested ? "invoice" : "receipt";
    const locale = documentLocale(order.locale);
    const issuedAt = new Date();
    const isoDate = romeDate(issuedAt);
    const year = romeYear(issuedAt);
    const series = type === "invoice" ? settings.tax.invoiceSeries : settings.tax.receiptSeries;

    const lines = buildOrderLines(order, items, locale);
    const taxBreakdown = breakdownFromLines(lines);
    const netCents = taxBreakdown.reduce((s, b) => s + b.netCents, 0);
    const taxCents = taxBreakdown.reduce((s, b) => s + b.vatCents, 0);
    const totalCents = taxBreakdown.reduce((s, b) => s + b.grossCents, 0);
    if (totalCents !== order.totalCents) {
      throw new DomainError("order_totals_inconsistent", "Positionssummen weichen von der Bestellsumme ab", {
        orderId: id,
        documentTotalCents: totalCents,
        orderTotalCents: order.totalCents,
      });
    }

    // Bollo: nur Rechnungen im regime forfettario ohne IVA ueber 77,47 EUR; wird dem Kunden nicht berechnet.
    const bolloCents =
      type === "invoice" && order.taxTreatment === "forfettario_no_vat" && totalCents > BOLLO_THRESHOLD_CENTS ? BOLLO_CENTS : 0;

    const seller = buildSellerSnapshot(settings, order.taxRegime);
    const customer = buildCustomerSnapshot(order);
    const noteContext = { type, treatment: order.taxTreatment, taxCountry: order.taxCountry, bolloCents, related: null };
    const legalNotes = buildLegalNotes(noteContext, locale);

    const { number, fullNumber } = await nextDocumentNumber(tx, series, year);

    let xml: XmlAttempt = { xml: null, filename: null };
    if (type === "invoice") {
      xml = await tryBuildXml(tx, {
        type: "invoice",
        fullNumber,
        isoDate,
        seller,
        customer,
        lines,
        taxBreakdown,
        totalCents,
        bolloCents,
        taxTreatment: order.taxTreatment,
        taxCountry: order.taxCountry,
        orderNumber: order.number,
        related: null,
        causali: buildLegalNotes(noteContext, "it"),
      });
    }

    const [created] = await tx
      .insert(invoices)
      .values({
        type,
        series,
        year,
        number,
        fullNumber,
        orderId: order.id,
        issuedAt,
        customer,
        seller,
        lines,
        taxBreakdown,
        netCents,
        taxCents,
        bolloCents,
        totalCents,
        currency: order.currency,
        taxRegime: order.taxRegime,
        taxCountry: order.taxCountry,
        taxTreatment: order.taxTreatment,
        legalNotes,
        locale,
        fatturapaXml: xml.xml,
        fatturapaFilename: xml.filename,
        sdiStatus: type === "invoice" ? "pending" : "not_required",
      })
      .returning({ id: invoices.id });
    if (!created) throw new DomainError("invoice_insert_failed", "Dokument konnte nicht gespeichert werden");

    // Umsatz je Steuersatz verbuchen (brutto, enthaltene IVA separat). Buchungsdatum ist der Zahlungseingang
    // (Kassenprinzip: Forfettario-Umsatz, OSS-Quartal, Corrispettivi), nicht die Ausstellung - die kann sich durch
    // Warteschlange/Retry in den naechsten Tag oder ins Folgejahr verschieben. Ausstellungsdatum und Jahresnummer des
    // Belegs bleiben "jetzt", damit die fortlaufende Nummerierung chronologisch bleibt. Ist der Zahlungsmonat bereits
    // gesperrt, scheitert die Ausstellung mit period_locked, statt die Buchung still in einen anderen Monat zu legen.
    const saleDate = order.paidAt;
    for (const group of taxBreakdown) {
      await recordLedgerEntry(
        {
          date: saleDate,
          type: "sale",
          description: `${fullNumber} - ${order.number} (${bpToPercent(group.rateBp, ",")} %)`,
          amountCents: group.grossCents,
          vatCents: group.vatCents,
          vatRateBp: group.rateBp,
          country: order.taxCountry,
          taxTreatment: order.taxTreatment,
          orderId: order.id,
          invoiceId: created.id,
          dedupeKey: `sale:${order.id}:${group.rateBp}`,
        },
        tx,
      );
    }
    return { invoiceId: created.id };
  });
};

/* ------------------------------------------------------------------ */
/* Gutschrift                                                          */
/* ------------------------------------------------------------------ */

type RatePart = { rateBp: number; netCents: number; vatCents: number; grossCents: number };

/**
 * Teilt den Erstattungsbetrag proportional auf die Steuersaetze des Ursprungsdokuments auf.
 * `remaining` = Ursprung abzueglich frueherer Gutschriften. Die Summe der Bruttoanteile ist exakt `amountCents`;
 * bei vollstaendiger Erstattung des Restbetrags werden Netto und IVA exakt uebernommen.
 */
export function allocateRefund(amountCents: number, origin: TaxBreakdownLine[], remaining: TaxBreakdownLine[]): RatePart[] {
  const remainingGross = remaining.reduce((s, b) => s + Math.max(0, b.grossCents), 0);
  if (amountCents === remainingGross && remaining.every((b) => b.grossCents >= 0)) {
    return remaining.filter((b) => b.grossCents !== 0 || b.netCents !== 0 || b.vatCents !== 0).map((b) => ({ ...b }));
  }
  const withinRemaining = amountCents < remainingGross;
  const base = withinRemaining ? remaining : origin;
  const shares = allocateProportional(
    amountCents,
    base.map((b) => b.grossCents),
  );
  const parts: RatePart[] = [];
  base.forEach((group, index) => {
    const gross = shares[index] ?? 0;
    if (gross === 0) return;
    let net = group.vatCents !== 0 && group.rateBp > 0 ? netFromGross(gross, group.rateBp) : gross;
    let vat = gross - net;
    if (withinRemaining) {
      // Nie mehr IVA bzw. Netto gutschreiben, als noch offen ist.
      if (vat > group.vatCents) {
        vat = group.vatCents;
        net = gross - vat;
      } else if (net > group.netCents) {
        net = group.netCents;
        vat = gross - net;
      }
    }
    parts.push({ rateBp: group.rateBp, netCents: net, vatCents: vat, grossCents: gross });
  });
  return parts;
}

export const issueCreditNoteForRefund: AccountingModule["issueCreditNoteForRefund"] = async (refundId) => {
  const id = parseInput(uuidSchema, refundId);
  const db = await getDb();
  const existing = await findCreditNote(db, id);
  if (existing) return { invoiceId: existing };

  const [refund] = await db.select().from(refunds).where(eq(refunds.id, id)).limit(1);
  if (!refund) throw new DomainError("refund_not_found", "Erstattung nicht gefunden", { refundId: id });
  if (refund.status !== "succeeded") {
    throw new DomainError("refund_not_succeeded", "Gutschriften werden nur fuer abgeschlossene Erstattungen erstellt", {
      refundId: id,
      status: refund.status,
    });
  }
  if (refund.amountCents <= 0) throw new DomainError("refund_amount_invalid", "Erstattungsbetrag muss positiv sein", { refundId: id });

  // Das Ursprungsdokument muss existieren (wird notfalls jetzt ausgestellt).
  const { invoiceId: originId } = await issueDocumentForOrder(refund.orderId);
  const settings = await getSettings();

  return db.transaction(async (tx) => {
    // Sperre auf der Bestellung serialisiert alle Gutschriften derselben Bestellung.
    const [order] = await tx.select().from(orders).where(eq(orders.id, refund.orderId)).for("update");
    if (!order) throw new DomainError("order_not_found", "Bestellung nicht gefunden", { orderId: refund.orderId });
    const again = await findCreditNote(tx, id);
    if (again) return { invoiceId: again };

    const [origin] = await tx.select().from(invoices).where(eq(invoices.id, originId)).limit(1);
    if (!origin) throw new DomainError("invoice_not_found", "Ursprungsdokument nicht gefunden", { invoiceId: originId });

    const prior = await tx
      .select({ taxBreakdown: invoices.taxBreakdown })
      .from(invoices)
      .where(and(eq(invoices.relatedInvoiceId, origin.id), eq(invoices.type, "credit_note")));
    // Frühere Gutschriften sind negativ gespeichert und verringern den offenen Betrag.
    const remaining: TaxBreakdownLine[] = origin.taxBreakdown.map((group) => {
      const rest = { ...group };
      for (const credit of prior) {
        for (const line of credit.taxBreakdown) {
          if (line.rateBp !== group.rateBp) continue;
          rest.netCents += line.netCents;
          rest.vatCents += line.vatCents;
          rest.grossCents += line.grossCents;
        }
      }
      return rest;
    });

    const parts = allocateRefund(refund.amountCents, origin.taxBreakdown, remaining);
    const locale = documentLocale(origin.locale);
    const labels = LINE_LABELS[locale];
    const lines: InvoiceLine[] = parts.map((part) => ({
      description: labels.refund(origin.fullNumber),
      sku: null,
      quantity: 1,
      unitNetCents: -part.netCents,
      netCents: -part.netCents,
      rateBp: part.rateBp,
      vatCents: -part.vatCents,
      grossCents: -part.grossCents,
      natura: origin.lines.find((line) => line.rateBp === part.rateBp)?.natura ?? naturaFor(origin.taxTreatment),
    }));
    const taxBreakdown = breakdownFromLines(lines);
    const netCents = taxBreakdown.reduce((s, b) => s + b.netCents, 0);
    const taxCents = taxBreakdown.reduce((s, b) => s + b.vatCents, 0);
    const totalCents = taxBreakdown.reduce((s, b) => s + b.grossCents, 0);
    if (totalCents !== -refund.amountCents) {
      throw new DomainError("credit_note_totals_inconsistent", "Gutschriftsumme weicht vom Erstattungsbetrag ab", {
        refundId: id,
        totalCents,
      });
    }

    const issuedAt = new Date();
    const isoDate = romeDate(issuedAt);
    const year = romeYear(issuedAt);
    const series = settings.tax.creditNoteSeries;
    const correctsInvoice = origin.type === "invoice";
    // Auch die nota di credito ohne IVA unterliegt ueber 77,47 EUR der imposta di bollo.
    const bolloCents =
      correctsInvoice && origin.taxTreatment === "forfettario_no_vat" && refund.amountCents > BOLLO_THRESHOLD_CENTS ? BOLLO_CENTS : 0;

    const seller = buildSellerSnapshot(settings, origin.taxRegime);
    const related = { fullNumber: origin.fullNumber, isoDate: romeDate(origin.issuedAt), type: origin.type };
    const noteContext = { type: "credit_note" as const, treatment: origin.taxTreatment, taxCountry: origin.taxCountry, bolloCents, related };
    const legalNotes = buildLegalNotes(noteContext, locale);
    if (refund.reason && refund.reason.trim().length > 0) legalNotes.push(refund.reason.trim());

    const { number, fullNumber } = await nextDocumentNumber(tx, series, year);

    let xml: XmlAttempt = { xml: null, filename: null };
    if (correctsInvoice) {
      xml = await tryBuildXml(tx, {
        type: "credit_note",
        fullNumber,
        isoDate,
        seller,
        customer: origin.customer,
        lines,
        taxBreakdown,
        totalCents,
        bolloCents,
        taxTreatment: origin.taxTreatment,
        taxCountry: origin.taxCountry,
        orderNumber: order.number,
        related: { fullNumber: related.fullNumber, isoDate: related.isoDate },
        causali: buildLegalNotes(noteContext, "it"),
      });
    }

    const [created] = await tx
      .insert(invoices)
      .values({
        type: "credit_note",
        series,
        year,
        number,
        fullNumber,
        orderId: order.id,
        relatedInvoiceId: origin.id,
        refundId: refund.id,
        issuedAt,
        customer: origin.customer,
        seller,
        lines,
        taxBreakdown,
        netCents,
        taxCents,
        bolloCents,
        totalCents,
        currency: origin.currency,
        taxRegime: origin.taxRegime,
        taxCountry: origin.taxCountry,
        taxTreatment: origin.taxTreatment,
        legalNotes,
        locale,
        fatturapaXml: xml.xml,
        fatturapaFilename: xml.filename,
        sdiStatus: correctsInvoice ? "pending" : "not_required",
      })
      .returning({ id: invoices.id });
    if (!created) throw new DomainError("invoice_insert_failed", "Gutschrift konnte nicht gespeichert werden");

    for (const group of taxBreakdown) {
      await recordLedgerEntry(
        {
          date: issuedAt,
          type: "refund",
          description: `${fullNumber} - ${origin.fullNumber} (${bpToPercent(group.rateBp, ",")} %)`,
          amountCents: group.grossCents,
          vatCents: group.vatCents,
          vatRateBp: group.rateBp,
          country: origin.taxCountry,
          taxTreatment: origin.taxTreatment,
          orderId: order.id,
          invoiceId: created.id,
          refundId: refund.id,
          paymentId: refund.paymentId,
          dedupeKey: `refund:${refund.id}:${group.rateBp}`,
        },
        tx,
      );
    }
    return { invoiceId: created.id };
  });
};

/* ------------------------------------------------------------------ */
/* SdI-Status und XML-Nacherzeugung                                    */
/* ------------------------------------------------------------------ */

async function loadInvoiceForUpdate(tx: Tx, invoiceId: string): Promise<InvoiceRow> {
  const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for("update");
  if (!invoice) throw new DomainError("invoice_not_found", "Dokument nicht gefunden", { invoiceId });
  return invoice;
}

/**
 * Erzeugt das FatturaPA-XML nachtraeglich (z. B. nachdem fehlende Stammdaten ergaenzt wurden) oder neu
 * nach einer Ablehnung durch das SdI. War der Verkaeufer-Snapshot unvollstaendig, wird er aus den aktuellen
 * Stammdaten ergaenzt. Wirft DomainError("company_profile_incomplete") bzw. "customer_fiscal_data_incomplete".
 */
export async function regenerateFatturapaXml(invoiceId: string): Promise<{ filename: string }> {
  const id = parseInput(uuidSchema, invoiceId);
  const db = await getDb();
  const settings = await getSettings();
  return db.transaction(async (tx) => {
    const invoice = await loadInvoiceForUpdate(tx, id);
    if (invoice.type === "receipt" || invoice.sdiStatus === "not_required") {
      throw new DomainError("fatturapa_not_applicable", "Fuer dieses Dokument ist kein FatturaPA-XML vorgesehen", { invoiceId: id });
    }
    if (invoice.fatturapaXml && invoice.sdiStatus !== "pending" && invoice.sdiStatus !== "rejected") {
      throw new DomainError("fatturapa_already_transmitted", "Das XML wurde bereits exportiert oder uebermittelt", {
        invoiceId: id,
        sdiStatus: invoice.sdiStatus,
      });
    }

    let seller = sellerSnapshotSchema.parse(invoice.seller);
    const current = buildSellerSnapshot(settings, invoice.taxRegime);
    const snapshotIncomplete = !/^\d{11}$/.test(seller.vatNumber) || !seller.legalName || !seller.address.line1 || !seller.address.postalCode || !seller.address.city;
    if (snapshotIncomplete) seller = current;

    let related: { fullNumber: string; isoDate: string; type: DocumentType } | null = null;
    if (invoice.relatedInvoiceId) {
      const [origin] = await tx.select().from(invoices).where(eq(invoices.id, invoice.relatedInvoiceId)).limit(1);
      if (origin) related = { fullNumber: origin.fullNumber, isoDate: romeDate(origin.issuedAt), type: origin.type };
    }
    let orderNumber: string | null = null;
    if (invoice.orderId) {
      const [order] = await tx.select({ number: orders.number }).from(orders).where(eq(orders.id, invoice.orderId)).limit(1);
      orderNumber = order?.number ?? null;
    }

    const input = {
      type: invoice.type,
      fullNumber: invoice.fullNumber,
      isoDate: romeDate(invoice.issuedAt),
      seller,
      customer: invoice.customer,
      lines: invoice.lines,
      taxBreakdown: invoice.taxBreakdown,
      totalCents: invoice.totalCents,
      bolloCents: invoice.bolloCents,
      taxTreatment: invoice.taxTreatment,
      taxCountry: invoice.taxCountry,
      orderNumber,
      related: related ? { fullNumber: related.fullNumber, isoDate: related.isoDate } : null,
      causali: buildLegalNotes(
        { type: invoice.type, treatment: invoice.taxTreatment, taxCountry: invoice.taxCountry, bolloCents: invoice.bolloCents, related },
        "it",
      ),
    };
    // Pruefung vor dem Verbrauch eines Progressivo; Fehler gehen an den Aufrufer.
    buildFatturapaXml({ ...input, progressive: 1 });
    const progressive = await nextFatturapaProgressive(tx);
    const built = buildFatturapaXml({ ...input, progressive });

    await tx
      .update(invoices)
      .set({ seller, fatturapaXml: built.xml, fatturapaFilename: built.filename, sdiStatus: "pending", sdiIdentifier: null })
      .where(eq(invoices.id, id));
    return { filename: built.filename };
  });
}

/** Markiert das XML als exportiert (Download fuer Portal "Fatture e Corrispettivi" bzw. Intermediaer). Idempotent. */
export async function markInvoiceExported(invoiceId: string): Promise<void> {
  const id = parseInput(uuidSchema, invoiceId);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const invoice = await loadInvoiceForUpdate(tx, id);
    if (invoice.sdiStatus === "not_required") {
      throw new DomainError("fatturapa_not_applicable", "Fuer dieses Dokument ist keine SdI-Uebermittlung vorgesehen", { invoiceId: id });
    }
    if (!invoice.fatturapaXml) {
      throw new DomainError("fatturapa_missing", "Fuer dieses Dokument liegt noch kein FatturaPA-XML vor", { invoiceId: id });
    }
    if (invoice.sdiStatus !== "pending") return;
    await tx.update(invoices).set({ sdiStatus: "exported" }).where(eq(invoices.id, id));
  });
}

const sdiResultSchema = z.object({
  invoiceId: uuidSchema,
  status: z.enum(["sent", "delivered", "rejected"]),
  identifier: z.string().trim().max(100).nullish(),
});

/** Ergebnis der (extern erfolgten) SdI-Uebermittlung festhalten. */
export async function setSdiResult(
  invoiceId: string,
  status: "sent" | "delivered" | "rejected",
  identifier?: string | null,
): Promise<void> {
  const input = parseInput(sdiResultSchema, { invoiceId, status, identifier });
  const db = await getDb();
  await db.transaction(async (tx) => {
    const invoice = await loadInvoiceForUpdate(tx, input.invoiceId);
    if (invoice.sdiStatus === "not_required") {
      throw new DomainError("fatturapa_not_applicable", "Fuer dieses Dokument ist keine SdI-Uebermittlung vorgesehen", { invoiceId: input.invoiceId });
    }
    if (!invoice.fatturapaXml) {
      throw new DomainError("fatturapa_missing", "Fuer dieses Dokument liegt noch kein FatturaPA-XML vor", { invoiceId: input.invoiceId });
    }
    const nextIdentifier = input.identifier && input.identifier.length > 0 ? input.identifier : invoice.sdiIdentifier;
    await tx.update(invoices).set({ sdiStatus: input.status, sdiIdentifier: nextIdentifier }).where(eq(invoices.id, input.invoiceId));
  });
}
