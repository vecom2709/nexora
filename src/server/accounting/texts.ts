import "server-only";
import { countryName, isLocale, type Locale } from "@/lib/countries";
import { formatIsoDate } from "./shared";

export function documentLocale(value: string): Locale {
  return isLocale(value) ? value : "it";
}

/* ------------------------------------------------------------------ */
/* Rechtshinweise                                                      */
/* ------------------------------------------------------------------ */

type Localized = Record<Locale, string>;

/** Verpflichtender italienischer Wortlaut (unveraendert auf jedem Dokument) plus Uebersetzung. */
const NOTE_FORFETTARIO: Localized = {
  it: "Operazione effettuata ai sensi dell'art. 1, commi da 54 a 89, della Legge n. 190/2014 - Regime forfettario. Operazione non soggetta a ritenuta alla fonte a titolo di acconto ai sensi dell'art. 1, comma 67, Legge n. 190/2014.",
  de: "Umsatz gemäß Art. 1, Abs. 54 bis 89, des italienischen Gesetzes Nr. 190/2014 (Pauschalregelung \"Regime forfettario\") - ohne Ausweis von Umsatzsteuer. Kein Quellensteuerabzug gemäß Art. 1, Abs. 67, Gesetz Nr. 190/2014.",
  en: "Transaction carried out pursuant to Art. 1, paragraphs 54 to 89, of Italian Law no. 190/2014 (flat-rate scheme \"Regime forfettario\") - no VAT charged. Not subject to withholding tax pursuant to Art. 1, paragraph 67, Law no. 190/2014.",
  fr: "Opération effectuée conformément à l'art. 1, alinéas 54 à 89, de la loi italienne n° 190/2014 (régime forfaitaire \"Regime forfettario\") - TVA non applicable. Opération non soumise à retenue à la source conformément à l'art. 1, alinéa 67, loi n° 190/2014.",
  es: "Operación efectuada conforme al art. 1, apartados 54 a 89, de la Ley italiana n.º 190/2014 (régimen a tanto alzado \"Regime forfettario\") - sin repercusión de IVA. Operación no sujeta a retención a cuenta conforme al art. 1, apartado 67, Ley n.º 190/2014.",
};

/** Forfettario mit OSS: der Verkaeufer bleibt im Pauschalregime, schuldet aber die IVA des Bestimmungslands. */
const NOTE_FORFETTARIO_OSS: Localized = {
  it: "Cedente in regime forfettario ai sensi dell'art. 1, commi da 54 a 89, della Legge n. 190/2014. Operazione non soggetta a ritenuta alla fonte a titolo di acconto ai sensi dell'art. 1, comma 67, Legge n. 190/2014.",
  de: "Verkäufer in der italienischen Pauschalregelung \"Regime forfettario\" gemäß Art. 1, Abs. 54 bis 89, Gesetz Nr. 190/2014. Kein Quellensteuerabzug gemäß Art. 1, Abs. 67, Gesetz Nr. 190/2014.",
  en: "Seller under the Italian flat-rate scheme \"Regime forfettario\" pursuant to Art. 1, paragraphs 54 to 89, Law no. 190/2014. Not subject to withholding tax pursuant to Art. 1, paragraph 67, Law no. 190/2014.",
  fr: "Vendeur soumis au régime forfaitaire italien \"Regime forfettario\" conformément à l'art. 1, alinéas 54 à 89, loi n° 190/2014. Opération non soumise à retenue à la source conformément à l'art. 1, alinéa 67, loi n° 190/2014.",
  es: "Vendedor acogido al régimen italiano a tanto alzado \"Regime forfettario\" conforme al art. 1, apartados 54 a 89, Ley n.º 190/2014. Operación no sujeta a retención a cuenta conforme al art. 1, apartado 67, Ley n.º 190/2014.",
};

const NOTE_BOLLO: Localized = {
  it: "Imposta di bollo assolta in modo virtuale ai sensi del D.M. 17.06.2014",
  de: "Stempelsteuer (imposta di bollo) virtuell entrichtet gemäß Ministerialdekret vom 17.06.2014",
  en: "Stamp duty (imposta di bollo) paid virtually pursuant to Ministerial Decree of 17.06.2014",
  fr: "Droit de timbre (imposta di bollo) acquitté de manière virtuelle conformément au décret ministériel du 17.06.2014",
  es: "Impuesto de timbre (imposta di bollo) satisfecho de forma virtual conforme al Decreto Ministerial de 17.06.2014",
};

const NOTE_REVERSE_CHARGE: Localized = {
  it: "Operazione non imponibile ai sensi dell'art. 41 D.L. 331/1993 - Inversione contabile (reverse charge)",
  de: "Steuerfreie innergemeinschaftliche Lieferung gemäß Art. 41 D.L. 331/1993 - Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge)",
  en: "VAT-exempt intra-Community supply pursuant to Art. 41 of Italian Decree-Law 331/1993 - reverse charge: VAT to be accounted for by the recipient",
  fr: "Livraison intracommunautaire exonérée conformément à l'art. 41 du D.L. 331/1993 - autoliquidation de la TVA par le preneur (reverse charge)",
  es: "Entrega intracomunitaria exenta conforme al art. 41 del D.L. 331/1993 - inversión del sujeto pasivo (reverse charge)",
};

const NOTE_OSS: Record<Locale, (country: string) => string> = {
  it: (c) =>
    `Vendita a distanza intracomunitaria di beni: IVA dello Stato membro di destinazione (${c}) assolta tramite il regime OSS (One Stop Shop) ai sensi dell'art. 74-sexies del DPR 633/72.`,
  de: (c) =>
    `Innergemeinschaftlicher Fernverkauf von Gegenständen: Die Umsatzsteuer des Bestimmungsmitgliedstaats (${c}) wird über das OSS-Verfahren (One Stop Shop) gemäß Art. 74-sexies DPR 633/72 abgeführt.`,
  en: (c) =>
    `Intra-Community distance sale of goods: VAT of the Member State of destination (${c}) is accounted for under the OSS (One Stop Shop) scheme pursuant to Art. 74-sexies of Italian DPR 633/72.`,
  fr: (c) =>
    `Vente à distance intracommunautaire de biens : la TVA de l'État membre de destination (${c}) est acquittée via le régime OSS (guichet unique) conformément à l'art. 74-sexies du DPR 633/72.`,
  es: (c) =>
    `Venta a distancia intracomunitaria de bienes: el IVA del Estado miembro de destino (${c}) se liquida mediante el régimen OSS (ventanilla única) conforme al art. 74-sexies del DPR 633/72.`,
};

/** Zahlungsbeleg im Fernverkauf: weder Rechnungs- noch Belegpflicht. */
const NOTE_RECEIPT: Localized = {
  it: "Ricevuta di pagamento non valida come fattura. Commercio elettronico indiretto verso consumatori finali: operazione esonerata dall'obbligo di emissione della fattura (art. 22 DPR 633/72) e dall'obbligo di certificazione dei corrispettivi (art. 2, lett. oo, DPR 696/1996).",
  de: "Zahlungsbeleg, keine Rechnung im steuerlichen Sinn. Fernverkauf an Endverbraucher: von der Rechnungspflicht (Art. 22 DPR 633/72) und der Belegpflicht (Art. 2 Buchst. oo DPR 696/1996) befreit.",
  en: "Payment receipt, not valid as a tax invoice. Distance sale to final consumers: exempt from the obligation to issue an invoice (Art. 22 DPR 633/72) and a fiscal receipt (Art. 2(oo) DPR 696/1996).",
  fr: "Reçu de paiement, ne tenant pas lieu de facture. Vente à distance à des consommateurs finals : dispensée de l'obligation de facturation (art. 22 DPR 633/72) et de ticket fiscal (art. 2, lettre oo, DPR 696/1996).",
  es: "Recibo de pago, no válido como factura. Venta a distancia a consumidores finales: exenta de la obligación de emitir factura (art. 22 DPR 633/72) y tique fiscal (art. 2, letra oo, DPR 696/1996).",
};

const NOTE_CREDIT_REFERENCE: Record<Locale, (number: string, date: string) => string> = {
  it: (n, d) => `Nota di credito a storno (totale o parziale) del documento ${n} del ${d}.`,
  de: (n, d) => `Gutschrift zur (vollständigen oder teilweisen) Korrektur des Dokuments ${n} vom ${d}.`,
  en: (n, d) => `Credit note correcting (in full or in part) document ${n} dated ${d}.`,
  fr: (n, d) => `Avoir en annulation (totale ou partielle) du document ${n} du ${d}.`,
  es: (n, d) => `Nota de crédito que rectifica (total o parcialmente) el documento ${n} de fecha ${d}.`,
};

export type LegalNoteContext = {
  type: "invoice" | "credit_note" | "receipt";
  treatment: string;
  taxCountry: string;
  bolloCents: number;
  /** Bei Gutschriften: korrigiertes Dokument. */
  related?: { fullNumber: string; isoDate: string; type: "invoice" | "credit_note" | "receipt" } | null;
};

/**
 * Rechtshinweise des Dokuments. Der italienische Wortlaut steht immer;
 * weicht die Dokumentsprache ab, folgt je Hinweis direkt die Uebersetzung.
 */
export function buildLegalNotes(ctx: LegalNoteContext, locale: Locale): string[] {
  const notes: string[] = [];
  const add = (italian: string, translated: string): void => {
    notes.push(italian);
    if (locale !== "it") notes.push(translated);
  };

  if (ctx.type === "credit_note" && ctx.related) {
    const r = ctx.related;
    add(
      NOTE_CREDIT_REFERENCE.it(r.fullNumber, formatIsoDate(r.isoDate, "it")),
      NOTE_CREDIT_REFERENCE[locale](r.fullNumber, formatIsoDate(r.isoDate, locale)),
    );
  }

  switch (ctx.treatment) {
    case "forfettario_no_vat":
      add(NOTE_FORFETTARIO.it, NOTE_FORFETTARIO[locale]);
      break;
    case "forfettario_oss":
      add(NOTE_FORFETTARIO_OSS.it, NOTE_FORFETTARIO_OSS[locale]);
      add(NOTE_OSS.it(countryName(ctx.taxCountry, "it")), NOTE_OSS[locale](countryName(ctx.taxCountry, locale)));
      break;
    case "oss":
      add(NOTE_OSS.it(countryName(ctx.taxCountry, "it")), NOTE_OSS[locale](countryName(ctx.taxCountry, locale)));
      break;
    case "reverse_charge":
      add(NOTE_REVERSE_CHARGE.it, NOTE_REVERSE_CHARGE[locale]);
      break;
    default:
      break;
  }

  if (ctx.bolloCents > 0) add(NOTE_BOLLO.it, NOTE_BOLLO[locale]);

  const isReceiptBased = ctx.type === "receipt" || (ctx.type === "credit_note" && ctx.related?.type === "receipt");
  if (isReceiptBased) add(NOTE_RECEIPT.it, NOTE_RECEIPT[locale]);

  return notes;
}

/* ------------------------------------------------------------------ */
/* Positionsbezeichnungen                                              */
/* ------------------------------------------------------------------ */

export const LINE_LABELS: Record<Locale, { shipping: string; discount: string; rounding: string; refund: (doc: string) => string }> = {
  it: { shipping: "Spedizione", discount: "Sconto", rounding: "Arrotondamento", refund: (d) => `Rimborso - storno del documento ${d}` },
  de: { shipping: "Versand", discount: "Rabatt", rounding: "Rundung", refund: (d) => `Erstattung - Korrektur zu Dokument ${d}` },
  en: { shipping: "Shipping", discount: "Discount", rounding: "Rounding", refund: (d) => `Refund - correction of document ${d}` },
  fr: { shipping: "Livraison", discount: "Remise", rounding: "Arrondi", refund: (d) => `Remboursement - annulation du document ${d}` },
  es: { shipping: "Envío", discount: "Descuento", rounding: "Redondeo", refund: (d) => `Reembolso - rectificación del documento ${d}` },
};

/* ------------------------------------------------------------------ */
/* PDF-Beschriftungen                                                  */
/* ------------------------------------------------------------------ */

export type PdfLabels = {
  titles: { invoice: string; credit_note: string; receipt: string };
  number: string;
  date: string;
  order: string;
  relatedDocument: string;
  customer: string;
  vatId: string;
  taxCode: string;
  rea: string;
  sdiCode: string;
  description: string;
  sku: string;
  quantity: string;
  unitPrice: string;
  vatRate: string;
  amount: string;
  taxSummary: string;
  net: string;
  vat: string;
  gross: string;
  totalNet: string;
  totalVat: string;
  total: string;
  bollo: string;
  bolloNotCharged: string;
  paid: string;
  refunded: string;
  legalNotes: string;
  page: string;
  continued: string;
};

export const PDF_LABELS: Record<Locale, PdfLabels> = {
  it: {
    titles: { invoice: "Fattura", credit_note: "Nota di credito", receipt: "Ricevuta di pagamento" },
    number: "Numero",
    date: "Data",
    order: "Ordine",
    relatedDocument: "Documento di riferimento",
    customer: "Cliente",
    vatId: "P.IVA",
    taxCode: "Codice fiscale",
    rea: "REA",
    sdiCode: "Codice destinatario",
    description: "Descrizione",
    sku: "Cod.",
    quantity: "Q.tà",
    unitPrice: "Prezzo unit. netto",
    vatRate: "IVA",
    amount: "Importo netto",
    taxSummary: "Riepilogo IVA",
    net: "Imponibile",
    vat: "Imposta",
    gross: "Totale",
    totalNet: "Totale imponibile",
    totalVat: "Totale IVA",
    total: "Totale documento",
    bollo: "Imposta di bollo",
    bolloNotCharged: "assolta dal cedente, non addebitata",
    paid: "Pagamento ricevuto con carta (pagamento elettronico).",
    refunded: "Importo rimborsato sul mezzo di pagamento originario.",
    legalNotes: "Note",
    page: "Pagina",
    continued: "segue",
  },
  de: {
    titles: { invoice: "Rechnung", credit_note: "Gutschrift", receipt: "Zahlungsbeleg" },
    number: "Nummer",
    date: "Datum",
    order: "Bestellung",
    relatedDocument: "Bezugsdokument",
    customer: "Kunde",
    vatId: "USt-IdNr.",
    taxCode: "Steuernummer",
    rea: "REA",
    sdiCode: "Empfängercode (SdI)",
    description: "Beschreibung",
    sku: "Art.-Nr.",
    quantity: "Menge",
    unitPrice: "Einzelpreis netto",
    vatRate: "USt",
    amount: "Betrag netto",
    taxSummary: "Steuerübersicht",
    net: "Netto",
    vat: "Steuer",
    gross: "Brutto",
    totalNet: "Summe netto",
    totalVat: "Summe USt",
    total: "Gesamtbetrag",
    bollo: "Stempelsteuer (imposta di bollo)",
    bolloNotCharged: "vom Verkäufer getragen, nicht berechnet",
    paid: "Zahlung per Karte erhalten (elektronische Zahlung).",
    refunded: "Der Betrag wurde auf das ursprüngliche Zahlungsmittel erstattet.",
    legalNotes: "Hinweise",
    page: "Seite",
    continued: "Fortsetzung",
  },
  en: {
    titles: { invoice: "Invoice", credit_note: "Credit note", receipt: "Payment receipt" },
    number: "Number",
    date: "Date",
    order: "Order",
    relatedDocument: "Reference document",
    customer: "Customer",
    vatId: "VAT no.",
    taxCode: "Tax code",
    rea: "REA",
    sdiCode: "Recipient code (SdI)",
    description: "Description",
    sku: "SKU",
    quantity: "Qty",
    unitPrice: "Unit price net",
    vatRate: "VAT",
    amount: "Net amount",
    taxSummary: "VAT summary",
    net: "Net",
    vat: "VAT",
    gross: "Gross",
    totalNet: "Total net",
    totalVat: "Total VAT",
    total: "Document total",
    bollo: "Stamp duty (imposta di bollo)",
    bolloNotCharged: "borne by the seller, not charged",
    paid: "Payment received by card (electronic payment).",
    refunded: "The amount has been refunded to the original payment method.",
    legalNotes: "Notes",
    page: "Page",
    continued: "continued",
  },
  fr: {
    titles: { invoice: "Facture", credit_note: "Avoir", receipt: "Reçu de paiement" },
    number: "Numéro",
    date: "Date",
    order: "Commande",
    relatedDocument: "Document de référence",
    customer: "Client",
    vatId: "N° TVA",
    taxCode: "Code fiscal",
    rea: "REA",
    sdiCode: "Code destinataire (SdI)",
    description: "Description",
    sku: "Réf.",
    quantity: "Qté",
    unitPrice: "Prix unit. HT",
    vatRate: "TVA",
    amount: "Montant HT",
    taxSummary: "Récapitulatif TVA",
    net: "HT",
    vat: "TVA",
    gross: "TTC",
    totalNet: "Total HT",
    totalVat: "Total TVA",
    total: "Total du document",
    bollo: "Droit de timbre (imposta di bollo)",
    bolloNotCharged: "à la charge du vendeur, non facturé",
    paid: "Paiement reçu par carte (paiement électronique).",
    refunded: "Le montant a été remboursé sur le moyen de paiement d'origine.",
    legalNotes: "Mentions",
    page: "Page",
    continued: "suite",
  },
  es: {
    titles: { invoice: "Factura", credit_note: "Nota de crédito", receipt: "Recibo de pago" },
    number: "Número",
    date: "Fecha",
    order: "Pedido",
    relatedDocument: "Documento de referencia",
    customer: "Cliente",
    vatId: "N.º IVA",
    taxCode: "Código fiscal",
    rea: "REA",
    sdiCode: "Código destinatario (SdI)",
    description: "Descripción",
    sku: "Ref.",
    quantity: "Cant.",
    unitPrice: "Precio unit. neto",
    vatRate: "IVA",
    amount: "Importe neto",
    taxSummary: "Resumen de IVA",
    net: "Base imponible",
    vat: "Cuota",
    gross: "Total",
    totalNet: "Total base imponible",
    totalVat: "Total IVA",
    total: "Total del documento",
    bollo: "Impuesto de timbre (imposta di bollo)",
    bolloNotCharged: "a cargo del vendedor, no repercutido",
    paid: "Pago recibido con tarjeta (pago electrónico).",
    refunded: "El importe se ha reembolsado al medio de pago original.",
    legalNotes: "Notas",
    page: "Página",
    continued: "continúa",
  },
};
