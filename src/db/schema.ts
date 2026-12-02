/**
 * Zentrales Datenbankschema (PostgreSQL, Drizzle ORM).
 *
 * Konventionen:
 * - Geldbetraege: Integer in Cent (EUR). Niemals Fliesskomma.
 * - Steuersaetze: Basispunkte (2200 = 22,00 %).
 * - Laender: ISO 3166-1 alpha-2 in Grossbuchstaben (Griechenland = "GR", nicht "EL").
 * - Zeitstempel: timestamptz.
 *
 * Aenderungen an dieser Datei erfolgen ausschliesslich zentral (Architektur),
 * danach `npm run db:generate`.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });

/* ------------------------------------------------------------------ */
/* Enums                                                               */
/* ------------------------------------------------------------------ */

/**
 * Rollen. Backoffice-Rollen: owner (Eigentuemer), admin, staff (Kundenservice, gleichwertig support),
 * support, accounting (Buchhaltung), commercialista (Steuerberater, nur lesend).
 * Berechtigungen: src/server/auth/permissions.ts.
 */
export const userRole = pgEnum("user_role", ["customer", "staff", "admin", "owner", "accounting", "support", "commercialista"]);
/** Sprache der Verwaltung (Deutsch oder Italienisch). */
export const adminLocale = pgEnum("admin_locale", ["de", "it"]);
export const productStatus = pgEnum("product_status", ["draft", "active", "archived"]);
export const vatClass = pgEnum("vat_class", ["standard", "reduced", "super_reduced", "zero"]);
export const supplierType = pgEnum("supplier_type", ["manual", "csv_feed", "xml_feed", "api"]);
export const orderStatus = pgEnum("order_status", [
  "pending_payment",
  "paid",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
  "partially_refunded",
]);
export const customerType = pgEnum("customer_type", ["b2c", "b2b"]);
export const paymentStatus = pgEnum("payment_status", ["pending", "succeeded", "failed", "refunded", "partially_refunded"]);
export const refundStatus = pgEnum("refund_status", ["pending", "succeeded", "failed"]);
export const purchaseOrderStatus = pgEnum("purchase_order_status", [
  "pending",
  "sent",
  "confirmed",
  "shipped",
  "delivered",
  "cancelled",
  "failed",
]);
export const invoiceType = pgEnum("invoice_type", ["invoice", "credit_note", "receipt"]);
export const sdiStatus = pgEnum("sdi_status", ["not_required", "pending", "exported", "sent", "delivered", "rejected"]);
export const taxRegime = pgEnum("tax_regime", ["forfettario", "ordinario"]);
export const ledgerType = pgEnum("ledger_type", [
  "sale",
  "refund",
  "stripe_fee",
  "supplier_cost",
  "shipping_cost",
  "expense",
  "tax_payment",
  "payout",
  "other",
]);
export const jobStatus = pgEnum("job_status", ["pending", "running", "done", "failed", "dead"]);
export const discountType = pgEnum("discount_type", ["percent", "fixed"]);
export const syncStatus = pgEnum("sync_status", ["running", "succeeded", "failed"]);
export const emailStatus = pgEnum("email_status", ["queued", "sent", "failed", "logged_only"]);
export const gdprRequestType = pgEnum("gdpr_request_type", ["export", "erasure"]);
export const gdprRequestStatus = pgEnum("gdpr_request_status", ["pending", "completed", "rejected"]);

/* NEXORA 1.0 */
export const complianceStatus = pgEnum("compliance_status", ["ok", "missing", "blocked"]);
export const approvalState = pgEnum("approval_state", ["none", "pending", "approved", "rejected"]);
export const pricingRuleScope = pgEnum("pricing_rule_scope", ["global", "category"]);
/** Preisendung: keine, ,90 / ,99 / ,00. */
export const priceRounding = pgEnum("price_rounding", ["none", "x90", "x99", "x00"]);
export const imageRights = pgEnum("image_rights", ["unknown", "supplier_licensed", "own"]);
export const candidateStatus = pgEnum("candidate_status", ["new", "shortlisted", "rejected", "imported"]);
export const reviewStatus = pgEnum("review_status", ["pending", "published", "rejected"]);
export const ticketType = pgEnum("ticket_type", ["question", "complaint", "delivery", "return", "payment", "other"]);
export const ticketStatus = pgEnum("ticket_status", ["open", "waiting_customer", "waiting_staff", "resolved", "closed"]);
export const ticketPriority = pgEnum("ticket_priority", ["low", "normal", "high", "urgent"]);
export const ticketChannel = pgEnum("ticket_channel", ["web", "email", "chat", "whatsapp"]);
export const ticketAuthorType = pgEnum("ticket_author_type", ["customer", "staff", "assistant", "system"]);
export const returnKind = pgEnum("return_kind", ["return", "complaint"]);
export const returnStatus = pgEnum("return_status", ["requested", "approved", "rejected", "received", "refunded", "closed"]);
export const eventSeverity = pgEnum("event_severity", ["info", "warning", "critical"]);
export const bankImportFormat = pgEnum("bank_import_format", ["csv", "camt053"]);
export const taxDeadlineStatus = pgEnum("tax_deadline_status", ["open", "prepared", "paid", "skipped"]);
export const f24Status = pgEnum("f24_status", ["draft", "approved_by_owner", "paid_externally"]);
export const campaignStatus = pgEnum("campaign_status", ["draft", "scheduled", "active", "ended"]);
export const contentDraftKind = pgEnum("content_draft_kind", ["social", "email", "video_script"]);
export const contentDraftStatus = pgEnum("content_draft_status", ["draft", "approved", "published_manually"]);
export const errorLevel = pgEnum("error_level", ["warning", "error", "fatal"]);
export const runStatus = pgEnum("run_status", ["running", "succeeded", "failed"]);

/* ------------------------------------------------------------------ */
/* Gemeinsame JSON-Typen                                               */
/* ------------------------------------------------------------------ */

export type AddressSnapshot = {
  name: string;
  company?: string | null;
  line1: string;
  line2?: string | null;
  postalCode: string;
  city: string;
  /** Provinz-/Bundeslandkuerzel, in Italien z. B. "MI". */
  province?: string | null;
  country: string;
  phone?: string | null;
};

export type TaxBreakdownLine = {
  /** Steuersatz in Basispunkten. */
  rateBp: number;
  netCents: number;
  vatCents: number;
  grossCents: number;
};

export type InvoiceLine = {
  description: string;
  sku?: string | null;
  quantity: number;
  unitNetCents: number;
  netCents: number;
  rateBp: number;
  vatCents: number;
  grossCents: number;
  /** FatturaPA "Natura" (z. B. N2.2 forfettario, N3.2 innergemeinschaftlich, N7 OSS). */
  natura?: string | null;
};

export type InvoiceCustomerSnapshot = {
  type: "b2c" | "b2b";
  name: string;
  company?: string | null;
  email: string;
  address: AddressSnapshot;
  vatNumber?: string | null;
  codiceFiscale?: string | null;
  sdiCode?: string | null;
  pec?: string | null;
};

export type FeedMapping = {
  /** CSV: Trennzeichen. */
  delimiter?: string;
  /** XML: Pfad zum Artikel-Knoten, z. B. "catalog.products.product". */
  itemPath?: string;
  /** Zielfeld -> Quellspalte/-pfad. */
  fields: {
    supplierSku: string;
    name?: string;
    description?: string;
    costCents?: string;
    /** Falls die Quelle Dezimalpreise liefert (z. B. "12,50"). */
    costDecimal?: string;
    stock?: string;
    ean?: string;
    imageUrl?: string;
    weightGrams?: string;
    brand?: string;
    category?: string;
  };
  /** Aufschlag auf den Einkaufspreis zur automatischen Preisbildung, in Basispunkten. */
  markupBp?: number;
  /** Neue Artikel automatisch als Entwurf anlegen. */
  createMissing?: boolean;
};

/** Ein Befund der Compliance-Pruefung (stabiler Code, UI uebersetzt). */
export type ComplianceIssue = {
  code: string;
  /** Betroffenes Feld, z. B. "manufacturerName" oder "translations.it.safetyWarnings". */
  field?: string | null;
  severity: "blocking" | "warning";
  message?: string | null;
};

/**
 * Aufschluesselung eines Scores (Opportunity Score, Kandidaten-Score). Jeder Faktor mit Gewicht und Wert;
 * value null = unbekannt (fliesst nicht als 0 ein, sondern wird ausgewiesen).
 */
export type ScoreBreakdown = {
  version: number;
  factors: { key: string; weight: number; value: number | null; note?: string | null }[];
  /** Schluessel der Faktoren, die mangels Daten unbekannt sind. */
  unknown: string[];
};

export type TicketAttachment = { name: string; url: string; contentType?: string | null; sizeBytes?: number | null };

/** Zeile eines F24-Entwurfs (Modello F24). */
export type F24Line = {
  section: "erario" | "inps" | "regioni" | "imu" | "altri";
  /** Codice tributo bzw. Causale contributo. */
  taxCode: string;
  /** Rateazione / Monat bzw. Zeitraum laut Formular, z. B. "0101" oder "06". */
  installment?: string | null;
  referenceYear: string;
  debitCents: number;
  creditCents: number;
  description?: string | null;
};

/* ------------------------------------------------------------------ */
/* Einstellungen, Benutzer, Sicherheit                                 */
/* ------------------------------------------------------------------ */

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: updatedAt(),
});

export const users = pgTable(
  "users",
  {
    id: id(),
    email: text("email").notNull(),
    passwordHash: text("password_hash"),
    role: userRole("role").notNull().default("customer"),
    name: text("name"),
    locale: text("locale").notNull().default("it"),
    /** Base32-TOTP-Geheimnis, verschluesselt mit APP_SECRET (nur staff/admin). */
    totpSecretEncrypted: text("totp_secret_encrypted"),
    totpEnabledAt: ts("totp_enabled_at"),
    failedLogins: integer("failed_logins").notNull().default(0),
    lockedUntil: ts("locked_until"),
    emailVerifiedAt: ts("email_verified_at"),
    marketingConsentAt: ts("marketing_consent_at"),
    /** Vom Kunden ausdruecklich gewaehlte Shop-Sprache (Kundenportal); null = nicht gewaehlt, es gilt `locale`. */
    preferredLocale: text("preferred_locale"),
    /** Sprache der Verwaltung (nur Backoffice-Rollen); null = Cookie admin_locale bzw. Deutsch. */
    adminLocale: adminLocale("admin_locale"),
    /** Soft-Delete / DSGVO-Loeschung (personenbezogene Felder werden anonymisiert). */
    deletedAt: ts("deleted_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("users_email_uq").on(sql`lower(${t.email})`)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    /** SHA-256 des Session-Tokens; das Token selbst steht nur im Cookie. */
    tokenHash: text("token_hash").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** true, sobald bei aktivem TOTP der zweite Faktor bestaetigt wurde. */
    mfaVerified: boolean("mfa_verified").notNull().default(false),
    expiresAt: ts("expires_at").notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sessions_token_uq").on(t.tokenHash), index("sessions_user_idx").on(t.userId)],
);

export const authTokens = pgTable(
  "auth_tokens",
  {
    id: id(),
    /** "password_reset" | "email_verify" */
    purpose: text("purpose").notNull(),
    tokenHash: text("token_hash").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: ts("expires_at").notNull(),
    usedAt: ts("used_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("auth_tokens_hash_uq").on(t.tokenHash)],
);

export const addresses = pgTable(
  "addresses",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    company: text("company"),
    line1: text("line1").notNull(),
    line2: text("line2"),
    postalCode: text("postal_code").notNull(),
    city: text("city").notNull(),
    province: text("province"),
    country: text("country").notNull(),
    phone: text("phone"),
    vatNumber: text("vat_number"),
    codiceFiscale: text("codice_fiscale"),
    sdiCode: text("sdi_code"),
    pec: text("pec"),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("addresses_user_idx").on(t.userId)],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    actorId: uuid("actor_id"),
    actorEmail: text("actor_email"),
    action: text("action").notNull(),
    entity: text("entity"),
    entityId: text("entity_id"),
    data: jsonb("data"),
    ip: text("ip"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_created_idx").on(t.createdAt), index("audit_entity_idx").on(t.entity, t.entityId)],
);

export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").notNull(),
    windowStart: ts("window_start").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

export const gdprRequests = pgTable("gdpr_requests", {
  id: id(),
  userId: uuid("user_id"),
  email: text("email").notNull(),
  type: gdprRequestType("type").notNull(),
  status: gdprRequestStatus("status").notNull().default("pending"),
  note: text("note"),
  createdAt: createdAt(),
  completedAt: ts("completed_at"),
});

/* ------------------------------------------------------------------ */
/* Lieferanten                                                         */
/* ------------------------------------------------------------------ */

export const suppliers = pgTable(
  "suppliers",
  {
    id: id(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    type: supplierType("type").notNull().default("manual"),
    /** Adapter-Schluessel fuer type = "api" (Registry in src/server/suppliers/adapters). */
    adapter: text("adapter"),
    /** Bestell-E-Mail-Adresse des Lieferanten (Bestelluebermittlung per Mail + CSV-Anhang). */
    orderEmail: text("order_email"),
    feedUrl: text("feed_url"),
    feedMapping: jsonb("feed_mapping").$type<FeedMapping>(),
    /** Verschluesselte Zugangsdaten (AES-256-GCM mit APP_SECRET). */
    credentialsEncrypted: text("credentials_encrypted"),
    country: text("country"),
    vatNumber: text("vat_number"),
    leadTimeDays: integer("lead_time_days").notNull().default(3),
    /** Bestellungen nach Zahlung automatisch uebermitteln. */
    autoForward: boolean("auto_forward").notNull().default(false),
    /** Intervall der automatischen Feed-Synchronisation in Minuten (0 = aus). */
    syncIntervalMinutes: integer("sync_interval_minutes").notNull().default(0),
    lastSyncAt: ts("last_sync_at"),
    active: boolean("active").notNull().default(true),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("suppliers_code_uq").on(t.code)],
);

export const supplierSyncRuns = pgTable(
  "supplier_sync_runs",
  {
    id: id(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "cascade" }),
    status: syncStatus("status").notNull().default("running"),
    stats: jsonb("stats").$type<{ read: number; updated: number; created: number; skipped: number; deactivated: number; errors: string[] }>(),
    error: text("error"),
    startedAt: ts("started_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
  },
  (t) => [index("sync_runs_supplier_idx").on(t.supplierId, t.startedAt)],
);

/* ------------------------------------------------------------------ */
/* Katalog                                                             */
/* ------------------------------------------------------------------ */

export const categories = pgTable(
  "categories",
  {
    id: id(),
    slug: text("slug").notNull(),
    parentId: uuid("parent_id"),
    position: integer("position").notNull().default(0),
    imageUrl: text("image_url"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("categories_slug_uq").on(t.slug)],
);

export const categoryTranslations = pgTable(
  "category_translations",
  {
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    name: text("name").notNull(),
    description: text("description"),
  },
  (t) => [primaryKey({ columns: [t.categoryId, t.locale] })],
);

export const products = pgTable(
  "products",
  {
    id: id(),
    slug: text("slug").notNull(),
    status: productStatus("status").notNull().default("draft"),
    categoryId: uuid("category_id").references(() => categories.id, { onDelete: "set null" }),
    supplierId: uuid("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
    brand: text("brand"),
    vatClass: vatClass("vat_class").notNull().default("standard"),
    hsCode: text("hs_code"),
    originCountry: text("origin_country"),
    featured: boolean("featured").notNull().default(false),
    /* GPSR (VO (EU) 2023/988): Hersteller und verantwortliche Person in der EU. */
    manufacturerName: text("manufacturer_name"),
    manufacturerAddress: text("manufacturer_address"),
    manufacturerEmail: text("manufacturer_email"),
    euResponsibleName: text("eu_responsible_name"),
    euResponsibleAddress: text("eu_responsible_address"),
    euResponsibleEmail: text("eu_responsible_email"),
    /** CE-Kennzeichnung: true/false, null = unbekannt bzw. nicht erfasst. */
    ceMarking: boolean("ce_marking"),
    /** Sicherheitsdatenblatt / Konformitaetserklaerung (https). */
    safetyDocUrl: text("safety_doc_url"),
    /** Ergebnis der Compliance-Pruefung (Modul compliance). */
    complianceStatus: complianceStatus("compliance_status").notNull().default("missing"),
    complianceCheckedAt: ts("compliance_checked_at"),
    complianceIssues: jsonb("compliance_issues").$type<ComplianceIssue[]>().notNull().default([]),
    /* Freigabe (Modul publisher). */
    approvalState: approvalState("approval_state").notNull().default("none"),
    approvedBy: uuid("approved_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
    approvedAt: ts("approved_at"),
    /** Bildrechte der Produktbilder (Modul compliance); "unknown" = nicht geklaert. */
    imageRights: imageRights("image_rights").notNull().default("unknown"),
    /** Opportunity Score 0-100 (Modul finder); null = nicht bewertet. */
    opportunityScore: integer("opportunity_score"),
    opportunityBreakdown: jsonb("opportunity_breakdown").$type<ScoreBreakdown>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("products_slug_uq").on(t.slug),
    index("products_status_idx").on(t.status),
    index("products_category_idx").on(t.categoryId),
    index("products_compliance_idx").on(t.complianceStatus),
    index("products_approval_idx").on(t.approvalState),
    check("products_opportunity_score_range", sql`${t.opportunityScore} is null or (${t.opportunityScore} between 0 and 100)`),
  ],
);

export const productTranslations = pgTable(
  "product_translations",
  {
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    seoTitle: text("seo_title"),
    seoDescription: text("seo_description"),
    /** GPSR: Warn- und Sicherheitshinweise in dieser Sprache. */
    safetyWarnings: text("safety_warnings"),
    careInstructions: text("care_instructions"),
  },
  (t) => [primaryKey({ columns: [t.productId, t.locale] })],
);

export const productImages = pgTable(
  "product_images",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    alt: text("alt"),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("product_images_product_idx").on(t.productId)],
);

export const variants = pgTable(
  "variants",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    /** z. B. "Schwarz / M"; leer bei Einzelvariante. */
    title: text("title").notNull().default(""),
    options: jsonb("options").$type<Record<string, string>>().notNull().default({}),
    /**
     * Verkaufspreis in Cent. Bedeutung laut Einstellung `tax.pricesIncludeVat`
     * (Standard: Bruttopreis, EU-weit einheitlicher Endpreis).
     */
    priceCents: integer("price_cents").notNull(),
    compareAtCents: integer("compare_at_cents"),
    /** Einkaufspreis netto beim Lieferanten. */
    costCents: integer("cost_cents").notNull().default(0),
    stock: integer("stock").notNull().default(0),
    /** true = auch bei Bestand 0 verkaufbar (Lieferant liefert nach). */
    allowBackorder: boolean("allow_backorder").notNull().default(false),
    supplierSku: text("supplier_sku"),
    ean: text("ean"),
    weightGrams: integer("weight_grams").notNull().default(0),
    active: boolean("active").notNull().default(true),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("variants_sku_uq").on(t.sku),
    index("variants_product_idx").on(t.productId),
    index("variants_supplier_sku_idx").on(t.supplierSku),
  ],
);

/** Herkunft eines Preis-Historieneintrags. */
export const PRICE_HISTORY_SOURCES = ["admin", "pricing", "feed", "initial"] as const;
export type PriceHistorySource = (typeof PRICE_HISTORY_SOURCES)[number];

/**
 * Preis-Historie je Variante (Omnibus-Richtlinie EU 2019/2161, Art. 6a Preisangaben-RL): ein Eintrag je
 * tatsaechlicher Preisaenderung; der Preis gilt ab `validFrom` bis zum naechsten Eintrag. Nur einfuegen.
 */
export const priceHistory = pgTable(
  "price_history",
  {
    id: id(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => variants.id, { onDelete: "cascade" }),
    priceCents: integer("price_cents").notNull(),
    validFrom: ts("valid_from").notNull().defaultNow(),
    source: text("source").$type<PriceHistorySource>().notNull(),
  },
  (t) => [
    index("price_history_variant_valid_idx").on(t.variantId, t.validFrom),
    check("price_history_source_check", sql`${t.source} in ('admin', 'pricing', 'feed', 'initial')`),
  ],
);

/* ------------------------------------------------------------------ */
/* Warenkorb, Versand, Rabatte                                         */
/* ------------------------------------------------------------------ */

export const carts = pgTable(
  "carts",
  {
    id: id(),
    /** SHA-256 des Warenkorb-Cookies. */
    tokenHash: text("token_hash").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    discountCode: text("discount_code"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("carts_token_uq").on(t.tokenHash)],
);

export const cartItems = pgTable(
  "cart_items",
  {
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => variants.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.cartId, t.variantId] })],
);

export const shippingRates = pgTable("shipping_rates", {
  id: id(),
  name: text("name").notNull(),
  /** ISO-Laendercodes, fuer die der Tarif gilt. */
  countries: text("countries").array().notNull(),
  minWeightGrams: integer("min_weight_grams").notNull().default(0),
  maxWeightGrams: integer("max_weight_grams"),
  /** Versandpreis in Cent, gleiche Brutto/Netto-Bedeutung wie Artikelpreise. */
  priceCents: integer("price_cents").notNull(),
  freeAboveCents: integer("free_above_cents"),
  deliveryDaysMin: integer("delivery_days_min").notNull().default(3),
  deliveryDaysMax: integer("delivery_days_max").notNull().default(7),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const discountCodes = pgTable(
  "discount_codes",
  {
    id: id(),
    code: text("code").notNull(),
    type: discountType("type").notNull(),
    /** percent: Basispunkte; fixed: Cent. */
    value: integer("value").notNull(),
    minOrderCents: integer("min_order_cents").notNull().default(0),
    startsAt: ts("starts_at"),
    endsAt: ts("ends_at"),
    maxUses: integer("max_uses"),
    usedCount: integer("used_count").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("discount_codes_code_uq").on(sql`upper(${t.code})`)],
);

/* ------------------------------------------------------------------ */
/* Bestellungen und Zahlungen                                          */
/* ------------------------------------------------------------------ */

export const orders = pgTable(
  "orders",
  {
    id: id(),
    /** Fortlaufende, lesbare Bestellnummer, z. B. "O-2026-000123". */
    number: text("number").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    email: text("email").notNull(),
    status: orderStatus("status").notNull().default("pending_payment"),
    locale: text("locale").notNull().default("it"),
    currency: text("currency").notNull().default("EUR"),
    customerType: customerType("customer_type").notNull().default("b2c"),
    vatNumber: text("vat_number"),
    vatNumberValidated: boolean("vat_number_validated").notNull().default(false),
    codiceFiscale: text("codice_fiscale"),
    sdiCode: text("sdi_code"),
    pec: text("pec"),
    invoiceRequested: boolean("invoice_requested").notNull().default(false),
    billingAddress: jsonb("billing_address").$type<AddressSnapshot>().notNull(),
    shippingAddress: jsonb("shipping_address").$type<AddressSnapshot>().notNull(),
    shippingRateId: uuid("shipping_rate_id"),
    shippingMethodName: text("shipping_method_name"),
    discountCode: text("discount_code"),
    /** Warenkorb, aus dem die Bestellung entstand (wird nach der Zahlung geleert; ohne Fremdschluessel, da Warenkoerbe aufgeraeumt werden). */
    cartId: uuid("cart_id"),
    /** Summen in Cent. total = itemsNet + shippingNet - discountNet + tax. */
    itemsNetCents: integer("items_net_cents").notNull(),
    shippingNetCents: integer("shipping_net_cents").notNull().default(0),
    discountNetCents: integer("discount_net_cents").notNull().default(0),
    taxCents: integer("tax_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull(),
    refundedCents: integer("refunded_cents").notNull().default(0),
    /** Land, dessen Umsatzsteuer berechnet wurde (Bestimmungsland bei OSS). */
    taxCountry: text("tax_country").notNull(),
    taxRegime: taxRegime("tax_regime").notNull(),
    /** Wert aus TaxTreatment (contracts.ts): "domestic" | "oss" | "reverse_charge" | "forfettario_no_vat" | "forfettario_oss" */
    taxTreatment: text("tax_treatment").notNull(),
    taxBreakdown: jsonb("tax_breakdown").$type<TaxBreakdownLine[]>().notNull().default([]),
    stripeCheckoutSessionId: text("stripe_checkout_session_id"),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    /** SHA-256 des Zugriffstokens fuer die Gast-Bestelluebersicht. */
    accessTokenHash: text("access_token_hash").notNull(),
    customerNote: text("customer_note"),
    internalNote: text("internal_note"),
    termsAcceptedAt: ts("terms_accepted_at").notNull(),
    paidAt: ts("paid_at"),
    shippedAt: ts("shipped_at"),
    deliveredAt: ts("delivered_at"),
    cancelledAt: ts("cancelled_at"),
    /** Stornogrund, z. B. "timeout", "superseded", "stripe_session_expired" oder Freitext der Verwaltung. */
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("orders_number_uq").on(t.number),
    index("orders_cart_idx").on(t.cartId),
    index("orders_status_idx").on(t.status),
    index("orders_user_idx").on(t.userId),
    index("orders_email_idx").on(t.email),
    index("orders_created_idx").on(t.createdAt),
    index("orders_stripe_session_idx").on(t.stripeCheckoutSessionId),
    /** Umsatzauswertungen und Dashboard filtern nach Zahlungszeitpunkt. */
    index("orders_paid_at_idx").on(t.paidAt),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    productId: uuid("product_id"),
    variantId: uuid("variant_id"),
    supplierId: uuid("supplier_id"),
    sku: text("sku").notNull(),
    supplierSku: text("supplier_sku"),
    name: text("name").notNull(),
    variantTitle: text("variant_title").notNull().default(""),
    quantity: integer("quantity").notNull(),
    unitNetCents: integer("unit_net_cents").notNull(),
    unitGrossCents: integer("unit_gross_cents").notNull(),
    vatRateBp: integer("vat_rate_bp").notNull(),
    netCents: integer("net_cents").notNull(),
    vatCents: integer("vat_cents").notNull(),
    grossCents: integer("gross_cents").notNull(),
    /** Einkaufspreis je Stueck zum Bestellzeitpunkt. */
    unitCostCents: integer("unit_cost_cents").notNull().default(0),
    weightGrams: integer("weight_grams").notNull().default(0),
    /** Reihenfolge der Position in der Bestellung (0-basiert, wie im Warenkorb). */
    position: integer("position").notNull().default(0),
  },
  (t) => [index("order_items_order_idx").on(t.orderId)],
);

export const orderCounters = pgTable("order_counters", {
  /** "order" | "purchase_order" */
  kind: text("kind").notNull(),
  year: integer("year").notNull(),
  lastNumber: integer("last_number").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.kind, t.year] })]);

export const payments = pgTable(
  "payments",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    provider: text("provider").notNull().default("stripe"),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    stripeChargeId: text("stripe_charge_id"),
    stripeBalanceTransactionId: text("stripe_balance_transaction_id"),
    method: text("method"),
    amountCents: integer("amount_cents").notNull(),
    /** Stripe-Gebuehr; wird gesetzt, sobald die Balance-Transaktion vorliegt. */
    feeCents: integer("fee_cents"),
    currency: text("currency").notNull().default("EUR"),
    status: paymentStatus("status").notNull().default("pending"),
    /** true bei LIVE-Zahlung, false im Stripe-Testmodus. */
    livemode: boolean("livemode").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("payments_order_idx").on(t.orderId),
    uniqueIndex("payments_pi_uq").on(t.stripePaymentIntentId),
    /** Webhooks (charge.refunded, Anfechtungen) suchen die Zahlung ueber die Charge-ID. */
    index("payments_charge_idx").on(t.stripeChargeId),
  ],
);

export const refunds = pgTable(
  "refunds",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    paymentId: uuid("payment_id").references(() => payments.id, { onDelete: "set null" }),
    stripeRefundId: text("stripe_refund_id"),
    amountCents: integer("amount_cents").notNull(),
    reason: text("reason"),
    status: refundStatus("status").notNull().default("pending"),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
  },
  (t) => [
    index("refunds_order_idx").on(t.orderId),
    uniqueIndex("refunds_stripe_uq").on(t.stripeRefundId),
    /** Erstattungsgrenze und Zahlungsstatus summieren je Zahlung. */
    index("refunds_payment_idx").on(t.paymentId),
  ],
);

/** Idempotenz der Stripe-Webhooks: jede Event-ID wird genau einmal verarbeitet. */
export const stripeEvents = pgTable("stripe_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  livemode: boolean("livemode").notNull().default(false),
  processedAt: ts("processed_at"),
  error: text("error"),
  createdAt: createdAt(),
});

/* ------------------------------------------------------------------ */
/* Lieferantenbestellungen und Sendungen                               */
/* ------------------------------------------------------------------ */

export const purchaseOrders = pgTable(
  "purchase_orders",
  {
    id: id(),
    /** z. B. "PO-2026-000045". */
    number: text("number").notNull(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    status: purchaseOrderStatus("status").notNull().default("pending"),
    /** "email" | "api" | "manual" */
    sentVia: text("sent_via"),
    sentAt: ts("sent_at"),
    supplierReference: text("supplier_reference"),
    costCents: integer("cost_cents").notNull().default(0),
    shippingCostCents: integer("shipping_cost_cents").notNull().default(0),
    lastError: text("last_error"),
    cancelReason: text("cancel_reason"),
    /** Manuelle Freigabe durch die Verwaltung; null = nicht manuell freigegeben. */
    approvedBy: uuid("approved_by").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
    approvedAt: ts("approved_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("purchase_orders_number_uq").on(t.number),
    uniqueIndex("purchase_orders_order_supplier_uq").on(t.orderId, t.supplierId),
    index("purchase_orders_status_idx").on(t.status),
    /** Lieferantenansicht, Statistik und Fremdschluesselpruefung je Lieferant. */
    index("purchase_orders_supplier_idx").on(t.supplierId),
  ],
);

export const purchaseOrderItems = pgTable(
  "purchase_order_items",
  {
    id: id(),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "cascade" }),
    orderItemId: uuid("order_item_id")
      .notNull()
      .references(() => orderItems.id, { onDelete: "cascade" }),
    supplierSku: text("supplier_sku").notNull(),
    name: text("name").notNull(),
    quantity: integer("quantity").notNull(),
    unitCostCents: integer("unit_cost_cents").notNull(),
  },
  (t) => [index("po_items_po_idx").on(t.purchaseOrderId)],
);

export const shipments = pgTable(
  "shipments",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    purchaseOrderId: uuid("purchase_order_id").references(() => purchaseOrders.id, { onDelete: "set null" }),
    carrier: text("carrier"),
    trackingNumber: text("tracking_number"),
    trackingUrl: text("tracking_url"),
    shippedAt: ts("shipped_at").notNull().defaultNow(),
    deliveredAt: ts("delivered_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("shipments_order_idx").on(t.orderId),
    /** Sendungen einer Lieferantenbestellung (Tracking-Import, Versandstand). */
    index("shipments_purchase_order_idx").on(t.purchaseOrderId),
  ],
);

/* ------------------------------------------------------------------ */
/* Buchhaltung                                                         */
/* ------------------------------------------------------------------ */

export const invoiceCounters = pgTable(
  "invoice_counters",
  {
    series: text("series").notNull(),
    year: integer("year").notNull(),
    lastNumber: integer("last_number").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.series, t.year] })],
);

export const invoices = pgTable(
  "invoices",
  {
    id: id(),
    type: invoiceType("type").notNull(),
    series: text("series").notNull(),
    year: integer("year").notNull(),
    number: integer("number").notNull(),
    /** Anzeigeformat, z. B. "FT 2026/000012". */
    fullNumber: text("full_number").notNull(),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    /** Bei Gutschriften: die korrigierte Rechnung. */
    relatedInvoiceId: uuid("related_invoice_id"),
    refundId: uuid("refund_id"),
    issuedAt: ts("issued_at").notNull().defaultNow(),
    customer: jsonb("customer").$type<InvoiceCustomerSnapshot>().notNull(),
    /** Verkaeufer-Stammdaten zum Ausstellungszeitpunkt (unveraenderlich). */
    seller: jsonb("seller").notNull(),
    lines: jsonb("lines").$type<InvoiceLine[]>().notNull(),
    taxBreakdown: jsonb("tax_breakdown").$type<TaxBreakdownLine[]>().notNull().default([]),
    netCents: integer("net_cents").notNull(),
    taxCents: integer("tax_cents").notNull(),
    /** Imposta di bollo (2,00 EUR bei forfettario-Rechnungen ueber 77,47 EUR). */
    bolloCents: integer("bollo_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull(),
    currency: text("currency").notNull().default("EUR"),
    taxRegime: taxRegime("tax_regime").notNull(),
    taxCountry: text("tax_country").notNull(),
    taxTreatment: text("tax_treatment").notNull(),
    /** Pflichtangaben/Rechtshinweise, die auf dem Dokument erscheinen. */
    legalNotes: jsonb("legal_notes").$type<string[]>().notNull().default([]),
    locale: text("locale").notNull().default("it"),
    /** FatturaPA-XML (FPR12), sofern fuer dieses Dokument erzeugt. */
    fatturapaXml: text("fatturapa_xml"),
    fatturapaFilename: text("fatturapa_filename"),
    sdiStatus: sdiStatus("sdi_status").notNull().default("not_required"),
    sdiIdentifier: text("sdi_identifier"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("invoices_series_year_number_uq").on(t.series, t.year, t.number),
    uniqueIndex("invoices_full_number_uq").on(t.fullNumber),
    index("invoices_order_idx").on(t.orderId),
    index("invoices_issued_idx").on(t.issuedAt),
    // Zweite Absicherung der Idempotenz: je Bestellung ein Verkaufsdokument, je Erstattung eine Gutschrift.
    uniqueIndex("invoices_order_sales_doc_uq").on(t.orderId).where(sql`${t.type} in ('invoice', 'receipt')`),
    uniqueIndex("invoices_refund_credit_note_uq").on(t.refundId).where(sql`${t.type} = 'credit_note'`),
  ],
);

export const expenses = pgTable(
  "expenses",
  {
    id: id(),
    date: date("date").notNull(),
    vendor: text("vendor").notNull(),
    description: text("description").notNull(),
    category: text("category").notNull(),
    documentNumber: text("document_number"),
    netCents: integer("net_cents").notNull(),
    vatCents: integer("vat_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull(),
    vendorCountry: text("vendor_country"),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
  },
  (t) => [index("expenses_date_idx").on(t.date)],
);

/**
 * Finanzjournal: jede geldwirksame Bewegung genau einmal.
 * amountCents ist vorzeichenbehaftet (Einnahme > 0, Ausgabe < 0).
 * dedupeKey verhindert Doppelbuchungen bei wiederholter Verarbeitung.
 */
export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: id(),
    date: date("date").notNull(),
    type: ledgerType("type").notNull(),
    description: text("description").notNull(),
    amountCents: integer("amount_cents").notNull(),
    /** Enthaltene Umsatzsteuer (vorzeichenbehaftet wie amountCents). */
    vatCents: integer("vat_cents").notNull().default(0),
    vatRateBp: integer("vat_rate_bp"),
    /** Steuerland der Bewegung (fuer OSS-Auswertung). */
    country: text("country"),
    taxTreatment: text("tax_treatment"),
    orderId: uuid("order_id"),
    invoiceId: uuid("invoice_id"),
    purchaseOrderId: uuid("purchase_order_id"),
    expenseId: uuid("expense_id"),
    paymentId: uuid("payment_id"),
    refundId: uuid("refund_id"),
    dedupeKey: text("dedupe_key").notNull(),
    /** Stornobuchung: ID der stornierten Buchung (je Buchung hoechstens ein Storno). Altbestand: dedupeKey "reversal:<id>". */
    reversalOfId: uuid("reversal_of_id").references((): AnyPgColumn => ledgerEntries.id, { onDelete: "restrict" }),
    /** Begruendung eines Stornos bzw. einer manuellen Korrekturbuchung. */
    correctionReason: text("correction_reason"),
    createdAt: createdAt(),
  },
  /* Revisionssicherheit: UPDATE/DELETE/TRUNCATE verbietet ein Trigger (Migration 0004_nexora_integration). */
  (t) => [
    uniqueIndex("ledger_dedupe_uq").on(t.dedupeKey),
    uniqueIndex("ledger_reversal_of_uq").on(t.reversalOfId),
    index("ledger_date_idx").on(t.date),
    index("ledger_type_idx").on(t.type),
    index("ledger_order_idx").on(t.orderId),
  ],
);

/** Umsatzsteuersaetze je EU-Land und Steuerklasse mit Gueltigkeitsbeginn. */
export const vatRates = pgTable(
  "vat_rates",
  {
    country: text("country").notNull(),
    vatClass: vatClass("vat_class").notNull(),
    rateBp: integer("rate_bp").notNull(),
    validFrom: date("valid_from").notNull(),
  },
  (t) => [primaryKey({ columns: [t.country, t.vatClass, t.validFrom] })],
);

/* ------------------------------------------------------------------ */
/* Automatisierung                                                     */
/* ------------------------------------------------------------------ */

export const jobs = pgTable(
  "jobs",
  {
    id: id(),
    type: text("type").notNull(),
    payload: jsonb("payload").notNull().default({}),
    status: jobStatus("status").notNull().default("pending"),
    runAt: ts("run_at").notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(8),
    lastError: text("last_error"),
    lockedAt: ts("locked_at"),
    lockedBy: text("locked_by"),
    /** Gleicher Schluessel = Job wird nur einmal eingereiht. */
    dedupeKey: text("dedupe_key"),
    createdAt: createdAt(),
    finishedAt: ts("finished_at"),
  },
  (t) => [uniqueIndex("jobs_dedupe_uq").on(t.dedupeKey), index("jobs_due_idx").on(t.status, t.runAt)],
);

export const emailLog = pgTable(
  "email_log",
  {
    id: id(),
    to: text("to").notNull(),
    template: text("template").notNull(),
    locale: text("locale").notNull(),
    subject: text("subject").notNull(),
    status: emailStatus("status").notNull().default("queued"),
    error: text("error"),
    entity: text("entity"),
    entityId: text("entity_id"),
    createdAt: createdAt(),
    sentAt: ts("sent_at"),
  },
  (t) => [index("email_log_created_idx").on(t.createdAt), index("email_log_entity_idx").on(t.entity, t.entityId)],
);

/* ================================================================== */
/* NEXORA 1.0                                                          */
/* ================================================================== */

/* ------------------------------------------------------------------ */
/* Profit Engine (Modul pricing)                                       */
/* ------------------------------------------------------------------ */

/**
 * Preisregeln. Es gilt die aktive Regel mit der hoechsten Prioritaet: Kategorie-Regel vor globaler Regel.
 * Kostenanteile als Basispunkte vom Verkaufspreis; null = vom Betreiber nicht gepflegt (Profit Engine weist
 * den Anteil dann als unbekannt aus statt 0 anzunehmen).
 */
export const pricingRules = pgTable(
  "pricing_rules",
  {
    id: id(),
    name: text("name"),
    scope: pricingRuleScope("scope").notNull().default("global"),
    categoryId: uuid("category_id").references(() => categories.id, { onDelete: "cascade" }),
    minProfitCents: integer("min_profit_cents"),
    minMarginBp: integer("min_margin_bp"),
    maxPriceCents: integer("max_price_cents"),
    targetMarginBp: integer("target_margin_bp"),
    rounding: priceRounding("rounding").notNull().default("none"),
    /** Zahlungsgebuehr: prozentualer Anteil (bp) und fester Betrag je Zahlung (Cent). */
    paymentFeeBp: integer("payment_fee_bp"),
    paymentFeeFixedCents: integer("payment_fee_fixed_cents"),
    /** Erwartete Retourenquote, Werbekosten- und sonstiger Kostenanteil (bp vom Verkaufspreis). */
    returnRateBp: integer("return_rate_bp"),
    adCostBp: integer("ad_cost_bp"),
    otherCostBp: integer("other_cost_bp"),
    /** Preis automatisch auf die Empfehlung anpassen. */
    autoAdjust: boolean("auto_adjust").notNull().default(false),
    /** Variante automatisch deaktivieren, wenn Mindestgewinn/-marge nicht erreichbar ist. */
    autoDeactivate: boolean("auto_deactivate").notNull().default(false),
    priority: integer("priority").notNull().default(0),
    active: boolean("active").notNull().default(true),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("pricing_rules_scope_idx").on(t.scope, t.active, t.priority),
    index("pricing_rules_category_idx").on(t.categoryId),
    check(
      "pricing_rules_scope_category",
      sql`(${t.scope} = 'global' and ${t.categoryId} is null) or (${t.scope} = 'category' and ${t.categoryId} is not null)`,
    ),
  ],
);

/* ------------------------------------------------------------------ */
/* Product Finder (Modul finder)                                       */
/* ------------------------------------------------------------------ */

/** Produktkandidaten aus Lieferantenfeeds; noch keine Shop-Produkte. */
export const productCandidates = pgTable(
  "product_candidates",
  {
    id: id(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "cascade" }),
    supplierSku: text("supplier_sku").notNull(),
    title: text("title").notNull(),
    brand: text("brand"),
    ean: text("ean"),
    categoryHint: text("category_hint"),
    /** Einkaufspreis netto und Versandkosten des Lieferanten; null = unbekannt. */
    costCents: integer("cost_cents"),
    shippingCents: integer("shipping_cents"),
    stock: integer("stock"),
    deliveryDaysMin: integer("delivery_days_min"),
    deliveryDaysMax: integer("delivery_days_max"),
    /** Lagerland ISO-2; null = unbekannt. */
    warehouseCountry: text("warehouse_country"),
    imageUrls: jsonb("image_urls").$type<string[]>().notNull().default([]),
    imageRights: imageRights("image_rights").notNull().default("unknown"),
    /** Rohdatensatz aus dem Feed (fuer Nachvollziehbarkeit). */
    raw: jsonb("raw").$type<Record<string, unknown>>(),
    /** Score 0-100; null = noch nicht bewertet. */
    score: integer("score"),
    scoreBreakdown: jsonb("score_breakdown").$type<ScoreBreakdown>(),
    unknownFactors: jsonb("unknown_factors").$type<string[]>().notNull().default([]),
    scoredAt: ts("scored_at"),
    status: candidateStatus("status").notNull().default("new"),
    importedProductId: uuid("imported_product_id").references(() => products.id, { onDelete: "set null" }),
    firstSeenAt: ts("first_seen_at").notNull().defaultNow(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("product_candidates_supplier_sku_uq").on(t.supplierId, t.supplierSku),
    index("product_candidates_status_score_idx").on(t.status, t.score),
    index("product_candidates_imported_idx").on(t.importedProductId),
    check("product_candidates_score_range", sql`${t.score} is null or (${t.score} between 0 and 100)`),
  ],
);

/* ------------------------------------------------------------------ */
/* Wunschliste und Bewertungen (Module wishlist, reviews)              */
/* ------------------------------------------------------------------ */

/** Wunschliste eines Kunden (user_id) oder eines Gasts (token_hash = SHA-256 des Cookies). */
export const wishlists = pgTable(
  "wishlists",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("wishlists_user_uq").on(t.userId).where(sql`${t.userId} is not null`),
    uniqueIndex("wishlists_token_uq").on(t.tokenHash).where(sql`${t.tokenHash} is not null`),
    check("wishlists_owner", sql`${t.userId} is not null or ${t.tokenHash} is not null`),
  ],
);

export const wishlistItems = pgTable(
  "wishlist_items",
  {
    wishlistId: uuid("wishlist_id")
      .notNull()
      .references(() => wishlists.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").references(() => variants.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.wishlistId, t.productId] }), index("wishlist_items_product_idx").on(t.productId)],
);

/** Bewertungen nur aus verifizierten Bestellungen: je Bestellposition hoechstens eine. */
export const productReviews = pgTable(
  "product_reviews",
  {
    id: id(),
    orderItemId: uuid("order_item_id")
      .notNull()
      .references(() => orderItems.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    rating: integer("rating").notNull(),
    title: text("title"),
    body: text("body"),
    /** Angezeigter Name (vom Kunden gewaehlt, z. B. Vorname + Initial). */
    authorName: text("author_name"),
    locale: text("locale").notNull(),
    status: reviewStatus("status").notNull().default("pending"),
    moderatedBy: uuid("moderated_by").references(() => users.id, { onDelete: "set null" }),
    moderatedAt: ts("moderated_at"),
    moderationNote: text("moderation_note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("product_reviews_order_item_uq").on(t.orderItemId),
    index("product_reviews_product_status_idx").on(t.productId, t.status),
    index("product_reviews_user_idx").on(t.userId),
    check("product_reviews_rating_range", sql`${t.rating} between 1 and 5`),
  ],
);

/* ------------------------------------------------------------------ */
/* Kundenservice (Module service, assistant)                           */
/* ------------------------------------------------------------------ */

export const supportTickets = pgTable(
  "support_tickets",
  {
    id: id(),
    /** Lesbare Nummer, z. B. "T-2026-000012" (Zaehler in order_counters, kind "ticket"). */
    number: text("number").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    email: text("email").notNull(),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    type: ticketType("type").notNull().default("question"),
    status: ticketStatus("status").notNull().default("open"),
    priority: ticketPriority("priority").notNull().default("normal"),
    subject: text("subject").notNull(),
    locale: text("locale").notNull().default("it"),
    channel: ticketChannel("channel").notNull().default("web"),
    assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),
    /** SHA-256 des Zugriffstokens fuer Gaeste (Link in der Bestaetigungsmail). */
    accessTokenHash: text("access_token_hash"),
    lastMessageAt: ts("last_message_at"),
    resolvedAt: ts("resolved_at"),
    closedAt: ts("closed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("support_tickets_number_uq").on(t.number),
    index("support_tickets_status_idx").on(t.status, t.lastMessageAt),
    index("support_tickets_user_idx").on(t.userId),
    index("support_tickets_order_idx").on(t.orderId),
    index("support_tickets_email_idx").on(sql`lower(${t.email})`),
    index("support_tickets_assigned_idx").on(t.assignedTo),
  ],
);

export const ticketMessages = pgTable(
  "ticket_messages",
  {
    id: id(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    authorType: ticketAuthorType("author_type").notNull(),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    /** Interne Notiz: nie fuer Kunden sichtbar. */
    internal: boolean("internal").notNull().default(false),
    attachments: jsonb("attachments").$type<TicketAttachment[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [index("ticket_messages_ticket_idx").on(t.ticketId, t.createdAt)],
);

/** Retouren (Widerruf) und Reklamationen. */
export const returnRequests = pgTable(
  "return_requests",
  {
    id: id(),
    /** Lesbare Nummer, z. B. "R-2026-000004" (Zaehler in order_counters, kind "return"). */
    number: text("number").notNull(),
    kind: returnKind("kind").notNull().default("return"),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    ticketId: uuid("ticket_id").references(() => supportTickets.id, { onDelete: "set null" }),
    status: returnStatus("status").notNull().default("requested"),
    /** Grundcode (z. B. "withdrawal", "defect", "wrong_item", "damaged", "other"). */
    reason: text("reason").notNull(),
    customerNote: text("customer_note"),
    staffNote: text("staff_note"),
    refundId: uuid("refund_id").references(() => refunds.id, { onDelete: "set null" }),
    labelUrl: text("label_url"),
    approvedAt: ts("approved_at"),
    receivedAt: ts("received_at"),
    closedAt: ts("closed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("return_requests_number_uq").on(t.number),
    index("return_requests_order_idx").on(t.orderId),
    index("return_requests_status_idx").on(t.status),
    index("return_requests_user_idx").on(t.userId),
  ],
);

export const returnRequestItems = pgTable(
  "return_request_items",
  {
    id: id(),
    returnRequestId: uuid("return_request_id")
      .notNull()
      .references(() => returnRequests.id, { onDelete: "cascade" }),
    orderItemId: uuid("order_item_id")
      .notNull()
      .references(() => orderItems.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull(),
    reason: text("reason"),
  },
  (t) => [
    uniqueIndex("return_request_items_uq").on(t.returnRequestId, t.orderItemId),
    index("return_request_items_order_item_idx").on(t.orderItemId),
    check("return_request_items_quantity_positive", sql`${t.quantity} > 0`),
  ],
);

/** Wissensbasis des regelbasierten Assistenten (vom Betreiber gepflegt). */
export const faqEntries = pgTable(
  "faq_entries",
  {
    id: id(),
    locale: text("locale").notNull(),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    keywords: jsonb("keywords").$type<string[]>().notNull().default([]),
    position: integer("position").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("faq_entries_locale_idx").on(t.locale, t.active, t.position)],
);

/* ------------------------------------------------------------------ */
/* Control Center (Modul control)                                      */
/* ------------------------------------------------------------------ */

/** Ereignisprotokoll des Autopiloten (Entscheidungen, Sperren, Limits). */
export const controlEvents = pgTable(
  "control_events",
  {
    id: id(),
    /** z. B. "purchase_order.blocked", "killswitch.enabled", "mode.changed", "price.adjusted". */
    kind: text("kind").notNull(),
    severity: eventSeverity("severity").notNull().default("info"),
    message: text("message").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>(),
    entity: text("entity"),
    entityId: text("entity_id"),
    /** Ausloesender Benutzer; null = System/Autopilot. */
    actorId: uuid("actor_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("control_events_created_idx").on(t.createdAt),
    index("control_events_kind_idx").on(t.kind, t.createdAt),
    index("control_events_severity_idx").on(t.severity, t.createdAt),
    index("control_events_entity_idx").on(t.entity, t.entityId),
  ],
);

/* ------------------------------------------------------------------ */
/* Stripe-Konto, Bank, Cashflow (Module stripe-account, bank, cashflow) */
/* ------------------------------------------------------------------ */

/** Stripe-Auszahlungen (Spiegel aus der Stripe-API). status wie Stripe: pending, in_transit, paid, failed, canceled. */
export const payouts = pgTable(
  "payouts",
  {
    id: id(),
    stripePayoutId: text("stripe_payout_id").notNull(),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("EUR"),
    status: text("status").notNull(),
    arrivalDate: ts("arrival_date"),
    createdAtStripe: ts("created_at_stripe"),
    livemode: boolean("livemode").notNull().default(false),
    /** Zugeordnete Kontobewegung (Abgleich ueber importierte Kontoauszuege). */
    bankTransactionId: uuid("bank_transaction_id").references((): AnyPgColumn => bankTransactions.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("payouts_stripe_uq").on(t.stripePayoutId),
    index("payouts_status_idx").on(t.status),
    index("payouts_arrival_idx").on(t.arrivalDate),
  ],
);

/** Momentaufnahmen des Stripe-Guthabens (Job stripe.sync_balance). */
export const stripeBalanceSnapshots = pgTable(
  "stripe_balance_snapshots",
  {
    id: id(),
    availableCents: integer("available_cents").notNull(),
    pendingCents: integer("pending_cents").notNull(),
    currency: text("currency").notNull().default("EUR"),
    livemode: boolean("livemode").notNull().default(false),
    takenAt: ts("taken_at").notNull().defaultNow(),
  },
  (t) => [index("stripe_balance_snapshots_taken_idx").on(t.takenAt)],
);

/** Zahlungsanfechtungen (Chargebacks). status wie Stripe (warning_needs_response, needs_response, under_review, won, lost, ...). */
export const disputes = pgTable(
  "disputes",
  {
    id: id(),
    stripeDisputeId: text("stripe_dispute_id").notNull(),
    paymentId: uuid("payment_id").references(() => payments.id, { onDelete: "set null" }),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("EUR"),
    reason: text("reason"),
    status: text("status").notNull(),
    evidenceDueBy: ts("evidence_due_by"),
    createdAtStripe: ts("created_at_stripe"),
    closedAt: ts("closed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("disputes_stripe_uq").on(t.stripeDisputeId),
    index("disputes_status_idx").on(t.status),
    index("disputes_order_idx").on(t.orderId),
    index("disputes_payment_idx").on(t.paymentId),
  ],
);

/** Importierte Kontoauszuege (CSV oder CAMT.053). */
export const bankImports = pgTable(
  "bank_imports",
  {
    id: id(),
    filename: text("filename").notNull(),
    format: bankImportFormat("format").notNull(),
    importedBy: uuid("imported_by").references(() => users.id, { onDelete: "set null" }),
    /** Gelesene Buchungszeilen und davon bereits bekannte (Dubletten). */
    rows: integer("rows").notNull().default(0),
    duplicates: integer("duplicates").notNull().default(0),
    accountIban: text("account_iban"),
    periodFrom: date("period_from"),
    periodTo: date("period_to"),
    /** Schlusssaldo laut Auszug (Cent, vorzeichenbehaftet) und sein Datum; null = im Auszug nicht enthalten. */
    closingBalanceCents: integer("closing_balance_cents"),
    closingBalanceDate: date("closing_balance_date"),
    createdAt: createdAt(),
  },
  (t) => [index("bank_imports_created_idx").on(t.createdAt)],
);

export const bankTransactions = pgTable(
  "bank_transactions",
  {
    id: id(),
    importId: uuid("import_id")
      .notNull()
      .references(() => bankImports.id, { onDelete: "cascade" }),
    bookingDate: date("booking_date").notNull(),
    valueDate: date("value_date"),
    /** Vorzeichenbehaftet: Gutschrift > 0, Belastung < 0. */
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("EUR"),
    counterparty: text("counterparty"),
    description: text("description"),
    reference: text("reference"),
    matchedPayoutId: uuid("matched_payout_id").references((): AnyPgColumn => payouts.id, { onDelete: "set null" }),
    /** Art der Zuordnung: "payout" | "expense" | "tax_payment" | "supplier" | "other"; null = offen. */
    matchedKind: text("matched_kind"),
    matchedAt: ts("matched_at"),
    matchedBy: uuid("matched_by").references(() => users.id, { onDelete: "set null" }),
    /** SHA-256 ueber Konto, Datum, Betrag, Verwendungszweck, Referenz: verhindert Doppelimport. */
    dedupeHash: text("dedupe_hash").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("bank_transactions_dedupe_uq").on(t.dedupeHash),
    index("bank_transactions_booking_idx").on(t.bookingDate),
    index("bank_transactions_import_idx").on(t.importId),
    index("bank_transactions_payout_idx").on(t.matchedPayoutId),
  ],
);

/* ------------------------------------------------------------------ */
/* Finanzen und Steuern (Module accounting, tax-center)                */
/* ------------------------------------------------------------------ */

/** Gesperrte Buchungsperioden: in gesperrten Monaten keine Aenderungen an Ausgaben/Journal. */
export const accountingPeriods = pgTable(
  "accounting_periods",
  {
    id: id(),
    year: integer("year").notNull(),
    month: integer("month").notNull(),
    lockedAt: ts("locked_at"),
    lockedBy: uuid("locked_by").references(() => users.id, { onDelete: "set null" }),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("accounting_periods_uq").on(t.year, t.month), check("accounting_periods_month_range", sql`${t.month} between 1 and 12`)],
);

/**
 * Aenderungshistorie der Ausgaben. Bewusst ohne Fremdschluessel auf expenses: die Historie bleibt auch nach dem
 * Loeschen einer Ausgabe erhalten (action "delete").
 */
export const expenseRevisions = pgTable(
  "expense_revisions",
  {
    id: id(),
    expenseId: uuid("expense_id").notNull(),
    /** "create" | "update" | "delete" */
    action: text("action").notNull(),
    changedBy: uuid("changed_by").references(() => users.id, { onDelete: "set null" }),
    before: jsonb("before").$type<Record<string, unknown>>(),
    after: jsonb("after").$type<Record<string, unknown>>(),
    reason: text("reason"),
    createdAt: createdAt(),
  },
  (t) => [index("expense_revisions_expense_idx").on(t.expenseId, t.createdAt)],
);

/** Steuerkalender (Fristen); Betraege sind Schaetzungen und als solche zu kennzeichnen. */
export const taxDeadlines = pgTable(
  "tax_deadlines",
  {
    id: id(),
    dueDate: date("due_date").notNull(),
    /** z. B. "imposta_sostitutiva_saldo", "inps_fissi", "iva_liquidazione", "oss_dichiarazione", "f24". */
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    status: taxDeadlineStatus("status").notNull().default("open"),
    amountEstimateCents: integer("amount_estimate_cents"),
    notes: text("notes"),
    /** Macht das Erzeugen des Kalenders idempotent, z. B. "inps_fissi:2026:1". */
    dedupeKey: text("dedupe_key"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("tax_deadlines_due_idx").on(t.dueDate),
    index("tax_deadlines_status_idx").on(t.status),
    uniqueIndex("tax_deadlines_dedupe_uq").on(t.dedupeKey).where(sql`${t.dedupeKey} is not null`),
  ],
);

/** F24-Entwuerfe: werden NIE uebermittelt oder bezahlt, nur vorbereitet (Freigabe durch den Eigentuemer, Zahlung extern). */
export const f24Drafts = pgTable(
  "f24_drafts",
  {
    id: id(),
    /** Zeitraum, z. B. "2026-06" oder "2026". */
    period: text("period").notNull(),
    dueDate: date("due_date"),
    taxDeadlineId: uuid("tax_deadline_id").references(() => taxDeadlines.id, { onDelete: "set null" }),
    lines: jsonb("lines").$type<F24Line[]>().notNull().default([]),
    totalCents: integer("total_cents").notNull().default(0),
    status: f24Status("status").notNull().default("draft"),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: ts("approved_at"),
    paidAt: ts("paid_at"),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("f24_drafts_period_idx").on(t.period), index("f24_drafts_status_idx").on(t.status)],
);

/* ------------------------------------------------------------------ */
/* Marketing (Modul marketing)                                         */
/* ------------------------------------------------------------------ */

/** Werbeeinwilligungen mit Nachweis (Double-Opt-in-faehig); Widerruf ueber token_hash. */
export const marketingConsents = pgTable(
  "marketing_consents",
  {
    id: id(),
    email: text("email").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** Herkunft: "checkout" | "account" | "footer" | "registration" | ... */
    source: text("source").notNull(),
    /** Version des Einwilligungstextes (Nachweis). */
    consentVersion: text("consent_version"),
    consentedAt: ts("consented_at").notNull().defaultNow(),
    /** Bestaetigung per Double-Opt-in; null = (noch) nicht bestaetigt. */
    confirmedAt: ts("confirmed_at"),
    withdrawnAt: ts("withdrawn_at"),
    /** SHA-256 des Abmelde-/Bestaetigungstokens. */
    tokenHash: text("token_hash").notNull(),
    locale: text("locale").notNull().default("it"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("marketing_consents_token_uq").on(t.tokenHash),
    index("marketing_consents_email_idx").on(sql`lower(${t.email})`),
    index("marketing_consents_user_idx").on(t.userId),
  ],
);

/** Versandte Warenkorbabbruch-Hinweise (nur mit Einwilligung); je Warenkorb und Stufe hoechstens einer. */
export const abandonedCartNotices = pgTable(
  "abandoned_cart_notices",
  {
    id: id(),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    consentId: uuid("consent_id").references(() => marketingConsents.id, { onDelete: "set null" }),
    stage: integer("stage").notNull().default(1),
    sentAt: ts("sent_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("abandoned_cart_notices_uq").on(t.cartId, t.stage)],
);

export const campaigns = pgTable(
  "campaigns",
  {
    id: id(),
    name: text("name").notNull(),
    /** "email" | "google" | "meta" | "tiktok" | "pinterest" | "other" */
    channel: text("channel").notNull(),
    status: campaignStatus("status").notNull().default("draft"),
    discountCodeId: uuid("discount_code_id").references(() => discountCodes.id, { onDelete: "set null" }),
    startsAt: ts("starts_at"),
    endsAt: ts("ends_at"),
    budgetCents: integer("budget_cents"),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("campaigns_status_idx").on(t.status, t.startsAt)],
);

/** Textvorlagen fuer Social Media, E-Mail, Videoskripte. Veroeffentlichung erfolgt ausschliesslich manuell. */
export const contentDrafts = pgTable(
  "content_drafts",
  {
    id: id(),
    kind: contentDraftKind("kind").notNull(),
    /** z. B. "instagram", "facebook", "tiktok", "newsletter"; null = allgemein. */
    platform: text("platform"),
    productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    locale: text("locale").notNull(),
    title: text("title"),
    body: text("body").notNull(),
    status: contentDraftStatus("status").notNull().default("draft"),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: ts("approved_at"),
    publishedAt: ts("published_at"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("content_drafts_status_idx").on(t.status), index("content_drafts_product_idx").on(t.productId)],
);

/* ------------------------------------------------------------------ */
/* Betrieb (Modul ops)                                                 */
/* ------------------------------------------------------------------ */

/** Fehlerprotokoll: gleiche Fehler (fingerprint) werden gezaehlt statt dupliziert. Keine Secrets im Kontext. */
export const errorEvents = pgTable(
  "error_events",
  {
    id: id(),
    fingerprint: text("fingerprint").notNull(),
    level: errorLevel("level").notNull().default("error"),
    /** "server" | "worker" | "job" | "client" | "webhook" */
    source: text("source").notNull(),
    message: text("message").notNull(),
    stack: text("stack"),
    context: jsonb("context").$type<Record<string, unknown>>(),
    count: integer("count").notNull().default(1),
    firstSeenAt: ts("first_seen_at").notNull().defaultNow(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
    resolvedAt: ts("resolved_at"),
    resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    uniqueIndex("error_events_fingerprint_uq").on(t.fingerprint),
    index("error_events_last_seen_idx").on(t.lastSeenAt),
    index("error_events_resolved_idx").on(t.resolvedAt),
  ],
);

export const backupRuns = pgTable(
  "backup_runs",
  {
    id: id(),
    /** "database" | "files" | "full" */
    kind: text("kind").notNull(),
    status: runStatus("status").notNull().default("running"),
    path: text("path"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    triggeredBy: uuid("triggered_by").references(() => users.id, { onDelete: "set null" }),
    startedAt: ts("started_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
    error: text("error"),
  },
  (t) => [index("backup_runs_started_idx").on(t.startedAt)],
);
