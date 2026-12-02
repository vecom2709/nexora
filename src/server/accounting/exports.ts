import "server-only";
import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, lte, or, sql, type SQL } from "drizzle-orm";
import { stringify } from "csv-stringify/sync";
import { z } from "zod";
import { getDb } from "@/db";
import { invoices, ledgerEntries } from "@/db/schema";
import { LEDGER_TYPES } from "./ledger";
import {
  getCorrispettiviRegister,
  getForfettarioOverview,
  getOssReport,
  getProfitAndLoss,
  getVatSummary,
} from "./reports";
import { bpToPercent, centsToDecimal, parseInput, romeDate, toDateRange, uuidSchema } from "./shared";

export type Invoice = typeof invoices.$inferSelect;
/** Listenansicht ohne das (grosse) XML. */
export type InvoiceListItem = Omit<Invoice, "fatturapaXml"> & { hasFatturapaXml: boolean };

/* ------------------------------------------------------------------ */
/* CSV-Grundlagen                                                      */
/* ------------------------------------------------------------------ */

type CsvValue = string | number | null;

const money = (cents: number): string => centsToDecimal(cents, ",");
const percent = (bp: number | null): string => (bp === null ? "" : bpToPercent(bp, ","));

/** Freitext gegen Formelausfuehrung in Tabellenkalkulationen absichern. */
function text(value: string | null | undefined): string {
  const v = (value ?? "").replace(/[\r\n\t]+/g, " ").trim();
  return /^[=+\-@]/.test(v) ? `'${v}` : v;
}

/** CSV: Semikolon-getrennt, Dezimalkomma, UTF-8 mit BOM, CRLF. */
function toCsv(header: string[], rows: CsvValue[][]): string {
  return stringify([header, ...rows], { delimiter: ";", bom: true, record_delimiter: "\r\n" });
}

/* ------------------------------------------------------------------ */
/* Dokumente                                                           */
/* ------------------------------------------------------------------ */

const invoiceFilterSchema = z
  .object({
    type: z.enum(["invoice", "credit_note", "receipt"]).optional(),
    sdiStatus: z.enum(["not_required", "pending", "exported", "sent", "delivered", "rejected"]).optional(),
    orderId: z.uuid().optional(),
    /** Ausstellungsdatum (Geschaeftstag in italienischer Zeit), jeweils einschliesslich. */
    from: z.date().optional(),
    to: z.date().optional(),
    /** Sucht in Nummer, Kundenname, Firma und E-Mail. */
    search: z.string().trim().min(1).max(100).optional(),
  })
  .prefault({});
export type InvoiceFilter = z.input<typeof invoiceFilterSchema>;

const paginationSchema = z.object({ page: z.number().int().min(1).default(1), pageSize: z.number().int().min(1).max(200).default(50) }).prefault({});
export type Pagination = z.input<typeof paginationSchema>;

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (m) => `\\${m}`);
/** Geschaeftstag des Ausstellungszeitpunkts in italienischer Zeit. */
const issuedDay = sql<string>`to_char(${invoices.issuedAt} AT TIME ZONE 'Europe/Rome', 'YYYY-MM-DD')`;

function invoiceConditions(filter: z.output<typeof invoiceFilterSchema>): SQL | undefined {
  const conditions: SQL[] = [];
  if (filter.type) conditions.push(eq(invoices.type, filter.type));
  if (filter.sdiStatus) conditions.push(eq(invoices.sdiStatus, filter.sdiStatus));
  if (filter.orderId) conditions.push(eq(invoices.orderId, filter.orderId));
  if (filter.from) conditions.push(gte(issuedDay, romeDate(filter.from)));
  if (filter.to) conditions.push(lte(issuedDay, romeDate(filter.to)));
  if (filter.search) {
    const pattern = `%${escapeLike(filter.search)}%`;
    const match = or(
      ilike(invoices.fullNumber, pattern),
      ilike(sql`${invoices.customer}->>'name'`, pattern),
      ilike(sql`${invoices.customer}->>'company'`, pattern),
      ilike(sql`${invoices.customer}->>'email'`, pattern),
    );
    if (match) conditions.push(match);
  }
  return conditions.length > 0 ? and(...conditions) : undefined;
}

function toListItem(invoice: Invoice): InvoiceListItem {
  const { fatturapaXml, ...rest } = invoice;
  return { ...rest, hasFatturapaXml: fatturapaXml !== null };
}

export async function listInvoices(
  filter?: InvoiceFilter,
  pagination?: Pagination,
): Promise<{ items: InvoiceListItem[]; total: number; page: number; pageSize: number }> {
  const f = parseInput(invoiceFilterSchema, filter);
  const p = parseInput(paginationSchema, pagination);
  const where = invoiceConditions(f);
  const db = await getDb();
  const [counted] = await db.select({ value: count() }).from(invoices).where(where);
  const rows = await db
    .select()
    .from(invoices)
    .where(where)
    .orderBy(desc(invoices.issuedAt), desc(invoices.year), desc(invoices.number))
    .limit(p.pageSize)
    .offset((p.page - 1) * p.pageSize);
  return { items: rows.map(toListItem), total: counted?.value ?? 0, page: p.page, pageSize: p.pageSize };
}

/** Vollstaendiges Dokument inkl. XML oder null. */
export async function getInvoice(invoiceId: string): Promise<Invoice | null> {
  const id = parseInput(uuidSchema, invoiceId);
  const db = await getDb();
  const [invoice] = await db.select().from(invoices).where(eq(invoices.id, id)).limit(1);
  return invoice ?? null;
}

/** Dokumentenliste als CSV (ein Datensatz je Dokument, Gutschriften negativ). */
export async function exportInvoicesCsv(filter?: InvoiceFilter): Promise<string> {
  const f = parseInput(invoiceFilterSchema, filter);
  const db = await getDb();
  const rows = await db.select().from(invoices).where(invoiceConditions(f)).orderBy(asc(invoices.issuedAt), asc(invoices.series), asc(invoices.number));
  const related = new Map(rows.map((r) => [r.id, r.fullNumber]));
  const missing = [...new Set(rows.map((r) => r.relatedInvoiceId).filter((id): id is string => id !== null && !related.has(id)))];
  if (missing.length > 0) {
    const extra = await db.select({ id: invoices.id, fullNumber: invoices.fullNumber }).from(invoices).where(inArray(invoices.id, missing));
    for (const row of extra) related.set(row.id, row.fullNumber);
  }
  return toCsv(
    [
      "Numero",
      "Tipo",
      "Data",
      "Cliente",
      "Tipo cliente",
      "Paese cliente",
      "Partita IVA cliente",
      "Codice fiscale cliente",
      "Regime",
      "Trattamento IVA",
      "Paese IVA",
      "Imponibile",
      "IVA",
      "Totale",
      "Bollo",
      "Valuta",
      "Documento collegato",
      "Stato SdI",
      "Identificativo SdI",
      "File FatturaPA",
    ],
    rows.map((r) => [
      text(r.fullNumber),
      r.type,
      romeDate(r.issuedAt),
      text(r.customer.company || r.customer.name),
      r.customer.type,
      text(r.customer.address.country),
      text(r.customer.vatNumber),
      text(r.customer.codiceFiscale),
      r.taxRegime,
      text(r.taxTreatment),
      text(r.taxCountry),
      money(r.netCents),
      money(r.taxCents),
      money(r.totalCents),
      money(r.bolloCents),
      text(r.currency),
      text(r.relatedInvoiceId ? (related.get(r.relatedInvoiceId) ?? "") : ""),
      r.sdiStatus,
      text(r.sdiIdentifier),
      text(r.fatturapaFilename),
    ]),
  );
}

/**
 * FatturaPA-Dateien der im Zeitraum ausgestellten Dokumente (das ZIP baut die Route).
 * Der Status bleibt unveraendert; nach dem Download markInvoiceExported je invoiceId aufrufen.
 */
export async function exportFatturapaZipEntries(from: Date, to: Date): Promise<{ invoiceId: string; filename: string; xml: string }[]> {
  const range = toDateRange(from, to);
  const db = await getDb();
  const rows = await db
    .select({ id: invoices.id, filename: invoices.fatturapaFilename, xml: invoices.fatturapaXml })
    .from(invoices)
    .where(and(isNotNull(invoices.fatturapaXml), isNotNull(invoices.fatturapaFilename), gte(issuedDay, range.from), lte(issuedDay, range.to)))
    .orderBy(asc(invoices.issuedAt), asc(invoices.series), asc(invoices.number));
  const entries: { invoiceId: string; filename: string; xml: string }[] = [];
  for (const row of rows) {
    if (row.filename && row.xml) entries.push({ invoiceId: row.id, filename: row.filename, xml: row.xml });
  }
  return entries;
}

/* ------------------------------------------------------------------ */
/* Journal                                                             */
/* ------------------------------------------------------------------ */

const ledgerTypesSchema = z.array(z.enum(LEDGER_TYPES)).optional();

/** Journal als CSV; optional auf Buchungsarten eingeschraenkt. */
export async function exportLedgerCsv(from: Date, to: Date, types?: (typeof LEDGER_TYPES)[number][]): Promise<string> {
  const range = toDateRange(from, to);
  const selected = parseInput(ledgerTypesSchema, types);
  const conditions: SQL[] = [gte(ledgerEntries.date, range.from), lte(ledgerEntries.date, range.to)];
  if (selected && selected.length > 0) conditions.push(inArray(ledgerEntries.type, selected));
  const db = await getDb();
  const rows = await db
    .select()
    .from(ledgerEntries)
    .where(and(...conditions))
    .orderBy(asc(ledgerEntries.date), asc(ledgerEntries.createdAt), asc(ledgerEntries.id));
  return toCsv(
    ["Data", "Tipo", "Descrizione", "Importo", "di cui IVA", "Aliquota IVA %", "Paese", "Trattamento IVA", "Ordine", "Documento", "Ordine fornitore", "Spesa", "Pagamento", "Rimborso", "Chiave"],
    rows.map((r) => [
      r.date,
      r.type,
      text(r.description),
      money(r.amountCents),
      money(r.vatCents),
      percent(r.vatRateBp),
      text(r.country),
      text(r.taxTreatment),
      r.orderId ?? "",
      r.invoiceId ?? "",
      r.purchaseOrderId ?? "",
      r.expenseId ?? "",
      r.paymentId ?? "",
      r.refundId ?? "",
      text(r.dedupeKey),
    ]),
  );
}

/* ------------------------------------------------------------------ */
/* Auswertungen                                                        */
/* ------------------------------------------------------------------ */

export async function exportOssReportCsv(year: number, quarter: number): Promise<string> {
  const report = await getOssReport(year, quarter);
  const period = `${report.year}-Q${report.quarter}`;
  return toCsv(
    ["Periodo", "Stato membro di consumo", "Codice OSS", "Aliquota %", "Imponibile", "IVA", "Totale"],
    [
      ...report.rows.map((r): CsvValue[] => [period, r.country, r.ossCountryCode, percent(r.rateBp), money(r.netCents), money(r.vatCents), money(r.grossCents)]),
      [period, "TOTALE", "", "", money(report.totalNetCents), money(report.totalVatCents), money(report.totalNetCents + report.totalVatCents)],
    ],
  );
}

export async function exportCorrispettiviCsv(from: Date, to: Date): Promise<string> {
  const register = await getCorrispettiviRegister(from, to);
  return toCsv(
    ["Data", "Trattamento IVA", "Paese", "Aliquota %", "Incassi lordi", "Rimborsi", "Imponibile", "IVA", "Totale"],
    [
      ...register.rows.map((r): CsvValue[] => [
        r.date,
        text(r.taxTreatment),
        r.country,
        percent(r.rateBp),
        money(r.salesGrossCents),
        money(r.refundsGrossCents),
        money(r.netCents),
        money(r.vatCents),
        money(r.grossCents),
      ]),
      ["TOTALE", "", "", "", "", "", money(register.totalNetCents), money(register.totalVatCents), money(register.totalGrossCents)],
    ],
  );
}

export async function exportVatSummaryCsv(from: Date, to: Date): Promise<string> {
  const summary = await getVatSummary(from, to);
  const rows: CsvValue[][] = [];
  for (const r of summary.debitByRate) rows.push(["IVA a debito per aliquota", percent(r.rateBp), money(r.netCents), money(r.vatCents), "", ""]);
  for (const m of summary.months) rows.push(["Mese", m.period, "", money(m.debitCents), money(m.creditCents), money(m.balanceCents)]);
  for (const q of summary.quarters) rows.push(["Trimestre", q.period, "", money(q.debitCents), money(q.creditCents), money(q.balanceCents)]);
  rows.push(["Totale", `${summary.from} - ${summary.to}`, "", money(summary.debitCents), money(summary.creditCents), money(summary.balanceCents)]);
  rows.push(["Non imponibile art. 41 (reverse charge)", "", money(summary.reverseChargeNetCents), "", "", ""]);
  rows.push(["Vendite OSS (IVA estera)", "", money(summary.ossNetCents), "", "", ""]);
  rows.push(["IVA estera su acquisti (non detraibile)", "", "", "", money(summary.foreignVatCents), ""]);
  return toCsv(["Sezione", "Periodo / aliquota %", "Imponibile", "IVA a debito", "IVA a credito", "Saldo"], rows);
}

export async function exportForfettarioOverviewCsv(year: number): Promise<string> {
  const o = await getForfettarioOverview(year);
  const rows: CsvValue[][] = [
    ["Anno", String(o.year)],
    ["Incassi (netto IVA estera)", money(o.collectedCents)],
    ["Rimborsi", money(o.refundedCents)],
    ["Ricavi per cassa", money(o.revenueCents)],
    ["Limite ricavi", money(o.limitCents)],
    ["Utilizzo limite %", percent(o.utilizationBp)],
    ["Margine residuo", money(o.remainingCents)],
    ["Livello di allerta", o.warningLevel],
    ["Coefficiente di redditività %", percent(o.coefficientBp)],
    ["Reddito imponibile (stima)", money(o.taxableIncomeCents)],
    ["Aliquota INPS %", percent(o.inpsRateBp)],
    ["Contributi INPS (stima)", money(o.estimatedInpsCents)],
    ["Aliquota imposta sostitutiva %", percent(o.substituteTaxBp)],
    ["Imposta sostitutiva (stima)", money(o.estimatedSubstituteTaxCents)],
    ["Imposta di bollo dovuta", money(o.bolloCents)],
    ["Documenti con bollo", String(o.bolloDocuments)],
  ];
  for (const m of o.months) rows.push([`Ricavi ${m.period}`, money(m.revenueCents)]);
  return toCsv(["Voce", "Valore"], rows);
}

export async function exportProfitAndLossCsv(from: Date, to: Date): Promise<string> {
  const pl = await getProfitAndLoss(from, to);
  const line = (period: string, f: (typeof pl.months)[number] | typeof pl): CsvValue[] => [
    period,
    money(f.revenueNetCents),
    money(f.costOfGoodsCents),
    money(f.shippingCostCents),
    money(f.grossProfitCents),
    money(f.stripeFeeCents),
    money(f.otherExpenseCents),
    money(f.resultCents),
  ];
  return toCsv(
    ["Periodo", "Ricavi netti", "Costo del venduto", "Costi di spedizione", "Margine lordo", "Commissioni Stripe", "Altre spese", "Risultato"],
    [...pl.months.map((m) => line(m.period, m)), line("TOTALE", pl)],
  );
}
