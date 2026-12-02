/**
 * GPSR-Pruefregeln (Verordnung (EU) 2023/988) - rein, ohne Datenbank.
 *
 * Pflicht (blocking):
 * - Hersteller: Name, Postanschrift, elektronische Kontaktadresse (Art. 19 GPSR).
 * - Hersteller ausserhalb der EU bzw. Herstellerland nicht erkennbar: verantwortliche Person in der EU mit
 *   Name, Anschrift und Kontakt (Art. 16 GPSR).
 * - Warn- und Sicherheitshinweise in der Standardsprache des Shops (Italienisch).
 * - Mindestens ein Produktbild.
 * Hinweise (warning):
 * - Warnhinweise in weiteren Shop-Sprachen, Bildrechte ungeklaert, CE-Kennzeichnung je Kategorie pruefen,
 *   Sicherheitsdokument ohne gueltige https-Adresse.
 */
import type { ComplianceIssue, ComplianceStatus } from "@/server/contracts";
import { detectCountry } from "./country";

/** Kategorien, in denen typischerweise CE-pflichtige Waren liegen (Elektrogeraete, Funk, Werkzeug, Spielzeug). */
export const CE_HINT_CATEGORY_SLUGS: readonly string[] = [
  "multimedia",
  "accessori-computer",
  "accessori-smartphone",
  "accessori-auto-camion",
  "cucina",
  "casa-e-giardino",
  "utensili",
  "tempo-libero",
];

export type ImageRights = "unknown" | "supplier_licensed" | "own";

export type ComplianceInput = {
  status: "draft" | "active" | "archived";
  currentComplianceStatus: ComplianceStatus;
  manufacturerName: string | null;
  manufacturerAddress: string | null;
  manufacturerEmail: string | null;
  euResponsibleName: string | null;
  euResponsibleAddress: string | null;
  euResponsibleEmail: string | null;
  ceMarking: boolean | null;
  safetyDocUrl: string | null;
  /** Slugs der Kategorie und ihrer Oberkategorien. */
  categorySlugs: string[];
  imageCount: number;
  imageRights: ImageRights;
  /** Sprache -> Warnhinweise (leer/null = fehlt). */
  safetyWarnings: Partial<Record<string, string | null>>;
  defaultLocale: string;
  shopLocales: readonly string[];
};

const blank = (value: string | null | undefined): boolean => value === null || value === undefined || value.trim() === "";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function isContact(value: string | null): boolean {
  if (blank(value)) return false;
  const v = (value ?? "").trim();
  return EMAIL.test(v) || /^https:\/\/\S+\.\S+/.test(v);
}

function isHttps(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.length > 0;
  } catch {
    return false;
  }
}

export function evaluateCompliance(input: ComplianceInput): ComplianceIssue[] {
  const issues: ComplianceIssue[] = [];
  const add = (code: string, field: string | null, severity: ComplianceIssue["severity"], message?: string) =>
    issues.push({ code, field, severity, message: message ?? null });

  // Hersteller
  if (blank(input.manufacturerName)) add("manufacturer_name_missing", "manufacturerName", "blocking");
  if (blank(input.manufacturerAddress)) add("manufacturer_address_missing", "manufacturerAddress", "blocking");
  if (blank(input.manufacturerEmail)) add("manufacturer_contact_missing", "manufacturerEmail", "blocking");
  else if (!isContact(input.manufacturerEmail)) add("manufacturer_contact_invalid", "manufacturerEmail", "blocking");

  // Verantwortliche Person in der EU
  const country = detectCountry(input.manufacturerAddress);
  const manufacturerInEu = country?.eu === true;
  if (!manufacturerInEu) {
    if (country) add("manufacturer_outside_eu", "manufacturerAddress", "warning", country.code);
    else if (!blank(input.manufacturerAddress)) add("manufacturer_country_unknown", "manufacturerAddress", "warning");
    if (blank(input.euResponsibleName)) add("eu_responsible_name_missing", "euResponsibleName", "blocking");
    if (blank(input.euResponsibleAddress)) add("eu_responsible_address_missing", "euResponsibleAddress", "blocking");
    else {
      const euCountry = detectCountry(input.euResponsibleAddress);
      if (euCountry && !euCountry.eu) add("eu_responsible_outside_eu", "euResponsibleAddress", "blocking", euCountry.code);
    }
    if (blank(input.euResponsibleEmail)) add("eu_responsible_contact_missing", "euResponsibleEmail", "blocking");
    else if (!isContact(input.euResponsibleEmail)) add("eu_responsible_contact_invalid", "euResponsibleEmail", "blocking");
  }

  // Warn- und Sicherheitshinweise
  if (blank(input.safetyWarnings[input.defaultLocale])) {
    add("safety_warnings_missing", `translations.${input.defaultLocale}.safetyWarnings`, "blocking");
  }
  for (const locale of input.shopLocales) {
    if (locale === input.defaultLocale) continue;
    if (blank(input.safetyWarnings[locale])) add("safety_warnings_translation_missing", `translations.${locale}.safetyWarnings`, "warning", locale);
  }

  // Bilder und Bildrechte
  if (input.imageCount === 0) add("image_missing", "images", "blocking");
  else if (input.imageRights === "unknown") add("image_rights_unknown", "imageRights", "warning");

  // CE-Kennzeichnung (Hinweis je Kategorie)
  if (input.categorySlugs.some((slug) => CE_HINT_CATEGORY_SLUGS.includes(slug))) {
    if (input.ceMarking === null) add("ce_marking_unknown", "ceMarking", "warning");
    else if (input.ceMarking === false) add("ce_marking_absent", "ceMarking", "warning");
  }

  if (!blank(input.safetyDocUrl) && !isHttps((input.safetyDocUrl ?? "").trim())) add("safety_doc_url_invalid", "safetyDocUrl", "warning");

  return issues;
}

/**
 * Status aus den Befunden: ohne blocking-Befund "ok"; sonst "missing". Bei blockWithoutGpsr wird ein aktives
 * (oder bereits gesperrtes) Produkt mit blocking-Befund "blocked" und muss aus dem Verkauf genommen werden.
 */
export function complianceStatusFor(
  issues: readonly ComplianceIssue[],
  ctx: { status: ComplianceInput["status"]; currentComplianceStatus: ComplianceStatus; blockWithoutGpsr: boolean },
): ComplianceStatus {
  if (!issues.some((issue) => issue.severity === "blocking")) return "ok";
  if (ctx.blockWithoutGpsr && (ctx.status === "active" || ctx.currentComplianceStatus === "blocked")) return "blocked";
  return "missing";
}
