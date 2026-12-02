/**
 * Jeder in src/server/** geworfene DomainError-Code ist in allen fuenf Sprachen uebersetzt
 * und in KNOWN_ERROR_CODES eingetragen - sonst saehe der Kunde nur den allgemeinen Fallback-Text.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "@/lib/countries";
import { KNOWN_ERROR_CODES } from "@/lib/ui/errors";

const SERVER_DIR = path.join(process.cwd(), "src", "server");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.ts$/.test(entry.name) && !/\.test\.ts$|^test-(support|helpers)\.ts$/.test(entry.name) ? [full] : [];
  });
}

/** Codes, die nicht als Literal im Konstruktor stehen (Rabattpruefung liefert den Grund als Wert). */
const DYNAMIC_CODES = ["discount_not_found", "discount_inactive", "discount_not_started", "discount_expired", "discount_exhausted", "discount_min_order"];

function thrownCodes(): { codes: Set<string>; dynamic: string[] } {
  const codes = new Set<string>(DYNAMIC_CODES);
  const dynamic: string[] = [];
  for (const file of sourceFiles(SERVER_DIR)) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/(?:new DomainError|(?<!function )toDomainError)\(\s*([^,)\n]+)/g)) {
      const argument = (match[1] ?? "").trim();
      const literal = /^"([a-z_0-9]+)"$/.exec(argument);
      if (literal?.[1]) codes.add(literal[1]);
      else dynamic.push(`${path.relative(process.cwd(), file).split(path.sep).join("/")}: ${argument}`);
    }
  }
  return { codes, dynamic };
}

describe("Fehlercodes der Fachmodule", () => {
  const { codes, dynamic } = thrownCodes();

  it("findet die Codes im Quelltext und kennt jede Stelle mit berechnetem Code", () => {
    expect(codes.size).toBeGreaterThan(120);
    // Neue Stellen mit berechnetem Code muessen hier bewusst aufgenommen (und ihre Werte uebersetzt) werden.
    expect(dynamic.sort()).toEqual([
      "src/server/checkout/cart.ts: check.reason",
      "src/server/payments/index.ts: code",
      "src/server/payments/index.ts: code",
    ]);
  });

  it("sind vollstaendig in KNOWN_ERROR_CODES eingetragen", () => {
    const known = new Set<string>(KNOWN_ERROR_CODES);
    expect([...codes].filter((code) => !known.has(code)).sort()).toEqual([]);
    expect(known.size).toBe(KNOWN_ERROR_CODES.length);
  });

  it.each(SUPPORTED_LOCALES)("sind in %s uebersetzt", (locale) => {
    const messages = JSON.parse(readFileSync(path.join(process.cwd(), "messages", locale, "errors.json"), "utf8")) as { codes: Record<string, string> };
    const missing = KNOWN_ERROR_CODES.filter((code) => typeof messages.codes[code] !== "string" || messages.codes[code]!.trim().length < 5);
    expect(missing).toEqual([]);
    // Keine verwaisten Eintraege und keine Platzhalter.
    expect(Object.keys(messages.codes).filter((code) => !(KNOWN_ERROR_CODES as readonly string[]).includes(code))).toEqual([]);
    for (const text of Object.values(messages.codes)) expect(text).not.toMatch(/\bTODO\b|\{|\}|lorem ipsum/);
  });
});
