import "server-only";
import { z } from "zod";
import { getDb } from "@/db";
import { settings as settingsTable } from "@/db/schema";
import { EU_COUNTRIES, SUPPORTED_LOCALES } from "@/lib/countries";
import { MEDIA_NAME_RE } from "@/lib/media";

/** manual = alles von Hand, semi = Vorschlaege mit Freigabe, autopilot = automatisch innerhalb der Limits. */
const CONTROL_MODES = ["manual", "semi", "autopilot"] as const;

/** Dateiname aus der Medienbibliothek oder leer. */
const mediaNameSchema = z.union([z.literal(""), z.string().regex(MEDIA_NAME_RE)]).default("");

/** Freitext je Shop-Sprache (fehlende Sprachen = leer). */
function localizedTextSchema(max: number) {
  return z
    .object(Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, z.string().max(max).default("")])) as Record<
      (typeof SUPPORTED_LOCALES)[number],
      z.ZodDefault<z.ZodString>
    >)
    .prefault({});
}

const addressSchema = z.object({
  line1: z.string().default(""),
  postalCode: z.string().default(""),
  city: z.string().default(""),
  province: z.string().default(""),
  country: z.string().length(2).default("IT"),
});

export const shopSettingsSchema = z.object({
  shop: z
    .object({
      name: z.string().default("OMLIVO"),
      tagline: z.string().default("INFINITE POSSIBILITIES"),
      defaultLocale: z.enum(SUPPORTED_LOCALES).default("it"),
      locales: z.array(z.enum(SUPPORTED_LOCALES)).min(1).default([...SUPPORTED_LOCALES]),
      supportEmail: z.string().default(""),
      /** Laender, in die geliefert wird. */
      shipToCountries: z.array(z.string().length(2)).default([...EU_COUNTRIES]),
      /** Minuten, nach denen unbezahlte Bestellungen storniert werden. */
      unpaidOrderTimeoutMinutes: z.number().int().min(15).default(120),
    })
    .prefault({}),
  company: z
    .object({
      legalName: z.string().default(""),
      /** Partita IVA ohne Laenderpraefix (11 Ziffern). */
      vatNumber: z.string().default(""),
      codiceFiscale: z.string().default(""),
      address: addressSchema.prefault({}),
      pec: z.string().default(""),
      email: z.string().default(""),
      phone: z.string().default(""),
      reaNumber: z.string().default(""),
      iban: z.string().default(""),
    })
    .prefault({}),
  tax: z
    .object({
      regime: z.enum(["forfettario", "ordinario"]).default("forfettario"),
      /** true, sobald beim OSS (Sportello Unico) registriert. */
      ossRegistered: z.boolean().default(false),
      /** Artikel- und Versandpreise verstehen sich inkl. Umsatzsteuer (EU-weit gleicher Endpreis). */
      pricesIncludeVat: z.boolean().default(true),
      /** EU-Schwelle fuer Fernverkaeufe in Cent (10.000 EUR). */
      ossThresholdCents: z.number().int().default(1_000_000),
      /** Forfettario: Umsatzgrenze in Cent (85.000 EUR) und Rentabilitaetskoeffizient in Basispunkten (Handel: 40 %). */
      forfettarioRevenueLimitCents: z.number().int().default(8_500_000),
      forfettarioCoefficientBp: z.number().int().default(4000),
      /** Imposta sostitutiva in Basispunkten (5 % Startphase, sonst 15 %). */
      forfettarioSubstituteTaxBp: z.number().int().default(1500),
      /** INPS-Beitragssatz (Gestione Commercianti) in Basispunkten, fuer die Schaetzung. */
      inpsRateBp: z.number().int().default(2448),
      /** Nummernkreise. */
      invoiceSeries: z.string().default("FT"),
      creditNoteSeries: z.string().default("NC"),
      receiptSeries: z.string().default("RC"),
      /** FatturaPA: fortlaufender Zaehler fuer Dateinamen (progressivo invio). */
      fatturapaProgressive: z.number().int().default(0),
    })
    .prefault({}),
  legal: z
    .object({
      /** Widerrufsfrist in Tagen (EU-Mindestfrist 14). */
      withdrawalDays: z.number().int().min(14).default(14),
      /** Link zur ODR-Plattform / Streitbeilegungshinweis, Freitext je Sprache optional. */
      extraImprint: z.string().default(""),
    })
    .prefault({}),

  /* ---------------------------------------------------------------- */
  /* NEXORA 1.0                                                        */
  /* ---------------------------------------------------------------- */

  /**
   * Control Center (Modul control). Sicherer Grundzustand: Modus manual, alle Limits 0.
   * Limit 0 bedeutet "gesperrt, bis der Eigentuemer einen Wert setzt" - ohne ausdrueckliche Freigabe
   * loest der Autopilot also KEINE Lieferantenbestellung und keine Werbeausgabe aus.
   */
  control: z
    .object({
      mode: z.enum(CONTROL_MODES).default("manual"),
      /** Not-Aus: true = Bereich gestoppt. */
      killSwitches: z
        .object({
          purchaseOrders: z.boolean().default(false),
          sales: z.boolean().default(false),
          adSpend: z.boolean().default(false),
        })
        .prefault({}),
      /** Ausgabenlimits in Cent; 0 = automatisch nichts erlaubt (manuelle Freigabe noetig). */
      limits: z
        .object({
          dailySpendCents: z.number().int().min(0).default(0),
          monthlySpendCents: z.number().int().min(0).default(0),
          maxPurchaseOrderCents: z.number().int().min(0).default(0),
          /** Mindestreserve auf dem Konto; unterhalb davon keine automatischen Ausgaben. */
          minLiquidityReserveCents: z.number().int().min(0).default(0),
        })
        .prefault({}),
      requireApproval: z
        .object({
          /** Neue Produkte nur nach Freigabe veroeffentlichen. */
          newProducts: z.boolean().default(true),
          /** Lieferantenbestellungen ab diesem Betrag (Cent) brauchen eine Freigabe; 0 = jede Bestellung. */
          purchaseOrdersAboveCents: z.number().int().min(0).default(0),
        })
        .prefault({}),
    })
    .prefault({}),

  /** Profit Engine: Standardwerte, wenn keine Preisregel greift. null = nicht gesetzt (Rentabilitaet unbekannt). */
  pricing: z
    .object({
      defaultMinProfitCents: z.number().int().min(0).nullable().default(null),
      defaultMinMarginBp: z.number().int().min(0).max(10_000).nullable().default(null),
      /** Verkauf mit negativem Deckungsbeitrag sperren. */
      blockNegativeMargin: z.boolean().default(true),
    })
    .prefault({}),

  /**
   * Ruecklagen (Cashflow) in Basispunkten vom Umsatz bzw. fester Monatsbetrag. 0 = vom Betreiber noch nicht
   * festgelegt; der Cashflow weist das als "nicht festgelegt" aus statt eine Zahl zu erfinden.
   */
  reserves: z
    .object({
      taxReserveBp: z.number().int().min(0).max(10_000).default(0),
      socialReserveBp: z.number().int().min(0).max(10_000).default(0),
      refundReserveBp: z.number().int().min(0).max(10_000).default(0),
      chargebackReserveBp: z.number().int().min(0).max(10_000).default(0),
      fixedCostsMonthlyCents: z.number().int().min(0).default(0),
    })
    .prefault({}),

  /** Benachrichtigungen. Der Telegram-Bot-Token steht NICHT hier, sondern in TELEGRAM_BOT_TOKEN (Umgebung). */
  notifications: z
    .object({
      telegramEnabled: z.boolean().default(false),
      telegramChatId: z.string().max(64).default(""),
      /** Empfaenger fuer Verwaltungsbenachrichtigungen; leer = shop.supportEmail bzw. company.email. */
      emailAdmin: z.string().max(254).default(""),
    })
    .prefault({}),

  marketing: z
    .object({
      /** Warenkorbabbruch-Mails: nur an Adressen mit gueltiger Werbeeinwilligung. */
      abandonedCartEnabled: z.boolean().default(false),
      abandonedCartDelayMinutes: z.number().int().min(30).max(10_080).default(180),
    })
    .prefault({}),

  compliance: z
    .object({
      /** Produkte ohne vollstaendige GPSR-Angaben nicht verkaufen. */
      blockWithoutGpsr: z.boolean().default(true),
    })
    .prefault({}),

  /**
   * Gestaltung der Startseite mit eigenen Bildern aus der Medienbibliothek (Dateiname, leer = nicht gesetzt).
   * Ohne Bild bzw. ohne Text erscheint der jeweilige Teil nicht - es gibt keine Platzhalter.
   */
  storefront: z
    .object({
      hero: z
        .object({
          image: mediaNameSchema,
          /** Wie deutlich das Hintergrundbild hinter dem Logo sichtbar ist. */
          intensity: z.enum(["subtle", "medium", "strong"]).default("medium"),
        })
        .prefault({}),
      brand: z
        .object({
          image: mediaNameSchema,
          /** Texte je Sprache; fehlt eine Sprache, gilt die Standardsprache des Shops. */
          eyebrow: localizedTextSchema(60),
          title: localizedTextSchema(120),
          text: localizedTextSchema(600),
        })
        .prefault({}),
    })
    .prefault({}),
});

/** Betriebsmodi des Control Centers. */
export { CONTROL_MODES };
export type ControlMode = (typeof CONTROL_MODES)[number];

export type ShopSettings = z.infer<typeof shopSettingsSchema>;

const KEY = "shop";

export async function getSettings(): Promise<ShopSettings> {
  const db = await getDb();
  const rows = await db.select().from(settingsTable);
  const row = rows.find((r) => r.key === KEY);
  return shopSettingsSchema.parse(row?.value ?? {});
}

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? (T[K] extends unknown[] ? T[K] : DeepPartial<T[K]>) : T[K] };

function merge(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    const cur = out[k];
    if (v && typeof v === "object" && !Array.isArray(v) && cur && typeof cur === "object" && !Array.isArray(cur)) {
      out[k] = merge(cur as Record<string, unknown>, v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

/** Aendert Einstellungen (tiefes Zusammenfuehren) und validiert das Ergebnis. */
export async function updateSettings(patch: DeepPartial<ShopSettings>): Promise<ShopSettings> {
  const db = await getDb();
  const current = await getSettings();
  const next = shopSettingsSchema.parse(merge(current as Record<string, unknown>, patch as Record<string, unknown>));
  await db
    .insert(settingsTable)
    .values({ key: KEY, value: next })
    .onConflictDoUpdate({ target: settingsTable.key, set: { value: next, updatedAt: new Date() } });
  return next;
}
