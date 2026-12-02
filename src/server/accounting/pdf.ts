import "server-only";
import { eq } from "drizzle-orm";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { getDb } from "@/db";
import { invoices, orders } from "@/db/schema";
import { countryName } from "@/lib/countries";
import { formatMoney, formatRate, roundHalfUp } from "@/lib/money";
import { DomainError, type AccountingModule } from "@/server/contracts";
import { formatIsoDate, parseInput, romeDate, sellerSnapshotSchema, uuidSchema } from "./shared";
import { PDF_LABELS, documentLocale } from "./texts";
import { BRAND_NAME, BRAND_TAGLINE, isBrandName } from "@/components/brand/geometry";

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 42;
const BOTTOM = 64;
const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN;
const RIGHT = PAGE_WIDTH - MARGIN;

const BLACK = rgb(0.1, 0.1, 0.1);
const GREY = rgb(0.42, 0.42, 0.42);
const RULE = rgb(0.78, 0.78, 0.78);
const BAND = rgb(0.94, 0.94, 0.94);
/** Signature Gold #D4AF37 (Markenkopf). */
const GOLD = rgb(0.831, 0.686, 0.216);

/** Ersatz fuer Zeichen, die Helvetica (WinAnsi) nicht darstellen kann. */
const PDF_REPLACEMENTS: Record<string, string> = {
  " ": " ",
  " ": " ",
  " ": " ",
  " ": " ",
  " ": " ",
  "​": "",
  "﻿": "",
  "−": "-",
  "‐": "-",
  "‑": "-",
  "‒": "-",
  "―": "-",
  "′": "'",
  "″": '"',
  "Ł": "L",
  "ł": "l",
  "Đ": "D",
  "đ": "d",
  "ı": "i",
  "ẞ": "SS",
};

/** Bereinigt Text so, dass jedes Zeichen in der Standardschrift kodierbar ist. */
export function toPdfSafeText(input: string, charset: ReadonlySet<number>): string {
  let out = "";
  for (const ch of input.normalize("NFC")) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp === 9 || cp === 10 || cp === 13) {
      out += " ";
      continue;
    }
    if (cp < 0x20) continue;
    if (charset.has(cp)) {
      out += ch;
      continue;
    }
    const replacement = PDF_REPLACEMENTS[ch];
    if (replacement !== undefined) {
      out += replacement;
      continue;
    }
    const base = ch.normalize("NFD").replace(/[̀-ͯ]/g, "");
    const usable = base.length > 0 && [...base].every((c) => charset.has(c.codePointAt(0) ?? 0));
    out += usable ? base : "?";
  }
  return out;
}

type Fonts = { regular: PDFFont; bold: PDFFont; charset: ReadonlySet<number> };

class Canvas {
  page: PDFPage;
  y: number;
  /** Wird nach jedem Seitenumbruch aufgerufen (z. B. Tabellenkopf wiederholen). */
  onNewPage: (() => void) | null = null;

  constructor(
    private readonly doc: PDFDocument,
    readonly fonts: Fonts,
  ) {
    this.page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    this.y = PAGE_HEIGHT - MARGIN;
  }

  safe(text: string): string {
    return toPdfSafeText(text, this.fonts.charset);
  }

  width(text: string, size: number, bold = false): number {
    return (bold ? this.fonts.bold : this.fonts.regular).widthOfTextAtSize(this.safe(text), size);
  }

  text(text: string, x: number, y: number, size: number, opts: { bold?: boolean; color?: ReturnType<typeof rgb> } = {}): void {
    this.page.drawText(this.safe(text), { x, y, size, font: opts.bold ? this.fonts.bold : this.fonts.regular, color: opts.color ?? BLACK });
  }

  textRight(text: string, xRight: number, y: number, size: number, opts: { bold?: boolean; color?: ReturnType<typeof rgb> } = {}): void {
    this.text(text, xRight - this.width(text, size, opts.bold), y, size, opts);
  }

  rule(y: number, x1 = MARGIN, x2 = RIGHT): void {
    this.page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: 0.6, color: RULE });
  }

  /** Umbruch an Wortgrenzen; ueberlange Woerter werden zeichenweise getrennt. */
  wrap(text: string, maxWidth: number, size: number, bold = false): string[] {
    const font = bold ? this.fonts.bold : this.fonts.regular;
    const measure = (value: string): number => font.widthOfTextAtSize(value, size);
    const lines: string[] = [];
    let current = "";
    for (const word of this.safe(text).split(" ")) {
      if (word.length === 0) continue;
      let rest = word;
      while (measure(rest) > maxWidth) {
        if (current) {
          lines.push(current);
          current = "";
        }
        let cut = rest.length - 1;
        while (cut > 1 && measure(rest.slice(0, cut)) > maxWidth) cut -= 1;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      if (current.length === 0) current = rest;
      else if (measure(`${current} ${rest}`) <= maxWidth) current += ` ${rest}`;
      else {
        lines.push(current);
        current = rest;
      }
    }
    if (current) lines.push(current);
    return lines.length > 0 ? lines : [""];
  }

  /** Stellt sicher, dass `height` Punkte Platz sind; sonst neue Seite. */
  ensure(height: number): void {
    if (this.y - height >= BOTTOM) return;
    this.page = this.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    this.y = PAGE_HEIGHT - MARGIN;
    this.onNewPage?.();
  }

  paragraph(text: string, size: number, opts: { bold?: boolean; color?: ReturnType<typeof rgb>; x?: number; maxWidth?: number } = {}): void {
    const x = opts.x ?? MARGIN;
    const leading = size * 1.35;
    for (const line of this.wrap(text, opts.maxWidth ?? CONTENT_WIDTH, size, opts.bold)) {
      this.ensure(leading);
      this.y -= leading;
      this.text(line, x, this.y, size, opts);
    }
  }
}

function pdfFilename(fullNumber: string): string {
  const base = fullNumber
    .normalize("NFD")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${base || "documento"}.pdf`;
}

/** PDF des Dokuments in der Sprache des Dokuments (A4, Helvetica). */
export const renderInvoicePdf: AccountingModule["renderInvoicePdf"] = async (invoiceId) => {
  const id = parseInput(uuidSchema, invoiceId);
  const db = await getDb();
  const [invoice] = await db.select().from(invoices).where(eq(invoices.id, id)).limit(1);
  if (!invoice) throw new DomainError("invoice_not_found", "Dokument nicht gefunden", { invoiceId: id });

  let orderNumber: string | null = null;
  if (invoice.orderId) {
    const [order] = await db.select({ number: orders.number }).from(orders).where(eq(orders.id, invoice.orderId)).limit(1);
    orderNumber = order?.number ?? null;
  }
  let related: { fullNumber: string; isoDate: string } | null = null;
  if (invoice.relatedInvoiceId) {
    const [origin] = await db
      .select({ fullNumber: invoices.fullNumber, issuedAt: invoices.issuedAt })
      .from(invoices)
      .where(eq(invoices.id, invoice.relatedInvoiceId))
      .limit(1);
    if (origin) related = { fullNumber: origin.fullNumber, isoDate: romeDate(origin.issuedAt) };
  }

  const locale = documentLocale(invoice.locale);
  const labels = PDF_LABELS[locale];
  const seller = sellerSnapshotSchema.parse(invoice.seller);
  const customer = invoice.customer;
  const money = (cents: number): string => formatMoney(cents, locale, invoice.currency);

  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const c = new Canvas(doc, { regular, bold, charset: new Set(regular.getCharacterSet()) });
  const title = labels.titles[invoice.type];
  doc.setTitle(c.safe(`${title} ${invoice.fullNumber}`));
  doc.setAuthor(c.safe(seller.legalName || seller.shopName));
  doc.setCreationDate(invoice.issuedAt);
  doc.setModificationDate(invoice.issuedAt);

  /* ---------------- Markenkopf (nur fuer die Marke OMLIVO; rein gestalterisch) ---------------- */
  if (isBrandName(seller.shopName)) {
    const spaced = (text: string, x: number, y: number, size: number, tracking: number, bold: boolean, color = BLACK) => {
      let cursor = x;
      for (const char of text) {
        c.text(char, cursor, y, size, { bold, color });
        cursor += c.width(char, size, bold) + tracking;
      }
    };
    spaced(BRAND_NAME, MARGIN, c.y - 16, 20, 7, true, GOLD);
    spaced(BRAND_TAGLINE, MARGIN + 1, c.y - 30, 6.5, 2.6, false, GREY);
    c.page.drawLine({ start: { x: MARGIN, y: c.y - 40 }, end: { x: RIGHT, y: c.y - 40 }, thickness: 0.6, color: GOLD });
    c.y -= 62;
  }

  /* ---------------- Kopf: Verkaeufer links, Dokumentdaten rechts ---------------- */
  const top = c.y;
  const leftWidth = 270;
  const sellerLines: string[] = [];
  if (seller.address.line1) sellerLines.push(seller.address.line1);
  const sellerCity = [seller.address.postalCode, seller.address.city].filter((part) => part.length > 0).join(" ");
  if (sellerCity) sellerLines.push(seller.address.province ? `${sellerCity} (${seller.address.province})` : sellerCity);
  sellerLines.push(countryName(seller.address.country, locale));
  if (seller.vatNumber) sellerLines.push(`${labels.vatId}: IT${seller.vatNumber}`);
  if (seller.codiceFiscale) sellerLines.push(`${labels.taxCode}: ${seller.codiceFiscale}`);
  if (seller.reaNumber) sellerLines.push(`${labels.rea}: ${seller.reaNumber}`);
  if (seller.pec) sellerLines.push(`PEC: ${seller.pec}`);
  if (seller.email) sellerLines.push(seller.email);
  if (seller.phone) sellerLines.push(seller.phone);

  c.paragraph(seller.legalName || seller.shopName, 12, { bold: true, maxWidth: leftWidth });
  c.y -= 2;
  for (const line of sellerLines) c.paragraph(line, 9, { color: GREY, maxWidth: leftWidth });
  const leftBottom = c.y;

  const metaX = MARGIN + leftWidth + 30;
  let metaY = top - 20;
  c.text(title, metaX, metaY, 18, { bold: true });
  metaY -= 22;
  const meta: [string, string][] = [
    [labels.number, invoice.fullNumber],
    [labels.date, formatIsoDate(romeDate(invoice.issuedAt), locale)],
  ];
  if (orderNumber) meta.push([labels.order, orderNumber]);
  if (related) meta.push([labels.relatedDocument, `${related.fullNumber} (${formatIsoDate(related.isoDate, locale)})`]);
  for (const [label, value] of meta) {
    c.text(`${label}:`, metaX, metaY, 9, { color: GREY });
    for (const line of c.wrap(value, RIGHT - metaX, 10, true)) {
      metaY -= 12;
      c.text(line, metaX, metaY, 10, { bold: true });
    }
    metaY -= 14;
  }

  c.y = Math.min(leftBottom, metaY) - 14;
  c.rule(c.y);

  /* ---------------- Kunde ---------------- */
  c.y -= 4;
  c.paragraph(labels.customer, 8, { bold: true, color: GREY });
  const address = customer.address;
  const customerLines: string[] = [];
  if (customer.company) customerLines.push(customer.company);
  if (customer.name && customer.name !== customer.company) customerLines.push(customer.name);
  customerLines.push(address.line1);
  if (address.line2) customerLines.push(address.line2);
  const customerCity = `${address.postalCode} ${address.city}`.trim();
  customerLines.push(address.province ? `${customerCity} (${address.province})` : customerCity);
  customerLines.push(countryName(address.country, locale));
  customerLines.forEach((line, index) => c.paragraph(line, 10, { bold: index === 0 }));
  const fiscalLines: string[] = [];
  if (customer.vatNumber) fiscalLines.push(`${labels.vatId}: ${customer.vatNumber}`);
  if (customer.codiceFiscale) fiscalLines.push(`${labels.taxCode}: ${customer.codiceFiscale}`);
  if (invoice.type !== "receipt" && customer.sdiCode) fiscalLines.push(`${labels.sdiCode}: ${customer.sdiCode}`);
  if (invoice.type !== "receipt" && customer.pec) fiscalLines.push(`PEC: ${customer.pec}`);
  for (const line of fiscalLines) c.paragraph(line, 9, { color: GREY });
  c.y -= 16;

  /* ---------------- Positionstabelle ---------------- */
  const colDescription = MARGIN + 4;
  const descriptionWidth = 232;
  const colQuantity = MARGIN + 282;
  const colUnit = MARGIN + 372;
  const colRate = MARGIN + 424;
  const colAmount = RIGHT - 4;

  const drawTableHeader = (): void => {
    c.ensure(24);
    c.page.drawRectangle({ x: MARGIN, y: c.y - 18, width: CONTENT_WIDTH, height: 18, color: BAND });
    const y = c.y - 12.5;
    c.text(labels.description, colDescription, y, 8, { bold: true });
    c.textRight(labels.quantity, colQuantity, y, 8, { bold: true });
    c.textRight(labels.unitPrice, colUnit, y, 8, { bold: true });
    c.textRight(labels.vatRate, colRate, y, 8, { bold: true });
    c.textRight(labels.amount, colAmount, y, 8, { bold: true });
    c.y -= 18;
  };

  drawTableHeader();
  c.onNewPage = drawTableHeader;
  for (const line of invoice.lines) {
    const descriptionLines = c.wrap(line.description, descriptionWidth, 9);
    const hasSku = Boolean(line.sku);
    const rowHeight = descriptionLines.length * 11.5 + (hasSku ? 9.5 : 0) + 9;
    c.ensure(rowHeight);
    let y = c.y - 13;
    const unitCents = line.unitNetCents * line.quantity === line.netCents || line.quantity <= 0 ? line.unitNetCents : roundHalfUp(line.netCents / line.quantity);
    c.textRight(String(line.quantity), colQuantity, y, 9);
    c.textRight(money(unitCents), colUnit, y, 9);
    c.textRight(formatRate(line.rateBp, locale), colRate, y, 9);
    c.textRight(money(line.netCents), colAmount, y, 9);
    for (const text of descriptionLines) {
      c.text(text, colDescription, y, 9);
      y -= 11.5;
    }
    if (line.sku) c.text(`${labels.sku} ${line.sku}`, colDescription, y + 1.5, 7.5, { color: GREY });
    c.y -= rowHeight;
    c.rule(c.y);
  }
  c.onNewPage = null;

  /* ---------------- Steueruebersicht und Summen ---------------- */
  const summaryRows = invoice.taxBreakdown.length;
  const totalsHeight = 3 * 14 + 22 + (invoice.bolloCents > 0 ? 14 : 0);
  c.y -= 16;
  c.ensure(Math.max(22 + summaryRows * 13 + 8, totalsHeight) + 10);
  const blockTop = c.y;

  // Steueruebersicht links.
  const sumRate = MARGIN + 4;
  const sumNet = MARGIN + 130;
  const sumVat = MARGIN + 195;
  const sumGross = MARGIN + 262;
  c.text(labels.taxSummary, sumRate, blockTop - 9, 8, { bold: true, color: GREY });
  let sy = blockTop - 22;
  c.text(labels.vatRate, sumRate, sy, 8, { bold: true });
  c.textRight(labels.net, sumNet, sy, 8, { bold: true });
  c.textRight(labels.vat, sumVat, sy, 8, { bold: true });
  c.textRight(labels.gross, sumGross, sy, 8, { bold: true });
  c.rule(sy - 4, MARGIN, sumGross + 4);
  for (const group of invoice.taxBreakdown) {
    sy -= 13;
    const natura = invoice.lines.find((line) => line.rateBp === group.rateBp && line.natura)?.natura;
    c.text(natura ? `${formatRate(group.rateBp, locale)} (${natura})` : formatRate(group.rateBp, locale), sumRate, sy, 8.5);
    c.textRight(money(group.netCents), sumNet, sy, 8.5);
    c.textRight(money(group.vatCents), sumVat, sy, 8.5);
    c.textRight(money(group.grossCents), sumGross, sy, 8.5);
  }
  const summaryBottom = sy - 8;

  // Summen rechts.
  const totalsLabelX = MARGIN + 310;
  let ty = blockTop - 9;
  const totalRow = (label: string, value: string, strong = false): void => {
    c.text(label, totalsLabelX, ty, strong ? 11 : 9, { bold: strong, color: strong ? BLACK : GREY });
    c.textRight(value, colAmount, ty, strong ? 11 : 9, { bold: strong });
    ty -= strong ? 18 : 14;
  };
  totalRow(labels.totalNet, money(invoice.netCents));
  totalRow(labels.totalVat, money(invoice.taxCents));
  c.rule(ty + 9, totalsLabelX, RIGHT);
  ty -= 4;
  totalRow(labels.total, money(invoice.totalCents), true);
  if (invoice.bolloCents > 0) {
    c.text(`${labels.bollo}: ${money(invoice.bolloCents)}`, totalsLabelX, ty, 7.5, { color: GREY });
    ty -= 9;
    c.text(`(${labels.bolloNotCharged})`, totalsLabelX, ty, 7.5, { color: GREY });
    ty -= 10;
  }
  c.y = Math.min(summaryBottom, ty) - 10;

  /* ---------------- Zahlung und Rechtshinweise ---------------- */
  c.paragraph(invoice.type === "credit_note" ? labels.refunded : labels.paid, 9);
  if (invoice.legalNotes.length > 0) {
    c.y -= 10;
    c.ensure(30);
    c.paragraph(labels.legalNotes, 8, { bold: true, color: GREY });
    for (const note of invoice.legalNotes) {
      c.y -= 3;
      c.paragraph(note, 8, { color: GREY });
    }
  }

  /* ---------------- Fusszeile mit Seitenzahl ---------------- */
  const pages = doc.getPages();
  const footerParts = [seller.legalName, seller.vatNumber ? `${labels.vatId} IT${seller.vatNumber}` : "", `${title} ${invoice.fullNumber}`].filter(
    (part) => part.length > 0,
  );
  pages.forEach((page, index) => {
    c.page = page;
    c.rule(BOTTOM - 16);
    c.text(footerParts.join("  |  "), MARGIN, BOTTOM - 30, 7.5, { color: GREY });
    c.textRight(`${labels.page} ${index + 1}/${pages.length}`, RIGHT, BOTTOM - 30, 7.5, { color: GREY });
  });

  const bytes = await doc.save();
  return { filename: pdfFilename(invoice.fullNumber), bytes };
};
