import "server-only";
import { create } from "xmlbuilder2";
import type { InvoiceCustomerSnapshot, InvoiceLine, TaxBreakdownLine } from "@/db/schema";
import { netFromGross, vatOnNet } from "@/lib/money";
import { DomainError } from "@/server/contracts";
import { bpToPercent, centsToDecimal, isOssTreatment, naturaFor, unitPriceDecimal, type SellerSnapshot } from "./shared";

/**
 * FatturaPA-XML im Format FPR12 (fattura tra privati), Schema-Version 1.2.2.
 *
 * Abbildung der Steuerbehandlungen:
 * - domestic:            AliquotaIVA = italienischer Satz, Riepilogo je Satz mit EsigibilitaIVA "I".
 * - forfettario_no_vat:  AliquotaIVA 0.00, Natura N2.2 (non soggette - altri casi), RegimeFiscale RF19.
 * - reverse_charge:      AliquotaIVA 0.00, Natura N3.2 (non imponibili - cessioni intracomunitarie).
 * - oss / forfettario_oss (Fernverkauf an Privatkunden in anderen EU-Staaten, IVA des Bestimmungslands):
 *   Das Schema kennt nur italienische Aliquote. Nach der Praxis der Agenzia delle Entrate fuer OSS-Rechnungen
 *   wird Natura N7 ("IVA assolta in altro stato UE") mit AliquotaIVA 0.00 verwendet. Die auslaendische IVA
 *   wird betragsmaessig ausgewiesen, damit ImportoTotaleDocumento dem tatsaechlich gezahlten Betrag entspricht:
 *     1. jede Warenzeile traegt den Nettobetrag und in AltriDatiGestionali (TipoDato "IVA-OSS") Land, Satz
 *        und Betrag der auslaendischen IVA,
 *     2. je Steuersatz folgt eine eigene Zeile "IVA <Land> <Satz> %" mit dem IVA-Betrag, ebenfalls N7,
 *     3. DatiRiepilogo enthaelt einen N7-Block mit ImponibileImporto = Netto + auslaendische IVA, Imposta 0.00.
 *   Damit gelten die SdI-Summenpruefungen (Zeilensumme = Imponibile, Totale = Imponibile + Imposta).
 *
 * Gutschriften (TD04) fuehren positive Betraege; das gespeicherte Dokument ist negativ.
 *
 * SdI-Controllo 00421 (Imposta = ImponibileImporto x AliquotaIVA / 100, Toleranz 1 Cent): calculateTax stimmt die
 * Steuer je Satz bereits auf die Gruppensumme ab. Fuer aeltere Dokumente mit je Position gerundeter IVA wird je
 * betroffenem Satz eine Zeile "Arrotondamento IVA" (PrezzoTotale +/- wenige Cent) eingefuegt und die Imposta auf den
 * Rest zum unveraenderten Bruttobetrag gesetzt, sodass Imponibile + Imposta == ImportoTotaleDocumento bleibt.
 */

export type FatturapaInput = {
  type: "invoice" | "credit_note";
  fullNumber: string;
  /** Dokumentdatum "YYYY-MM-DD". */
  isoDate: string;
  seller: SellerSnapshot;
  customer: InvoiceCustomerSnapshot;
  lines: InvoiceLine[];
  taxBreakdown: TaxBreakdownLine[];
  totalCents: number;
  bolloCents: number;
  taxTreatment: string;
  taxCountry: string;
  orderNumber: string | null;
  /** Bei Gutschriften: die korrigierte Rechnung. */
  related: { fullNumber: string; isoDate: string } | null;
  /** Rechtshinweise im italienischen Wortlaut (werden als Causale uebernommen). */
  causali: string[];
  /** Fortlaufender Zaehler (settings.tax.fatturapaProgressive). */
  progressive: number;
};

const NS_FATTURA = "http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2";
const SCHEMA_LOCATION = `${NS_FATTURA} http://www.fatturapa.gov.it/export/fatturazione/sdi/fatturapa/v1.2.2/Schema_del_file_xml_FatturaPA_v1.2.2.xsd`;
const MAX_PROGRESSIVE = 36 ** 5 - 1;

const RIFERIMENTO_NORMATIVO: Record<string, string> = {
  "N2.2": "Art. 1, commi 54-89, Legge n. 190/2014 - Regime forfettario",
  "N3.2": "Non imponibile art. 41 D.L. 331/1993 - cessione intracomunitaria",
  N7: "IVA assolta in altro Stato UE - regime OSS art. 74-sexies DPR 633/72",
};

/* ------------------------------------------------------------------ */
/* Zeichenbereinigung                                                  */
/* ------------------------------------------------------------------ */

const CHAR_REPLACEMENTS: Record<string, string> = {
  "€": "EUR",
  "‘": "'",
  "’": "'",
  "‚": "'",
  "′": "'",
  "“": '"',
  "”": '"',
  "„": '"',
  "″": '"',
  "‐": "-",
  "‑": "-",
  "‒": "-",
  "–": "-",
  "—": "-",
  "―": "-",
  "−": "-",
  "…": "...",
  "•": "-",
  "™": "(TM)",
  "Œ": "OE",
  "œ": "oe",
  "Ł": "L",
  "ł": "l",
  "Đ": "D",
  "đ": "d",
  "ı": "i",
  "ẞ": "SS",
  " ": " ",
  " ": " ",
  " ": " ",
  " ": " ",
  " ": " ",
  " ": " ",
  "​": "",
  "﻿": "",
};

/**
 * Bereinigt Text auf den Zeichenvorrat der FatturaPA-Latin-Typen (Basic Latin + Latin-1 Supplement).
 * Typografische Zeichen werden ersetzt, Diakritika ausserhalb von Latin-1 entfernt, alles andere wird "?".
 */
export function toLatin1(input: string, maxLength?: number): string {
  let out = "";
  for (const ch of input.normalize("NFC")) {
    const replacement = CHAR_REPLACEMENTS[ch];
    if (replacement !== undefined) {
      out += replacement;
      continue;
    }
    const cp = ch.codePointAt(0) ?? 0;
    if (cp === 9 || cp === 10 || cp === 13) {
      out += " ";
      continue;
    }
    if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) continue;
    if (cp <= 0xff) {
      out += ch;
      continue;
    }
    const base = ch.normalize("NFD").replace(/[̀-ͯ]/g, "");
    const usable = base.length > 0 && [...base].every((c) => {
      const code = c.codePointAt(0) ?? 0;
      return code >= 0x20 && code <= 0xff && !(code >= 0x7f && code < 0xa0);
    });
    out += usable ? base : "?";
  }
  out = out.replace(/\s+/g, " ").trim();
  return maxLength !== undefined ? out.slice(0, maxLength).trim() : out;
}

/** Nur Basic Latin (fuer Nummern und Codes). */
export function toBasicLatin(input: string, maxLength?: number): string {
  const latin = toLatin1(input)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .replace(/[^\x20-\x7e]/g, "?");
  return maxLength !== undefined ? latin.slice(0, maxLength).trim() : latin;
}

/** Teilt Text an Wortgrenzen in Stuecke von hoechstens `size` Zeichen. */
function chunkText(text: string, size: number): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const word of text.split(" ")) {
    let rest = word;
    while (rest.length > size) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      chunks.push(rest.slice(0, size));
      rest = rest.slice(size);
    }
    if (rest.length === 0) continue;
    if (current.length === 0) current = rest;
    else if (current.length + 1 + rest.length <= size) current += ` ${rest}`;
    else {
      chunks.push(current);
      current = rest;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/* ------------------------------------------------------------------ */
/* Stammdatenpruefung                                                  */
/* ------------------------------------------------------------------ */

const digitsOnly = (value: string): string => value.replace(/\D/g, "");

/** Wirft DomainError("company_profile_incomplete"), wenn Pflichtangaben des Verkaeufers fehlen. */
export function assertSellerComplete(seller: SellerSnapshot): void {
  const missing: string[] = [];
  if (!/^\d{11}$/.test(seller.vatNumber.trim().replace(/^IT/i, ""))) {
    missing.push("company.vatNumber");
  }
  if (toLatin1(seller.legalName).length === 0) missing.push("company.legalName");
  if (toLatin1(seller.address.line1).length === 0) missing.push("company.address.line1");
  if (!/^\d{5}$/.test(seller.address.postalCode.trim())) missing.push("company.address.postalCode");
  if (toLatin1(seller.address.city).length === 0) missing.push("company.address.city");
  if (seller.address.country.toUpperCase() !== "IT") missing.push("company.address.country");
  if (missing.length > 0) {
    throw new DomainError("company_profile_incomplete", `Stammdaten unvollstaendig: ${missing.join(", ")}`, { missing });
  }
}

type CustomerFiscal = {
  foreign: boolean;
  country: string;
  /** IdFiscaleIVA/IdCodice oder null. */
  idCodice: string | null;
  codiceFiscale: string | null;
};

function resolveCustomerFiscal(customer: InvoiceCustomerSnapshot): CustomerFiscal {
  const country = customer.address.country.trim().toUpperCase();
  const foreign = country !== "IT";
  const rawVat = (customer.vatNumber ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const rawCf = (customer.codiceFiscale ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!foreign) {
    const vat = rawVat.replace(/^IT/, "");
    return {
      foreign,
      country,
      idCodice: /^\d{11}$/.test(vat) ? vat : null,
      codiceFiscale: /^[A-Z0-9]{11,16}$/.test(rawCf) ? rawCf : null,
    };
  }
  // Auslaendische USt-IdNr.: Laenderpraefix entfernen (Griechenland verwendet "EL").
  let vat = rawVat;
  if (vat.startsWith(country) || (country === "GR" && vat.startsWith("EL"))) vat = vat.slice(2);
  // Privatkunden ohne Steuernummer: neutraler Platzhalter; das SdI prueft auslaendische IdCodice nicht.
  const idCodice = vat.length > 0 ? vat.slice(0, 28) : rawCf.length > 0 ? rawCf.slice(0, 28) : "0000000";
  return { foreign, country, idCodice, codiceFiscale: null };
}

/** Wirft DomainError("customer_fiscal_data_incomplete"), wenn die Kundendaten fuer das SdI nicht ausreichen. */
export function assertCustomerComplete(customer: InvoiceCustomerSnapshot): void {
  const missing: string[] = [];
  const fiscal = resolveCustomerFiscal(customer);
  if (!/^[A-Z]{2}$/.test(fiscal.country)) missing.push("customer.address.country");
  if (toLatin1(customer.company ?? "").length === 0 && toLatin1(customer.name).length === 0) missing.push("customer.name");
  if (toLatin1(customer.address.line1).length === 0) missing.push("customer.address.line1");
  if (toLatin1(customer.address.city).length === 0) missing.push("customer.address.city");
  if (!fiscal.foreign) {
    if (!/^\d{5}$/.test(customer.address.postalCode.trim())) missing.push("customer.address.postalCode");
    if (!fiscal.idCodice && !fiscal.codiceFiscale) missing.push("customer.vatNumber|codiceFiscale");
  }
  if (missing.length > 0) {
    throw new DomainError("customer_fiscal_data_incomplete", `Kundendaten unvollstaendig: ${missing.join(", ")}`, { missing });
  }
}

/* ------------------------------------------------------------------ */
/* Dateiname                                                           */
/* ------------------------------------------------------------------ */

/** Fuenfstelliger Base36-Progressivo (Grossbuchstaben). */
export function progressiveCode(progressive: number): string {
  if (!Number.isInteger(progressive) || progressive < 1 || progressive > MAX_PROGRESSIVE) {
    throw new DomainError("fatturapa_progressive_exhausted", "Progressivo ausserhalb des Bereichs", { progressive });
  }
  return progressive.toString(36).toUpperCase().padStart(5, "0");
}

export function fatturapaFilename(sellerVatNumber: string, progressive: number): string {
  return `IT${digitsOnly(sellerVatNumber)}_${progressiveCode(progressive)}.xml`;
}

/* ------------------------------------------------------------------ */
/* XML                                                                 */
/* ------------------------------------------------------------------ */

type XmlNode = ReturnType<typeof create>;

function el(parent: XmlNode, name: string, text: string): void {
  parent.ele(name).txt(text);
}

type XmlLine = {
  description: string;
  sku: string | null;
  quantity: number;
  unitPrice: string;
  netCents: number;
  aliquotaBp: number;
  natura: string | null;
  /** OSS: auslaendische IVA dieser Zeile (informativ). */
  ossVat: { rateBp: number; vatCents: number } | null;
};

function buildLines(input: FatturapaInput, sign: 1 | -1): XmlLine[] {
  const oss = isOssTreatment(input.taxTreatment);
  const treatmentNatura = naturaFor(input.taxTreatment);
  const lines: XmlLine[] = input.lines.map((line) => {
    const net = sign * line.netCents;
    const quantity = Math.max(1, line.quantity);
    const exact = line.unitNetCents * quantity === line.netCents;
    const taxable = treatmentNatura === null && line.rateBp > 0;
    return {
      description: line.description,
      sku: line.sku ?? null,
      quantity,
      unitPrice: exact ? centsToDecimal(sign * line.unitNetCents) : unitPriceDecimal(net, quantity),
      netCents: net,
      aliquotaBp: taxable ? line.rateBp : 0,
      // Inlandsumsatz mit Satz 0 (Steuerklasse "zero"): nicht steuerbar, allgemeiner Code N2.2.
      natura: taxable ? null : (treatmentNatura ?? line.natura ?? "N2.2"),
      ossVat: oss && line.vatCents !== 0 ? { rateBp: line.rateBp, vatCents: sign * line.vatCents } : null,
    };
  });
  if (oss) {
    for (const group of input.taxBreakdown) {
      const vat = sign * group.vatCents;
      if (vat === 0) continue;
      lines.push({
        description: `IVA ${input.taxCountry} ${bpToPercent(group.rateBp)}% - regime OSS (art. 74-sexies DPR 633/72)`,
        sku: null,
        quantity: 1,
        unitPrice: centsToDecimal(vat),
        netCents: vat,
        aliquotaBp: 0,
        natura: "N7",
        ossVat: null,
      });
    }
  }
  return lines;
}

/** Erzeugt das FatturaPA-XML. Wirft DomainError bei unvollstaendigen Stammdaten. */
export function buildFatturapaXml(input: FatturapaInput): { xml: string; filename: string } {
  assertSellerComplete(input.seller);
  assertCustomerComplete(input.customer);

  const sign: 1 | -1 = input.type === "credit_note" ? -1 : 1;
  const seller = input.seller;
  const sellerVat = digitsOnly(seller.vatNumber);
  const sellerCf = seller.codiceFiscale.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const customer = input.customer;
  const fiscal = resolveCustomerFiscal(customer);
  const code = progressiveCode(input.progressive);
  const oss = isOssTreatment(input.taxTreatment);

  const root = create({ version: "1.0", encoding: "UTF-8" }).ele(NS_FATTURA, "p:FatturaElettronica", {
    versione: "FPR12",
    "xmlns:ds": "http://www.w3.org/2000/09/xmldsig#",
    "xmlns:xsi": "http://www.w3.org/2001/XMLSchema-instance",
    "xsi:schemaLocation": SCHEMA_LOCATION,
  });

  /* ---------------- Header ---------------- */
  const header = root.ele("FatturaElettronicaHeader");

  const trasmissione = header.ele("DatiTrasmissione");
  const idTrasmittente = trasmissione.ele("IdTrasmittente");
  el(idTrasmittente, "IdPaese", "IT");
  el(idTrasmittente, "IdCodice", /^[A-Z0-9]{11,16}$/.test(sellerCf) ? sellerCf : sellerVat);
  el(trasmissione, "ProgressivoInvio", code);
  el(trasmissione, "FormatoTrasmissione", "FPR12");
  const sdiCode = (customer.sdiCode ?? "").trim().toUpperCase();
  const pec = toBasicLatin(customer.pec ?? "", 256);
  let codiceDestinatario = "0000000";
  let pecDestinatario: string | null = null;
  if (fiscal.foreign) codiceDestinatario = "XXXXXXX";
  else if (/^[A-Z0-9]{7}$/.test(sdiCode) && sdiCode !== "0000000") codiceDestinatario = sdiCode;
  else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(pec) && pec.length >= 7) pecDestinatario = pec;
  el(trasmissione, "CodiceDestinatario", codiceDestinatario);
  // Telefono: 5 bis 12 Zeichen laut Schema; laengere Nummern werden weggelassen statt abgeschnitten.
  const rawPhone = seller.phone.replace(/[^0-9+]/g, "");
  const sellerPhone = rawPhone.length <= 12 ? rawPhone : "";
  const sellerEmail = toBasicLatin(seller.email, 256);
  if (sellerPhone.length >= 5 || sellerEmail.length >= 7) {
    const contatti = trasmissione.ele("ContattiTrasmittente");
    if (sellerPhone.length >= 5) el(contatti, "Telefono", sellerPhone);
    if (sellerEmail.length >= 7) el(contatti, "Email", sellerEmail);
  }
  if (pecDestinatario) el(trasmissione, "PECDestinatario", pecDestinatario);

  const cedente = header.ele("CedentePrestatore");
  const cedenteAnagrafici = cedente.ele("DatiAnagrafici");
  const cedenteIva = cedenteAnagrafici.ele("IdFiscaleIVA");
  el(cedenteIva, "IdPaese", "IT");
  el(cedenteIva, "IdCodice", sellerVat);
  if (/^[A-Z0-9]{11,16}$/.test(sellerCf)) el(cedenteAnagrafici, "CodiceFiscale", sellerCf);
  el(cedenteAnagrafici.ele("Anagrafica"), "Denominazione", toLatin1(seller.legalName, 80));
  el(cedenteAnagrafici, "RegimeFiscale", seller.regimeFiscale);
  const cedenteSede = cedente.ele("Sede");
  el(cedenteSede, "Indirizzo", toLatin1(seller.address.line1, 60));
  el(cedenteSede, "CAP", seller.address.postalCode.trim());
  el(cedenteSede, "Comune", toLatin1(seller.address.city, 60));
  const sellerProvince = seller.address.province.trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(sellerProvince)) el(cedenteSede, "Provincia", sellerProvince);
  el(cedenteSede, "Nazione", "IT");
  // REA im Format "MI-1234567" bzw. "MI 1234567".
  const rea = /^([A-Za-z]{2})[\s\-/]*([A-Za-z0-9]{1,20})$/.exec(seller.reaNumber.trim());
  if (rea && rea[1] && rea[2]) {
    const iscrizione = cedente.ele("IscrizioneREA");
    el(iscrizione, "Ufficio", rea[1].toUpperCase());
    el(iscrizione, "NumeroREA", rea[2]);
    el(iscrizione, "StatoLiquidazione", "LN");
  }
  if (sellerPhone.length >= 5 || sellerEmail.length >= 7) {
    const contatti = cedente.ele("Contatti");
    if (sellerPhone.length >= 5) el(contatti, "Telefono", sellerPhone);
    if (sellerEmail.length >= 7) el(contatti, "Email", sellerEmail);
  }

  const cessionario = header.ele("CessionarioCommittente");
  const cessionarioAnagrafici = cessionario.ele("DatiAnagrafici");
  if (fiscal.idCodice) {
    const iva = cessionarioAnagrafici.ele("IdFiscaleIVA");
    el(iva, "IdPaese", fiscal.country);
    el(iva, "IdCodice", fiscal.idCodice);
  }
  if (fiscal.codiceFiscale) el(cessionarioAnagrafici, "CodiceFiscale", fiscal.codiceFiscale);
  const customerName = toLatin1(customer.company ?? "", 80) || toLatin1(customer.name, 80);
  el(cessionarioAnagrafici.ele("Anagrafica"), "Denominazione", customerName);
  const cessionarioSede = cessionario.ele("Sede");
  const street = [customer.address.line1, customer.address.line2 ?? ""].filter((part) => part.trim().length > 0).join(", ");
  el(cessionarioSede, "Indirizzo", toLatin1(street, 60));
  // Auslandsadressen: CAP "00000" und Provincia "EE" laut Spezifikation.
  el(cessionarioSede, "CAP", fiscal.foreign ? "00000" : customer.address.postalCode.trim());
  el(cessionarioSede, "Comune", toLatin1(customer.address.city, 60));
  const customerProvince = (customer.address.province ?? "").trim().toUpperCase();
  if (fiscal.foreign) el(cessionarioSede, "Provincia", "EE");
  else if (/^[A-Z]{2}$/.test(customerProvince)) el(cessionarioSede, "Provincia", customerProvince);
  el(cessionarioSede, "Nazione", fiscal.country);

  /* ---------------- Body ---------------- */
  const body = root.ele("FatturaElettronicaBody");
  const generali = body.ele("DatiGenerali");
  const documento = generali.ele("DatiGeneraliDocumento");
  el(documento, "TipoDocumento", input.type === "credit_note" ? "TD04" : "TD01");
  el(documento, "Divisa", "EUR");
  el(documento, "Data", input.isoDate);
  el(documento, "Numero", toBasicLatin(input.fullNumber, 20));
  if (input.bolloCents > 0) {
    const bollo = documento.ele("DatiBollo");
    el(bollo, "BolloVirtuale", "SI");
    el(bollo, "ImportoBollo", centsToDecimal(input.bolloCents));
  }
  el(documento, "ImportoTotaleDocumento", centsToDecimal(sign * input.totalCents));
  const causali: string[] = [];
  if (input.orderNumber) causali.push(`Ordine n. ${input.orderNumber}`);
  for (const note of input.causali) causali.push(...chunkText(toLatin1(note), 200));
  for (const causale of causali) {
    if (causale.length > 0) el(documento, "Causale", causale);
  }
  if (input.orderNumber) {
    const ordine = generali.ele("DatiOrdineAcquisto");
    el(ordine, "IdDocumento", toBasicLatin(input.orderNumber, 20));
  }
  if (input.type === "credit_note" && input.related) {
    const collegata = generali.ele("DatiFattureCollegate");
    el(collegata, "IdDocumento", toBasicLatin(input.related.fullNumber, 20));
    el(collegata, "Data", input.related.isoDate);
  }

  const beni = body.ele("DatiBeniServizi");
  const lines = buildLines(input, sign);

  // Riepilogo je Aliquota/Natura.
  const groups = new Map<string, { aliquotaBp: number; natura: string | null; netCents: number; vatCents: number }>();
  for (const line of lines) {
    const key = `${line.aliquotaBp}|${line.natura ?? ""}`;
    const group = groups.get(key) ?? { aliquotaBp: line.aliquotaBp, natura: line.natura, netCents: 0, vatCents: 0 };
    group.netCents += line.netCents;
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    if (group.natura !== null || oss) continue;
    group.vatCents = sign * (input.taxBreakdown.find((b) => b.rateBp === group.aliquotaBp)?.vatCents ?? 0);
    // SdI-Controllo 00421: Imposta = ImponibileImporto x AliquotaIVA / 100 (Toleranz 1 Cent). Aeltere Dokumente mit je
    // Position gerundeter IVA koennen abweichen; dann wird Imponibile um die Ausgleichszeile verschoben und die
    // Imposta auf den Rest zum unveraenderten Bruttobetrag gesetzt (einzige Rundung auf der Gruppensumme).
    if (Math.abs(group.vatCents - vatOnNet(group.netCents, group.aliquotaBp)) <= 1) continue;
    const gross = group.netCents + group.vatCents;
    const adjustedNet = netFromGross(gross, group.aliquotaBp);
    const adjustedVat = gross - adjustedNet;
    const delta = adjustedNet - group.netCents;
    if (delta === 0 || Math.abs(adjustedVat - vatOnNet(adjustedNet, group.aliquotaBp)) > 1) {
      throw new DomainError("fatturapa_imposta_mismatch", "Imposta und Imponibile lassen sich nicht auf die SdI-Toleranz abstimmen", {
        rateBp: group.aliquotaBp,
        netCents: group.netCents,
        vatCents: group.vatCents,
      });
    }
    lines.push({
      description: "Arrotondamento IVA",
      sku: null,
      quantity: 1,
      unitPrice: centsToDecimal(delta),
      netCents: delta,
      aliquotaBp: group.aliquotaBp,
      natura: null,
      ossVat: null,
    });
    group.netCents = adjustedNet;
    group.vatCents = adjustedVat;
  }

  lines.forEach((line, index) => {
    const dettaglio = beni.ele("DettaglioLinee");
    el(dettaglio, "NumeroLinea", String(index + 1));
    const sku = line.sku ? toBasicLatin(line.sku, 35) : "";
    if (sku.length > 0) {
      const articolo = dettaglio.ele("CodiceArticolo");
      el(articolo, "CodiceTipo", "SKU");
      el(articolo, "CodiceValore", sku);
    }
    el(dettaglio, "Descrizione", toLatin1(line.description, 1000) || "-");
    el(dettaglio, "Quantita", `${line.quantity}.00`);
    el(dettaglio, "PrezzoUnitario", line.unitPrice);
    el(dettaglio, "PrezzoTotale", centsToDecimal(line.netCents));
    el(dettaglio, "AliquotaIVA", bpToPercent(line.aliquotaBp));
    if (line.natura) el(dettaglio, "Natura", line.natura);
    if (line.ossVat) {
      const altri = dettaglio.ele("AltriDatiGestionali");
      el(altri, "TipoDato", "IVA-OSS");
      el(altri, "RiferimentoTesto", `IVA ${input.taxCountry} ${bpToPercent(line.ossVat.rateBp)}%`);
      el(altri, "RiferimentoNumero", centsToDecimal(line.ossVat.vatCents));
    }
  });

  for (const group of [...groups.values()].sort((a, b) => b.aliquotaBp - a.aliquotaBp)) {
    const riepilogo = beni.ele("DatiRiepilogo");
    el(riepilogo, "AliquotaIVA", bpToPercent(group.aliquotaBp));
    if (group.natura) el(riepilogo, "Natura", group.natura);
    el(riepilogo, "ImponibileImporto", centsToDecimal(group.netCents));
    el(riepilogo, "Imposta", centsToDecimal(group.vatCents));
    if (group.natura === null) el(riepilogo, "EsigibilitaIVA", "I");
    else el(riepilogo, "RiferimentoNormativo", RIFERIMENTO_NORMATIVO[group.natura] ?? "Operazione non soggetta ad IVA");
  }

  // Zahlung: bereits vollstaendig per Karte beglichen bzw. auf die Karte erstattet.
  const pagamento = body.ele("DatiPagamento");
  el(pagamento, "CondizioniPagamento", "TP02");
  const dettaglioPagamento = pagamento.ele("DettaglioPagamento");
  el(dettaglioPagamento, "ModalitaPagamento", "MP08");
  el(dettaglioPagamento, "DataScadenzaPagamento", input.isoDate);
  el(dettaglioPagamento, "ImportoPagamento", centsToDecimal(sign * input.totalCents));

  return {
    xml: root.end({ prettyPrint: true }),
    filename: fatturapaFilename(seller.vatNumber, input.progressive),
  };
}
