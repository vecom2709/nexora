import "server-only";
import { stringify } from "csv-stringify/sync";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { buildXlsx, moneyCell, type XlsxCell } from "@/components/admin/finance/xlsx";
import type { FinanceDashboard, FinanceFigures } from "./dashboard";
import { toPdfSafeText } from "./pdf";
import { centsToDecimal } from "./shared";

/** Kennzahlen in Exportreihenfolge. */
export const DASHBOARD_METRICS = [
  "grossSalesCents",
  "refundsCents",
  "grossRevenueCents",
  "outputVatCents",
  "netRevenueCents",
  "purchaseCostCents",
  "shippingCostCents",
  "stripeFeeCents",
  "contributionMarginCents",
  "advertisingCents",
  "softwareHostingCents",
  "otherExpensesCents",
  "operatingResultCents",
] as const satisfies readonly (keyof FinanceFigures)[];

export type DashboardMetric = (typeof DASHBOARD_METRICS)[number];

/** Uebersetzte Beschriftungen (die Route laedt sie in der Verwaltungssprache). */
export type DashboardExportLabels = {
  title: string;
  period: string;
  total: string;
  metric: Record<DashboardMetric, string>;
  /** Zusatzzeilen der Zusammenfassung. */
  openLiabilities: string;
  taxReserve: string;
  unknown: string;
  estimateNote: string;
  disclaimer: string;
  generatedAt: string;
  regime: string;
  lockedPeriods: string;
};

type Table = { header: string[]; rows: { label: string; figures: FinanceFigures }[] };

function table(d: FinanceDashboard, labels: DashboardExportLabels): Table {
  return {
    header: [labels.period, ...DASHBOARD_METRICS.map((m) => labels.metric[m])],
    rows: [...d.buckets.map((b) => ({ label: b.key, figures: b as FinanceFigures })), { label: labels.total, figures: d.totals }],
  };
}

/** Freitext gegen Formelausfuehrung in Tabellenkalkulationen absichern. */
function safeText(value: string): string {
  const v = value.replace(/[\r\n\t]+/g, " ").trim();
  return /^[=+\-@]/.test(v) ? `'${v}` : v;
}

/** CSV: Semikolon, Dezimalkomma, UTF-8 mit BOM, CRLF (wie die uebrigen Exporte des Moduls). */
export function dashboardCsv(d: FinanceDashboard, labels: DashboardExportLabels): string {
  const t = table(d, labels);
  const rows: (string | number)[][] = t.rows.map((r) => [safeText(r.label), ...DASHBOARD_METRICS.map((m) => centsToDecimal(r.figures[m], ","))]);
  const summary: (string | number)[][] = [
    [],
    [safeText(labels.openLiabilities), centsToDecimal(d.openLiabilities.cents, ",")],
    [safeText(labels.taxReserve), d.taxReserve.cents === null ? safeText(labels.unknown) : centsToDecimal(d.taxReserve.cents, ",")],
    [safeText(labels.estimateNote)],
    [safeText(labels.disclaimer)],
  ];
  return stringify([t.header.map(safeText), ...rows, ...summary], { delimiter: ";", bom: true, record_delimiter: "\r\n" });
}

/** Excel-Mappe mit zwei Blaettern: Kennzahlen je Zeitabschnitt und Ausgaben je Kategorie. */
export function dashboardXlsx(d: FinanceDashboard, labels: DashboardExportLabels, categoryLabels: { sheet: string; category: string; amount: string; none: string }): Uint8Array {
  const t = table(d, labels);
  const rows: XlsxCell[][] = [
    [{ kind: "text", value: `${labels.title} ${d.from} - ${d.to}`, bold: true }],
    [labels.regime],
    [],
    t.header.map((h) => ({ kind: "text" as const, value: h, bold: true })),
    ...t.rows.map((r, i) => {
      const bold = i === t.rows.length - 1;
      return [{ kind: "text" as const, value: r.label, bold }, ...DASHBOARD_METRICS.map((m) => moneyCell(r.figures[m], bold))];
    }),
    [],
    [labels.openLiabilities, moneyCell(d.openLiabilities.cents)],
    [labels.taxReserve, d.taxReserve.cents === null ? labels.unknown : moneyCell(d.taxReserve.cents)],
    [labels.estimateNote],
    [labels.disclaimer],
  ];
  if (d.lockedPeriods.length > 0) rows.push([labels.lockedPeriods, d.lockedPeriods.join(", ")]);
  const categories: XlsxCell[][] = [
    [
      { kind: "text", value: categoryLabels.category, bold: true },
      { kind: "text", value: categoryLabels.amount, bold: true },
    ],
    ...d.expenseCategories.map((c) => [c.category ?? categoryLabels.none, moneyCell(c.cents)]),
  ];
  return buildXlsx([
    { name: labels.title, rows, columnWidths: [16, ...DASHBOARD_METRICS.map(() => 16)] },
    { name: categoryLabels.sheet, rows: categories, columnWidths: [40, 16] },
  ]);
}

const A4_LANDSCAPE: [number, number] = [841.89, 595.28];
const MARGIN = 32;

/** PDF (A4 quer) mit Kennzahlentabelle; Zeilen = Zeitabschnitte, Spalten = Kennzahlen. */
export async function dashboardPdf(d: FinanceDashboard, labels: DashboardExportLabels, now: Date = new Date()): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${labels.title} ${d.from} - ${d.to}`);
  doc.setCreationDate(now);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const charset = new Set(regular.getCharacterSet());
  const safe = (text: string): string => toPdfSafeText(text, charset);
  const black = rgb(0.1, 0.1, 0.1);
  const grey = rgb(0.42, 0.42, 0.42);
  const rule = rgb(0.78, 0.78, 0.78);

  const t = table(d, labels);
  const [width, height] = A4_LANDSCAPE;
  const firstCol = 70;
  const colWidth = (width - 2 * MARGIN - firstCol) / DASHBOARD_METRICS.length;
  const size = 6.5;
  let page = doc.addPage(A4_LANDSCAPE);
  let y = height - MARGIN;

  const drawRight = (text: string, xRight: number, yy: number, isBold: boolean): void => {
    const font = isBold ? bold : regular;
    const value = safe(text);
    page.drawText(value, { x: xRight - font.widthOfTextAtSize(value, size), y: yy, size, font, color: black });
  };
  /** Kopfzeilen mehrzeilig (Wortumbruch innerhalb der Spaltenbreite). */
  const wrap = (text: string, max: number): string[] => {
    const lines: string[] = [];
    let current = "";
    for (const word of safe(text).split(" ")) {
      const next = current ? `${current} ${word}` : word;
      if (bold.widthOfTextAtSize(next, size) <= max || current === "") current = next;
      else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines.slice(0, 3);
  };
  const header = (): void => {
    const wrapped = t.header.slice(1).map((h) => wrap(h, colWidth - 4));
    const lines = Math.max(1, ...wrapped.map((w) => w.length));
    page.drawText(safe(t.header[0] ?? ""), { x: MARGIN, y: y - size, size, font: bold, color: black });
    wrapped.forEach((w, i) => {
      w.forEach((line, li) => {
        const xRight = MARGIN + firstCol + (i + 1) * colWidth;
        page.drawText(line, { x: xRight - bold.widthOfTextAtSize(line, size), y: y - size - li * (size + 1.5), size, font: bold, color: black });
      });
    });
    y -= lines * (size + 1.5) + 4;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: width - MARGIN, y }, thickness: 0.6, color: rule });
    y -= 4;
  };

  page.drawText(safe(`${labels.title}: ${d.from} - ${d.to}`), { x: MARGIN, y: y - 14, size: 14, font: bold, color: black });
  y -= 22;
  page.drawText(safe(labels.regime), { x: MARGIN, y: y - 8, size: 8, font: regular, color: grey });
  y -= 18;
  header();

  t.rows.forEach((row, index) => {
    const isTotal = index === t.rows.length - 1;
    if (y < MARGIN + 60) {
      page = doc.addPage(A4_LANDSCAPE);
      y = height - MARGIN;
      header();
    }
    if (isTotal) {
      page.drawLine({ start: { x: MARGIN, y: y + 2 }, end: { x: width - MARGIN, y: y + 2 }, thickness: 0.6, color: rule });
      y -= 2;
    }
    page.drawText(safe(row.label), { x: MARGIN, y: y - size, size, font: isTotal ? bold : regular, color: black });
    DASHBOARD_METRICS.forEach((m, i) => drawRight(centsToDecimal(row.figures[m], ","), MARGIN + firstCol + (i + 1) * colWidth, y - size, isTotal));
    y -= size + 4;
  });

  const notes = [
    `${labels.openLiabilities}: ${centsToDecimal(d.openLiabilities.cents, ",")} EUR`,
    `${labels.taxReserve}: ${d.taxReserve.cents === null ? labels.unknown : `${centsToDecimal(d.taxReserve.cents, ",")} EUR`}`,
    ...(d.lockedPeriods.length > 0 ? [`${labels.lockedPeriods}: ${d.lockedPeriods.join(", ")}`] : []),
    labels.estimateNote,
    labels.disclaimer,
    labels.generatedAt,
  ];
  y -= 10;
  for (const note of notes) {
    if (y < MARGIN + 10) {
      page = doc.addPage(A4_LANDSCAPE);
      y = height - MARGIN;
    }
    page.drawText(safe(note).slice(0, 220), { x: MARGIN, y: y - 8, size: 8, font: regular, color: grey });
    y -= 12;
  }
  return doc.save();
}
