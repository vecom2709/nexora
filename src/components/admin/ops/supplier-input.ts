import { z } from "zod";

/**
 * Umwandlung des Lieferantenformulars in die Eingabe von suppliers.createSupplier / updateSupplier.
 * Reine Funktionen; Zugangsdaten werden nur geschrieben, nie gelesen.
 */

export const SUPPLIER_TYPES = [
  { value: "manual", label: "Manuell", description: "Kein Feed. Bestellungen per E-Mail oder von Hand." },
  { value: "csv_feed", label: "CSV-Feed", description: "Artikel, Bestand und Preise aus einer CSV-Datei (URL oder Upload)." },
  { value: "xml_feed", label: "XML-Feed", description: "Artikel, Bestand und Preise aus einer XML-Datei (URL oder Upload)." },
  { value: "api", label: "API-Adapter", description: "Anbindung über einen in der Installation registrierten Adapter." },
] as const;

export type SupplierTypeValue = (typeof SUPPLIER_TYPES)[number]["value"];

export function supplierTypeLabel(type: string): string {
  return SUPPLIER_TYPES.find((t) => t.value === type)?.label ?? type;
}

export const CREDENTIAL_MODES = [
  { value: "keep", label: "Unverändert lassen" },
  { value: "basic", label: "Benutzername und Passwort (HTTP Basic)" },
  { value: "bearer", label: "Bearer-Token" },
  { value: "header", label: "Eigener HTTP-Header" },
  { value: "custom", label: "Freie Schlüssel/Wert-Paare (API-Adapter)" },
  { value: "clear", label: "Hinterlegte Zugangsdaten löschen" },
] as const;

export type CredentialMode = (typeof CREDENTIAL_MODES)[number]["value"];

export const SYNC_INTERVALS = [
  { value: "0", label: "Aus (nur manuell)" },
  { value: "15", label: "Alle 15 Minuten" },
  { value: "30", label: "Alle 30 Minuten" },
  { value: "60", label: "Stündlich" },
  { value: "180", label: "Alle 3 Stunden" },
  { value: "360", label: "Alle 6 Stunden" },
  { value: "720", label: "Alle 12 Stunden" },
  { value: "1440", label: "Täglich" },
] as const;

const text = (max: number) => z.string().trim().max(max, `Höchstens ${max} Zeichen.`).default("");

const intField = (min: number, max: number, message: string) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,6}$/, message)
    .transform((value) => Number.parseInt(value, 10))
    .refine((value) => value >= min && value <= max, message);

const formSchema = z
  .object({
    code: z.string().trim().regex(/^[A-Za-z0-9_-]{1,32}$/, "1–32 Zeichen: Buchstaben, Ziffern, _ und -."),
    name: z.string().trim().min(1, "Bitte einen Namen angeben.").max(200, "Höchstens 200 Zeichen."),
    type: z.enum(["manual", "csv_feed", "xml_feed", "api"], "Bitte einen Typ wählen."),
    adapter: text(64),
    orderEmail: z.union([z.literal(""), z.email("Bitte eine gültige E-Mail-Adresse angeben.").max(254)]).default(""),
    feedUrl: text(2000),
    country: z.union([z.literal(""), z.string().trim().regex(/^[A-Za-z]{2}$/, "ISO-Ländercode mit zwei Buchstaben, z. B. IT.")]).default(""),
    vatNumber: text(32),
    leadTimeDays: intField(0, 365, "Ganze Zahl zwischen 0 und 365."),
    syncIntervalMinutes: intField(0, 43_200, "Ganze Zahl zwischen 0 und 43200 (30 Tage)."),
    autoForward: z.boolean(),
    active: z.boolean(),
    notes: text(5000),
    credentialMode: z.enum(["keep", "basic", "bearer", "header", "custom", "clear"]).default("keep"),
    credUsername: z.string().max(200).default(""),
    credPassword: z.string().max(4000).default(""),
    credToken: z.string().max(4000).default(""),
    credHeaderName: z.string().trim().max(100).default(""),
    credHeaderValue: z.string().max(4000).default(""),
    credCustom: z.string().max(20_000).default(""),
  })
  .superRefine((value, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (value.type === "api" && value.adapter === "") issue("adapter", "Für den Typ „API-Adapter“ bitte einen Adapter wählen.");
    if (value.feedUrl !== "") {
      let valid = false;
      try {
        const url = new URL(value.feedUrl);
        valid = (url.protocol === "http:" || url.protocol === "https:") && url.username === "" && url.password === "";
      } catch {
        valid = false;
      }
      if (!valid) issue("feedUrl", "Vollständige http(s)-Adresse ohne eingebettete Zugangsdaten angeben.");
    }
    if (value.syncIntervalMinutes > 0 && (value.type === "csv_feed" || value.type === "xml_feed") && value.feedUrl === "") {
      issue("feedUrl", "Für die automatische Synchronisation wird eine Feed-URL benötigt.");
    }
    if (value.credentialMode === "basic") {
      if (value.credUsername.trim() === "") issue("credUsername", "Bitte den Benutzernamen angeben.");
      if (value.credPassword === "") issue("credPassword", "Bitte das Passwort angeben.");
    }
    if (value.credentialMode === "bearer" && value.credToken.trim() === "") issue("credToken", "Bitte das Token angeben.");
    if (value.credentialMode === "header") {
      if (!/^[A-Za-z0-9-]+$/.test(value.credHeaderName)) issue("credHeaderName", "Header-Name aus Buchstaben, Ziffern und Bindestrich.");
      if (value.credHeaderValue === "") issue("credHeaderValue", "Bitte den Wert des Headers angeben.");
    }
    if (value.credentialMode === "custom" && parseKeyValueLines(value.credCustom) === null) {
      issue("credCustom", "Eine Zeile je Eintrag im Format schluessel=wert (mindestens ein Eintrag).");
    }
  });

/** "a=b" je Zeile -> Objekt; null bei ungueltigem Format oder ohne Eintrag. Leerzeilen und #-Kommentare werden ignoriert. */
export function parseKeyValueLines(input: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const rawLine of input.split(/\r\n|\n|\r/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const index = line.indexOf("=");
    if (index <= 0) return null;
    const key = line.slice(0, index).trim();
    if (key === "" || key.length > 100) return null;
    out[key] = line.slice(index + 1).trim();
  }
  return Object.keys(out).length > 0 ? out : null;
}

export type SupplierFormInput = {
  code: string;
  name: string;
  type: SupplierTypeValue;
  adapter: string | null;
  orderEmail: string | null;
  feedUrl: string | null;
  country: string | null;
  vatNumber: string | null;
  leadTimeDays: number;
  syncIntervalMinutes: number;
  autoForward: boolean;
  active: boolean;
  notes: string | null;
  /** undefined = unveraendert, null = loeschen, Objekt = ersetzen. */
  credentials?: Record<string, string> | null;
};

const TEXT_FIELDS = [
  "code",
  "name",
  "type",
  "adapter",
  "orderEmail",
  "feedUrl",
  "country",
  "vatNumber",
  "leadTimeDays",
  "syncIntervalMinutes",
  "notes",
  "credentialMode",
  "credUsername",
  "credPassword",
  "credToken",
  "credHeaderName",
  "credHeaderValue",
  "credCustom",
] as const;

/** Formulardaten -> Eingabe fuer das Lieferantenmodul. Wirft ZodError mit den Feldnamen des Formulars als Pfad. */
export function parseSupplierForm(formData: FormData): SupplierFormInput {
  const raw: Record<string, unknown> = {
    autoForward: formData.get("autoForward") === "on",
    active: formData.get("active") === "on",
  };
  for (const key of TEXT_FIELDS) {
    const value = formData.get(key);
    if (typeof value === "string") raw[key] = value;
  }
  const data = formSchema.parse(raw);

  let credentials: Record<string, string> | null | undefined;
  switch (data.credentialMode) {
    case "basic":
      credentials = { username: data.credUsername.trim(), password: data.credPassword };
      break;
    case "bearer":
      credentials = { bearerToken: data.credToken.trim() };
      break;
    case "header":
      credentials = { headerName: data.credHeaderName, headerValue: data.credHeaderValue };
      break;
    case "custom":
      credentials = parseKeyValueLines(data.credCustom) ?? undefined;
      break;
    case "clear":
      credentials = null;
      break;
    default:
      credentials = undefined;
  }

  const input: SupplierFormInput = {
    code: data.code.toUpperCase(),
    name: data.name,
    type: data.type,
    adapter: data.type === "api" ? data.adapter : null,
    orderEmail: data.orderEmail || null,
    feedUrl: data.feedUrl || null,
    country: data.country ? data.country.toUpperCase() : null,
    vatNumber: data.vatNumber || null,
    leadTimeDays: data.leadTimeDays,
    syncIntervalMinutes: data.syncIntervalMinutes,
    autoForward: data.autoForward,
    active: data.active,
    notes: data.notes || null,
  };
  if (credentials !== undefined) input.credentials = credentials;
  return input;
}
