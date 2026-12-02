import { z } from "zod";
import { EU_COUNTRIES } from "@/lib/countries";
import { isIsoDate } from "./format";
import { parseAmountToCents } from "./inputs";

/** Vorschlaege fuer die Kategorie; die Kategorie selbst bleibt Freitext. */
export const EXPENSE_CATEGORY_SUGGESTIONS = [
  "Werbung und Marketing",
  "Software und Hosting",
  "Verpackung und Versandmaterial",
  "Steuerberatung und Rechtskosten",
  "Bank- und Zahlungsgebühren",
  "Büro und Arbeitsmittel",
  "Telekommunikation",
  "Versicherungen",
  "Sonstiges",
] as const;

/** Laender fuer "Land des Lieferanten": EU-Staaten und haeufige Sitzlaender von Dienstleistern ausserhalb der EU. */
export const EXPENSE_COUNTRIES: readonly string[] = [...EU_COUNTRIES, "CH", "GB", "NO", "US", "CA", "CN"];

const amount = (missingMessage: string | null) =>
  z
    .string()
    .trim()
    .transform((value, ctx) => {
      if (value === "") {
        if (missingMessage === null) return 0;
        ctx.addIssue({ code: "custom", message: missingMessage });
        return z.NEVER;
      }
      const cents = parseAmountToCents(value);
      if (cents === null) {
        ctx.addIssue({ code: "custom", message: "Bitte einen Betrag wie 123,45 eingeben (nicht negativ, höchstens zwei Nachkommastellen)." });
        return z.NEVER;
      }
      return cents;
    });

/**
 * Formular "Ausgabe" (Textwerte aus FormData) -> Eingabe fuer createExpense/updateExpense.
 * Betraege werden in Cent umgerechnet; der Gesamtbetrag ergibt sich im Modul aus Netto + IVA.
 */
export const expenseFormSchema = z
  .object({
    date: z.string().trim().refine(isIsoDate, "Bitte ein gültiges Datum wählen."),
    vendor: z.string().trim().min(1, "Bitte den Lieferanten angeben.").max(200, "Höchstens 200 Zeichen."),
    description: z.string().trim().min(1, "Bitte eine Beschreibung angeben.").max(500, "Höchstens 500 Zeichen."),
    category: z.string().trim().min(1, "Bitte eine Kategorie angeben.").max(100, "Höchstens 100 Zeichen."),
    documentNumber: z.string().trim().max(100, "Höchstens 100 Zeichen."),
    net: amount("Bitte den Nettobetrag angeben."),
    vat: amount(null),
    vendorCountry: z
      .string()
      .trim()
      .toUpperCase()
      .refine((value) => value === "" || /^[A-Z]{2}$/.test(value), "Bitte ein Land wählen."),
  })
  .superRefine((value, ctx) => {
    if (value.vat > 0 && value.net === 0) {
      ctx.addIssue({ code: "custom", path: ["net"], message: "Ohne Nettobetrag kann keine IVA anfallen." });
    }
  })
  .transform((value) => ({
    date: value.date,
    vendor: value.vendor,
    description: value.description,
    category: value.category,
    documentNumber: value.documentNumber === "" ? null : value.documentNumber,
    netCents: value.net,
    vatCents: value.vat,
    vendorCountry: value.vendorCountry === "" ? null : value.vendorCountry,
  }));

export type ExpenseFormValues = z.output<typeof expenseFormSchema>;
