import { XMLParser, XMLValidator } from "fast-xml-parser";
import { DomainError } from "@/server/contracts";
import {
  MAX_STATEMENT_ROWS,
  cleanText,
  normalizeCurrency,
  parseAmountToCents,
  parseDateToKey,
  type ParsedBankRow,
  type ParsedStatement,
} from "./parse-shared";

/**
 * Kontoauszug im ISO-20022-Format CAMT.053 (BkToCstmrStmt), Versionen 001.02 bis 001.13.
 * Beruecksichtigt nur gebuchte Umsaetze (Status BOOK bzw. ohne Status). Namensraeume werden ignoriert.
 */

type Node = Record<string, unknown>;

const ARRAY_TAGS = new Set(["Stmt", "Ntry", "Bal", "NtryDtls", "TxDtls", "Ustrd", "Strd"]);

function asNode(value: unknown): Node | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Node) : null;
}

function list(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function child(node: unknown, ...path: string[]): unknown {
  let current: unknown = node;
  for (const key of path) {
    const n = asNode(Array.isArray(current) ? current[0] : current);
    if (!n) return undefined;
    current = n[key];
  }
  return current;
}

function text(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" || typeof value === "number") return String(value);
  const n = asNode(value);
  if (n && "#text" in n) return text(n["#text"]);
  return null;
}

/** Datum aus <Dt> oder <DtTm>. */
function dateOf(node: unknown): string | null {
  const dt = text(child(node, "Dt")) ?? text(child(node, "DtTm"));
  return dt ? parseDateToKey(dt.slice(0, 10), "ymd") : null;
}

/** Betrag + Vorzeichen (CdtDbtInd) in Cent. */
function signedAmount(node: unknown): { cents: number; currency: string | null } | null {
  const amt = child(node, "Amt");
  const raw = text(amt);
  if (raw === null) return null;
  const cents = parseAmountToCents(raw, ".");
  if (cents === null) return null;
  const indicator = text(child(node, "CdtDbtInd"));
  const currency = normalizeCurrency(text(asNode(amt)?.["@_Ccy"]));
  return { cents: indicator === "DBIT" ? -Math.abs(cents) : Math.abs(cents), currency };
}

function partyName(party: unknown): string | null {
  // Ab Version 001.08 steckt der Name unter Pty.
  return text(child(party, "Nm")) ?? text(child(party, "Pty", "Nm"));
}

export function parseCamt053(content: string): ParsedStatement {
  const xml = content.replace(/^﻿/, "").trim();
  // Keine DTD/Entitaeten (Schutz vor Entity-Expansion); CAMT-Dateien enthalten nie eine DTD.
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new DomainError("bank_file_invalid", "XML mit DTD/Entitaeten wird nicht verarbeitet.");
  const valid = XMLValidator.validate(xml);
  if (valid !== true) throw new DomainError("bank_file_invalid", `XML ungueltig: ${valid.err.msg.slice(0, 200)} (Zeile ${valid.err.line})`);

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    removeNSPrefix: true,
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: true,
    processEntities: false,
    isArray: (name) => ARRAY_TAGS.has(name),
  });
  const doc = parser.parse(xml) as Node;
  const root = child(doc, "Document", "BkToCstmrStmt");
  const statements = list(child(root, "Stmt"));
  if (!root || statements.length === 0) {
    throw new DomainError("bank_file_invalid", "Kein CAMT.053-Kontoauszug (Document/BkToCstmrStmt/Stmt fehlt).");
  }

  const rows: ParsedBankRow[] = [];
  const errors: { line: number; message: string }[] = [];
  let iban: string | null = null;
  let closingBalance: ParsedStatement["closingBalance"] = null;
  let counter = 0;

  for (const stmt of statements) {
    iban ??= text(child(stmt, "Acct", "Id", "IBAN"))?.replace(/\s+/g, "").toUpperCase().slice(0, 34) ?? null;
    for (const bal of list(child(stmt, "Bal"))) {
      const code = text(child(bal, "Tp", "CdOrPrtry", "Cd"));
      if (code !== "CLBD") continue;
      const amount = signedAmount(bal);
      const date = dateOf(child(bal, "Dt"));
      if (amount && date && (!closingBalance || date >= closingBalance.date)) closingBalance = { amountCents: amount.cents, date };
    }
    for (const entry of list(child(stmt, "Ntry"))) {
      counter++;
      if (counter > MAX_STATEMENT_ROWS) {
        throw new DomainError("bank_file_invalid", `Zu viele Buchungen (hoechstens ${MAX_STATEMENT_ROWS}).`);
      }
      const status = text(child(entry, "Sts", "Cd")) ?? text(child(entry, "Sts"));
      if (status && status !== "BOOK") continue;
      const amount = signedAmount(entry);
      const bookingDate = dateOf(child(entry, "BookgDt")) ?? dateOf(child(entry, "ValDt"));
      if (!amount) {
        errors.push({ line: counter, message: "Betrag fehlt oder ist ungueltig" });
        continue;
      }
      if (!bookingDate) {
        errors.push({ line: counter, message: "Buchungsdatum fehlt" });
        continue;
      }
      if (amount.cents === 0) continue;
      const tx = list(child(entry, "NtryDtls")).flatMap((d) => list(child(d, "TxDtls")))[0];
      const remittance = list(child(tx, "RmtInf", "Ustrd"))
        .map((u) => text(u))
        .filter((u): u is string => !!u)
        .join(" ");
      const counterpartyNode = amount.cents > 0 ? child(tx, "RltdPties", "Dbtr") : child(tx, "RltdPties", "Cdtr");
      const reference =
        text(child(tx, "Refs", "EndToEndId")) ??
        text(child(tx, "Refs", "AcctSvcrRef")) ??
        text(child(entry, "AcctSvcrRef")) ??
        text(child(entry, "NtryRef"));
      rows.push({
        line: counter,
        bookingDate,
        valueDate: dateOf(child(entry, "ValDt")),
        amountCents: amount.cents,
        currency: amount.currency ?? "EUR",
        counterparty: cleanText(partyName(counterpartyNode), 300),
        description: cleanText(remittance || text(child(entry, "AddtlNtryInf")), 1000),
        reference: reference && reference !== "NOTPROVIDED" ? cleanText(reference, 200) : null,
      });
    }
  }
  return { iban, rows, closingBalance, errors };
}
