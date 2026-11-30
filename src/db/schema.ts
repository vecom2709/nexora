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
  boolean,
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
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });

/* ------------------------------------------------------------------ */
/* Enums                                                               */
/* ------------------------------------------------------------------ */

export const userRole = pgEnum("user_role", ["customer", "staff", "admin"]);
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
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("products_slug_uq").on(t.slug), index("products_status_idx").on(t.status), index("products_category_idx").on(t.categoryId)],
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
    /** "domestic" | "oss" | "origin_below_threshold" | "reverse_charge" | "forfettario_no_vat" */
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
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("orders_number_uq").on(t.number),
    index("orders_status_idx").on(t.status),
    index("orders_user_idx").on(t.userId),
    index("orders_email_idx").on(t.email),
    index("orders_created_idx").on(t.createdAt),
    index("orders_stripe_session_idx").on(t.stripeCheckoutSessionId),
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
  (t) => [index("payments_order_idx").on(t.orderId), uniqueIndex("payments_pi_uq").on(t.stripePaymentIntentId)],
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
  (t) => [index("refunds_order_idx").on(t.orderId), uniqueIndex("refunds_stripe_uq").on(t.stripeRefundId)],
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
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("purchase_orders_number_uq").on(t.number),
    uniqueIndex("purchase_orders_order_supplier_uq").on(t.orderId, t.supplierId),
    index("purchase_orders_status_idx").on(t.status),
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
  (t) => [index("shipments_order_idx").on(t.orderId)],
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
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("ledger_dedupe_uq").on(t.dedupeKey),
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
