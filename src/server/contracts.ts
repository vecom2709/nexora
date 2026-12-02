/**
 * Verbindliche Schnittstellen zwischen den Fachmodulen unter src/server/<modul>/index.ts.
 *
 * Jedes Modul exportiert die hier beschriebenen Funktionen mit exakt diesen Signaturen
 * (zusaetzliche Exporte sind erlaubt). Module rufen einander ausschliesslich ueber diese
 * Funktionen auf, nie ueber interne Dateien eines anderen Moduls.
 *
 * Aenderungen an dieser Datei erfolgen ausschliesslich zentral (Architektur).
 */
import type { DbOrTx } from "@/db";
import type { AddressSnapshot, ComplianceIssue, F24Line, ScoreBreakdown, TaxBreakdownLine, TicketAttachment } from "@/db/schema";
import type { Locale } from "@/lib/countries";
import type { UserRole } from "@/lib/permissions";

export type { UserRole };

/* ------------------------------------------------------------------ */
/* Allgemein                                                           */
/* ------------------------------------------------------------------ */

/** Fachlicher Fehler mit stabilem Code; `message` ist intern (deutsch/englisch), UI uebersetzt ueber `code`. */
export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = "DomainError";
  }
}

export type TaxRegime = "forfettario" | "ordinario";
export type VatClass = "standard" | "reduced" | "super_reduced" | "zero";
export type CustomerType = "b2c" | "b2b";

/**
 * Steuerliche Behandlung einer Bestellung:
 * - domestic: italienische IVA (regime ordinario, Lieferung nach IT oder EU-B2C unter der 10.000-EUR-Schwelle ohne OSS;
 *   die Schwelle gilt als ueberschritten, wenn Vorjahr oder laufendes Jahr einschliesslich der aktuellen Lieferung darueber liegt).
 * - oss: IVA des Bestimmungslandes, Meldung ueber OSS (B2C in anderes EU-Land, OSS registriert).
 * - reverse_charge: innergemeinschaftliche B2B-Lieferung mit gueltiger USt-IdNr., 0 % (regime ordinario).
 * - forfettario_no_vat: regime forfettario ohne IVA-Ausweis (Inland sowie EU-B2C unter der Schwelle).
 * - forfettario_oss: regime forfettario mit OSS-Registrierung -> IVA des Bestimmungslandes fuer EU-B2C ausserhalb IT.
 */
export type TaxTreatment = "domestic" | "oss" | "reverse_charge" | "forfettario_no_vat" | "forfettario_oss";

/* ------------------------------------------------------------------ */
/* settings  (src/server/settings)  - zentral bereitgestellt           */
/* ------------------------------------------------------------------ */
// getSettings(): Promise<ShopSettings>; updateSettings(patch): Promise<ShopSettings>  -> siehe src/server/settings

/* ------------------------------------------------------------------ */
/* tax  (src/server/tax)                                               */
/* ------------------------------------------------------------------ */

export type TaxLineInput = {
  /** Frei waehlbare Referenz, wird im Ergebnis zurueckgegeben (z. B. variantId oder "shipping"). */
  ref: string;
  vatClass: VatClass;
  /** Gesamtbetrag der Position nach Rabatt, in der Preisbedeutung laut `pricesIncludeVat`. */
  amountCents: number;
};

export type TaxCalculationInput = {
  lines: TaxLineInput[];
  shipToCountry: string;
  customerType: CustomerType;
  /** USt-IdNr. inkl. Laenderpraefix; nur relevant bei b2b. */
  vatNumber?: string | null;
  /** Ergebnis der VIES-Pruefung. Reverse Charge nur bei true. */
  vatNumberValidated?: boolean;
  /** Stichtag fuer Steuersaetze (Standard: jetzt). */
  at?: Date;
};

export type TaxLineResult = {
  ref: string;
  rateBp: number;
  netCents: number;
  vatCents: number;
  grossCents: number;
};

export type TaxCalculationResult = {
  regime: TaxRegime;
  treatment: TaxTreatment;
  /** Land, dessen Umsatzsteuer angewendet wurde. */
  taxCountry: string;
  lines: TaxLineResult[];
  breakdown: TaxBreakdownLine[];
  netCents: number;
  vatCents: number;
  grossCents: number;
};

export interface TaxModule {
  /** Reine Berechnung auf Basis der Einstellungen und der Tabelle vat_rates. */
  calculateTax(input: TaxCalculationInput): Promise<TaxCalculationResult>;
  /** Aktueller Satz in Basispunkten; wirft DomainError("vat_rate_missing"). */
  getVatRate(country: string, vatClass: VatClass, at?: Date): Promise<number>;
  /** VIES-Pruefung (EU-Kommission). `valid: null` = Dienst nicht erreichbar. */
  validateVatNumber(vatNumber: string): Promise<{ valid: boolean | null; name?: string; address?: string }>;
  /** Befuellt vat_rates mit den aktuellen EU-Saetzen (idempotent). */
  seedVatRates(): Promise<void>;
  /** Summe der Fernverkaeufe (netto) an Nichtunternehmer ausserhalb Italiens im Kalenderjahr, nach gespeicherter Steuerbehandlung (ohne reverse_charge) - fuer die 10.000-EUR-Schwelle. */
  getCrossBorderB2cTurnoverCents(year: number): Promise<number>;
}

/* ------------------------------------------------------------------ */
/* catalog  (src/server/catalog)                                       */
/* ------------------------------------------------------------------ */

export type CatalogVariant = {
  id: string;
  sku: string;
  title: string;
  options: Record<string, string>;
  priceCents: number;
  compareAtCents: number | null;
  stock: number;
  allowBackorder: boolean;
  /** true, wenn aktiv und (Bestand > 0 oder allowBackorder). */
  available: boolean;
  weightGrams: number;
};

export type CatalogProductSummary = {
  id: string;
  slug: string;
  name: string;
  brand: string | null;
  imageUrl: string | null;
  imageAlt: string | null;
  /** Niedrigster Variantenpreis. */
  fromPriceCents: number;
  compareAtCents: number | null;
  available: boolean;
  categorySlug: string | null;
};

export type CatalogProduct = CatalogProductSummary & {
  description: string;
  seoTitle: string | null;
  seoDescription: string | null;
  vatClass: VatClass;
  images: { url: string; alt: string | null }[];
  variants: CatalogVariant[];
  categoryName: string | null;
};

export type CatalogCategory = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  parentId: string | null;
};

export type ProductListQuery = {
  locale: Locale;
  categorySlug?: string;
  search?: string;
  featured?: boolean;
  sort?: "newest" | "price_asc" | "price_desc" | "name";
  page?: number;
  pageSize?: number;
};

export interface CatalogModule {
  /** Nur aktive Produkte; Uebersetzung mit Fallback auf Standardsprache. */
  listProducts(query: ProductListQuery): Promise<{ items: CatalogProductSummary[]; total: number; page: number; pageSize: number }>;
  getProductBySlug(slug: string, locale: Locale): Promise<CatalogProduct | null>;
  listCategories(locale: Locale): Promise<CatalogCategory[]>;
  getCategoryBySlug(slug: string, locale: Locale): Promise<CatalogCategory | null>;
  /**
   * Bestand atomar reduzieren (innerhalb der uebergebenen Transaktion).
   * Wirft DomainError("out_of_stock", …, { variantId }) wenn nicht genug Bestand und kein Backorder.
   */
  reserveStock(tx: DbOrTx, items: { variantId: string; quantity: number }[]): Promise<void>;
  /** Bestand wieder gutschreiben (Stornierung / abgelaufene Zahlung). */
  releaseStock(tx: DbOrTx, items: { variantId: string; quantity: number }[]): Promise<void>;
  // Admin-Funktionen (CRUD fuer Produkte, Varianten, Kategorien, Bilder, Uebersetzungen) exportiert das Modul zusaetzlich.
}

/* ------------------------------------------------------------------ */
/* cart + checkout  (src/server/checkout)                              */
/* ------------------------------------------------------------------ */

export type CartLine = {
  variantId: string;
  productId: string;
  productSlug: string;
  name: string;
  variantTitle: string;
  sku: string;
  imageUrl: string | null;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  available: boolean;
  maxQuantity: number | null;
};

export type CartView = {
  id: string;
  lines: CartLine[];
  itemCount: number;
  /** Summe der Positionen in Preisbedeutung laut Einstellungen (Standard brutto). */
  subtotalCents: number;
  discountCode: string | null;
  discountCents: number;
  weightGrams: number;
};

export type ShippingOption = {
  rateId: string;
  name: string;
  priceCents: number;
  deliveryDaysMin: number;
  deliveryDaysMax: number;
};

export type CheckoutInput = {
  cartToken: string;
  email: string;
  locale: Locale;
  userId?: string | null;
  customerType: CustomerType;
  vatNumber?: string | null;
  codiceFiscale?: string | null;
  sdiCode?: string | null;
  pec?: string | null;
  invoiceRequested?: boolean;
  billingAddress: AddressSnapshot;
  shippingAddress: AddressSnapshot;
  shippingRateId: string;
  customerNote?: string | null;
  /** Muss true sein (AGB + Widerrufsbelehrung akzeptiert). */
  termsAccepted: boolean;
};

export type CheckoutQuote = {
  cart: CartView;
  shippingOptions: ShippingOption[];
  selectedShipping: ShippingOption | null;
  tax: TaxCalculationResult | null;
  totalCents: number | null;
};

export interface CheckoutModule {
  /** Warenkorb anhand des Cookie-Tokens laden (oder null). */
  getCart(cartToken: string | null, locale: Locale): Promise<CartView | null>;
  /** Legt bei Bedarf einen Warenkorb an; gibt das (neue) Klartext-Token zurueck. */
  addToCart(cartToken: string | null, variantId: string, quantity: number, locale: Locale): Promise<{ cartToken: string; cart: CartView }>;
  updateCartItem(cartToken: string, variantId: string, quantity: number, locale: Locale): Promise<CartView>;
  removeCartItem(cartToken: string, variantId: string, locale: Locale): Promise<CartView>;
  applyDiscountCode(cartToken: string, code: string | null, locale: Locale): Promise<CartView>;
  listShippingOptions(cartToken: string, country: string): Promise<ShippingOption[]>;
  /** Vorschau der Summen inkl. Steuer fuer Zieladresse und Versandart. */
  quoteCheckout(input: {
    cartToken: string;
    locale: Locale;
    shipToCountry: string;
    shippingRateId?: string | null;
    customerType: CustomerType;
    vatNumber?: string | null;
    /** Rechnungsland fuer das Laenderpraefix einer USt-IdNr. ohne Praefix; ohne Angabe gilt shipToCountry. */
    billingCountry?: string | null;
  }): Promise<CheckoutQuote>;
  /**
   * Erzeugt die Bestellung (Status pending_payment), reserviert Bestand, leert den Warenkorb NICHT
   * (das geschieht nach erfolgreicher Zahlung). Gibt das Klartext-Zugriffstoken fuer die Gast-Bestellseite zurueck.
   */
  placeOrder(input: CheckoutInput): Promise<{ orderId: string; orderNumber: string; accessToken: string }>;
}

/* ------------------------------------------------------------------ */
/* orders  (src/server/orders)                                         */
/* ------------------------------------------------------------------ */

export interface OrdersModule {
  /**
   * Idempotent. Setzt paid, legt/aktualisiert den Zahlungsdatensatz an, leert den zugehoerigen Warenkorb
   * (orders.cart_id), erhoeht usedCount des Rabattcodes atomar (Ueberschreitung von maxUses -> admin_alert)
   * und reiht Folgejobs ein:
   * invoice.issue, supplier.create_purchase_orders, email.send(order_confirmation), payments.sync_fee.
   */
  markOrderPaid(input: {
    orderId: string;
    stripePaymentIntentId: string;
    stripeChargeId?: string | null;
    amountCents: number;
    method?: string | null;
    livemode: boolean;
  }): Promise<void>;
  /**
   * Zahlung fehlgeschlagen/abgelaufen: Bestellung stornieren und Bestand freigeben. Idempotent.
   * Schliesst vorher eine noch offene Stripe-Checkout-Session (Fehler dabei verhindern die Stornierung nicht).
   */
  cancelUnpaidOrder(orderId: string, reason: string): Promise<void>;
  /** Wird vom Lieferantenmodul aufgerufen, sobald eine Sendung erfasst ist. Setzt shipped, sobald alle POs versendet sind; reiht Versandmail ein. */
  onShipmentRecorded(orderId: string, shipmentId: string): Promise<void>;
  /** Versandstand ohne neue Sendung neu bewerten (z. B. nach Stornierung der letzten offenen Lieferantenbestellung). Keine Mail. Idempotent. */
  reevaluateShipmentState(orderId: string): Promise<void>;
  markDelivered(orderId: string): Promise<void>;
  /** Nach bestaetigter Erstattung (Webhook): refundedCents/Status anpassen, Gutschrift- und Mail-Job einreihen. Idempotent je refundId. */
  onRefundSucceeded(refundId: string): Promise<void>;
  /** Bestellung fuer die Kundenansicht per Zugriffstoken (Gast) laden. */
  getOrderByAccessToken(orderNumber: string, accessToken: string): Promise<OrderView | null>;
  getOrderById(orderId: string): Promise<OrderView | null>;
  listOrdersForUser(userId: string): Promise<OrderView[]>;
  /** Naechste fortlaufende Nummer, z. B. nextNumber(tx, "order") -> "O-2026-000001". */
  nextNumber(tx: DbOrTx, kind: "order" | "purchase_order"): Promise<string>;
}

export type OrderView = {
  id: string;
  number: string;
  status: string;
  email: string;
  locale: string;
  createdAt: Date;
  paidAt: Date | null;
  customerType: CustomerType;
  billingAddress: AddressSnapshot;
  shippingAddress: AddressSnapshot;
  shippingMethodName: string | null;
  itemsNetCents: number;
  shippingNetCents: number;
  discountNetCents: number;
  taxCents: number;
  totalCents: number;
  refundedCents: number;
  taxTreatment: string;
  taxBreakdown: TaxBreakdownLine[];
  items: {
    id: string;
    name: string;
    variantTitle: string;
    sku: string;
    quantity: number;
    unitGrossCents: number;
    grossCents: number;
    vatRateBp: number;
  }[];
  shipments: { carrier: string | null; trackingNumber: string | null; trackingUrl: string | null; shippedAt: Date }[];
  invoices: { id: string; fullNumber: string; type: string }[];
};

/* ------------------------------------------------------------------ */
/* payments  (src/server/payments)                                     */
/* ------------------------------------------------------------------ */

export interface PaymentsModule {
  /** true, wenn STRIPE_SECRET_KEY gesetzt und (bei sk_live_) STRIPE_LIVE_MODE_CONFIRMED=true. */
  isStripeConfigured(): boolean;
  stripeMode(): "test" | "live" | "unconfigured";
  /** Erstellt eine Stripe-Checkout-Session fuer eine pending_payment-Bestellung und speichert die Session-ID. */
  createCheckoutSession(input: { orderId: string; accessToken: string }): Promise<{ url: string; sessionId: string }>;
  /** Signatur pruefen, Event idempotent verarbeiten (stripe_events). Wirft DomainError("invalid_signature"). */
  handleWebhook(rawBody: string, signatureHeader: string | null): Promise<{ handled: boolean; type: string }>;
  /** Erstattung ueber Stripe anstossen; Abschluss erfolgt ueber den Webhook -> orders.onRefundSucceeded. */
  /** paymentId: gezielt eine bestimmte (z. B. doppelte) Zahlung erstatten; ohne Angabe die Hauptzahlung der Bestellung. */
  refundOrder(input: { orderId: string; amountCents: number; reason?: string; actorId?: string | null; paymentId?: string | null }): Promise<{ refundId: string }>;
  /** Stripe-Gebuehr der Zahlung nachladen und im Journal verbuchen (Job payments.sync_fee). */
  syncPaymentFee(paymentId: string): Promise<void>;
}

/* ------------------------------------------------------------------ */
/* accounting  (src/server/accounting)                                 */
/* ------------------------------------------------------------------ */

export interface AccountingModule {
  /**
   * Idempotent je Bestellung. Erstellt das Verkaufsdokument mit fortlaufender Nummer:
   * - "invoice" bei b2b oder invoiceRequested (Italien: FatturaPA-XML wird erzeugt, sdiStatus = pending),
   * - sonst "receipt" (Zahlungsbeleg; Fernverkauf B2C ohne Rechnungspflicht, Erfassung in den Corrispettivi).
   * Verbucht den Umsatz im Journal (type sale).
   */
  issueDocumentForOrder(orderId: string): Promise<{ invoiceId: string }>;
  /** Idempotent je Erstattung. Gutschrift (nota di credito) zur Rechnung bzw. Korrekturbeleg; Journal type refund. */
  issueCreditNoteForRefund(refundId: string): Promise<{ invoiceId: string }>;
  /** PDF des Dokuments in der Sprache des Dokuments. */
  renderInvoicePdf(invoiceId: string): Promise<{ filename: string; bytes: Uint8Array }>;
  /** Journalbuchung; dedupeKey macht den Aufruf idempotent. */
  recordLedgerEntry(
    entry: {
      date: Date;
      type: "sale" | "refund" | "stripe_fee" | "supplier_cost" | "shipping_cost" | "expense" | "tax_payment" | "payout" | "other";
      description: string;
      amountCents: number;
      vatCents?: number;
      vatRateBp?: number | null;
      country?: string | null;
      taxTreatment?: string | null;
      orderId?: string | null;
      invoiceId?: string | null;
      purchaseOrderId?: string | null;
      expenseId?: string | null;
      paymentId?: string | null;
      refundId?: string | null;
      dedupeKey: string;
    },
    tx?: DbOrTx,
  ): Promise<void>;
  // Auswertungen (OSS-Quartalsmeldung, Corrispettivi-Register, IVA-Liquidation, Forfettario-Uebersicht,
  // Gewinn- und Verlustuebersicht, CSV-Exporte) exportiert das Modul zusaetzlich.
}

/* ------------------------------------------------------------------ */
/* suppliers  (src/server/suppliers)                                   */
/* ------------------------------------------------------------------ */

export interface SuppliersModule {
  /** Idempotent. Teilt die Bestellung nach Lieferant auf und legt je Lieferant eine PO an; bei autoForward wird supplier.send_purchase_order eingereiht. */
  createPurchaseOrdersForOrder(orderId: string): Promise<{ purchaseOrderIds: string[] }>;
  /**
   * Uebermittelt die PO (E-Mail mit CSV-Anhang, API-Adapter oder manuell markiert). Idempotent bei Status sent.
   * Fuer stornierte oder vollstaendig erstattete Kundenbestellungen wird nichts uebermittelt (PO wird storniert).
   */
  sendPurchaseOrder(purchaseOrderId: string): Promise<void>;
  /** Sendungsdaten erfassen (manuell, CSV-Import oder Adapter), danach orders.onShipmentRecorded. */
  recordShipment(input: {
    purchaseOrderId: string;
    carrier?: string | null;
    trackingNumber?: string | null;
    trackingUrl?: string | null;
    shippedAt?: Date;
  }): Promise<{ shipmentId: string }>;
  /** Feed des Lieferanten abrufen und Bestand/Einkaufspreise (optional Verkaufspreise, neue Artikel) abgleichen. */
  syncSupplierFeed(supplierId: string): Promise<{ runId: string }>;
  /** Reiht fuer alle faelligen Lieferanten (syncIntervalMinutes) supplier.sync_feed ein. */
  enqueueDueFeedSyncs(): Promise<number>;
  /** Bestell-CSV einer PO (Anhang der Bestell-Mail, Download in der Verwaltung). */
  buildPurchaseOrderCsv(purchaseOrderId: string): Promise<{ filename: string; content: string }>;
}

/* ------------------------------------------------------------------ */
/* jobs  (src/server/jobs)                                             */
/* ------------------------------------------------------------------ */

/** Alle Jobtypen und ihre Nutzdaten. Handler werden in src/server/jobs/handlers.ts registriert. */
export type JobPayloads = {
  "invoice.issue": { orderId: string };
  "invoice.credit_note": { refundId: string };
  "supplier.create_purchase_orders": { orderId: string };
  "supplier.send_purchase_order": { purchaseOrderId: string };
  "supplier.sync_feed": { supplierId: string };
  /** Sendungsdaten einer per API uebermittelten PO beim Lieferanten abfragen. */
  "supplier.poll_tracking": { purchaseOrderId: string };
  "payments.sync_fee": { paymentId: string };
  "orders.cancel_unpaid": { orderId: string };
  "email.send": EmailMessage;
  "maintenance.cleanup": Record<string, never>;

  /*
   * NEXORA 1.0 - Erweiterungs-Jobtypen. Handler registrieren die Fachmodule selbst ueber
   * registerJobHandler(type, fn) aus "@/server/jobs/registry" (siehe dort). Fehlt der Handler,
   * schlaegt der Job mit "job_handler_missing" fehl (Status dead + admin_alert), nie still.
   */
  /** Profit Engine: Preise neu berechnen (alle oder ausgewaehlte Produkte). Handler: @/server/pricing */
  "pricing.reprice": { productIds?: string[]; reason?: string };
  /** Product Finder: Kandidaten neu bewerten (alle oder eines Lieferanten). Handler: @/server/finder */
  "finder.rescore": { supplierId?: string; candidateIds?: string[] };
  /** GPSR-/Compliance-Pruefung erneut ausfuehren. Handler: @/server/compliance */
  "compliance.recheck": { productIds?: string[] };
  /** Stripe-Guthaben spiegeln. Handler: @/server/stripe-account */
  "stripe.sync_balance": Record<string, never>;
  /** Stripe-Auszahlungen spiegeln (ab Zeitpunkt, ISO-8601). Handler: @/server/stripe-account */
  "stripe.sync_payouts": { since?: string };
  /** Stripe-Anfechtungen spiegeln. Handler: @/server/stripe-account */
  "stripe.sync_disputes": { since?: string };
  /** Warenkorbabbruch-Hinweise (nur mit Einwilligung). Handler: @/server/marketing */
  "marketing.abandoned_cart": Record<string, never>;
  /** Telegram-Nachricht an den Betreiber. Handler: @/server/notify */
  "notify.telegram": { kind: string; text: string; data?: Record<string, unknown> };
  /** Datensicherung. Handler: @/server/ops */
  "backup.run": { kind: "database" | "files" | "full"; triggeredBy?: string | null };
  /** Taegliche Pruefung des Control Centers (Limits, Liquiditaet, Fristen, Empfehlungen). Handler: @/server/control */
  "control.daily_check": { date?: string };
};
export type JobType = keyof JobPayloads;

/** Jobtypen mit fest eingebautem Handler (src/server/jobs/handlers.ts). */
export type CoreJobType =
  | "invoice.issue"
  | "invoice.credit_note"
  | "supplier.create_purchase_orders"
  | "supplier.send_purchase_order"
  | "supplier.sync_feed"
  | "supplier.poll_tracking"
  | "payments.sync_fee"
  | "orders.cancel_unpaid"
  | "email.send"
  | "maintenance.cleanup";
/** Jobtypen, deren Handler die Fachmodule per registerJobHandler() registrieren. */
export type ExtensionJobType = Exclude<JobType, CoreJobType>;

export interface JobsModule {
  /** Reiht einen Job ein. Mit `tx` nimmt der Job an der Transaktion teil (Outbox-Muster). Gleiches dedupeKey = kein Duplikat. */
  enqueueJob<T extends JobType>(
    type: T,
    payload: JobPayloads[T],
    opts?: { runAt?: Date; dedupeKey?: string; maxAttempts?: number; tx?: DbOrTx },
  ): Promise<void>;
  /** Faellige Jobs verarbeiten (mit Sperre, Retry mit exponentiellem Backoff). Gibt die Anzahl verarbeiteter Jobs zurueck. */
  runDueJobs(opts?: { limit?: number; workerId?: string }): Promise<number>;
  /** Wiederkehrende Aufgaben einplanen (Feed-Sync, Tracking-Abruf, unbezahlte Bestellungen stornieren, Aufraeumen). Vom Cron/Worker je Minute aufgerufen. */
  scheduleRecurring(): Promise<void>;
}

/* ------------------------------------------------------------------ */
/* email  (src/server/email)                                           */
/* ------------------------------------------------------------------ */

export type EmailTemplate =
  | "order_confirmation"
  | "order_shipped"
  | "order_refunded"
  | "order_cancelled"
  | "invoice_available"
  | "password_reset"
  | "email_verify"
  | "supplier_purchase_order"
  | "admin_alert"
  /** Kundenservice (Tickets, Retouren); Renderer: renderServiceNotification aus @/server/service. */
  | "service_notification"
  /** Bitte um Bewertung nach der Zustellung (nur Bestellungen mit Kundenkonto); data { orderId }. */
  | "review_request"
  /** Double-Opt-in-Bestaetigung (Inhalt fertig aufbereitet vom Marketing-Modul). */
  | "marketing_confirm"
  /** Warenkorb-Erinnerung mit Einwilligung (Inhalt fertig aufbereitet vom Marketing-Modul). */
  | "marketing_abandoned_cart"
  /** Einladung eines Verwaltungskontos mit Link zum Festlegen des Passworts; data { url, name?, role?, expiresInMinutes? }. */
  | "staff_invite";

/** Zusaetzliche Kopfzeilen, die das E-Mail-Modul weitergibt (nur diese Namen; Werte ohne Zeilenumbruch). */
export const EMAIL_HEADER_NAMES = ["List-Unsubscribe", "List-Unsubscribe-Post"] as const;
export type EmailHeaderName = (typeof EMAIL_HEADER_NAMES)[number];

export type EmailMessage = {
  to: string;
  template: EmailTemplate;
  locale: Locale;
  /** Template-Daten; z. B. { orderId } - das Template laedt die Bestellung selbst. */
  data: Record<string, unknown>;
  entity?: string;
  entityId?: string;
  /** Optionale Kopfzeilen (z. B. List-Unsubscribe fuer Werbemails, RFC 2369 / RFC 8058). */
  headers?: Partial<Record<EmailHeaderName, string>>;
};

export interface EmailModule {
  /** Rendert und versendet sofort (SMTP) bzw. protokolliert nur, wenn kein SMTP konfiguriert ist. Schreibt email_log. */
  sendEmail(message: EmailMessage): Promise<void>;
}

/* ------------------------------------------------------------------ */
/* auth + security  (src/server/auth)                                  */
/* ------------------------------------------------------------------ */

export type SessionUser = {
  id: string;
  email: string;
  name: string | null;
  /** Rollen und Berechtigungen: src/lib/permissions.ts (can, requirePermission). */
  role: UserRole;
  locale: string;
  /** Gewaehlte Verwaltungssprache; null = Cookie admin_locale bzw. Deutsch (siehe src/i18n/admin.ts). */
  adminLocale: "de" | "it" | null;
  mfaEnabled: boolean;
  /** false, solange bei aktivem TOTP der zweite Faktor in dieser Sitzung fehlt. */
  mfaVerified: boolean;
};

export interface AuthModule {
  /** Aktueller Benutzer aus dem Session-Cookie (Server Components / Route Handler / Server Actions). */
  getCurrentUser(): Promise<SessionUser | null>;
  /** Wirft DomainError("unauthenticated") bzw. leitet in Seiten zur Anmeldung um (siehe Modul). */
  requireUser(): Promise<SessionUser>;
  /** Nur staff/admin mit bestaetigtem zweiten Faktor (falls aktiviert). Wirft DomainError("forbidden"). */
  requireStaff(): Promise<SessionUser>;
  requireAdmin(): Promise<SessionUser>;
  /** Protokolliert sicherheits- und geschaeftsrelevante Aktionen im audit_log. */
  audit(input: { action: string; entity?: string; entityId?: string; data?: Record<string, unknown>; actor?: SessionUser | null }): Promise<void>;
  /** Wirft DomainError("rate_limited"), wenn das Limit je Schluessel im Zeitfenster ueberschritten ist. */
  rateLimit(key: string, limit: number, windowSeconds: number): Promise<void>;
  /** AES-256-GCM mit APP_SECRET, fuer Lieferanten-Zugangsdaten und TOTP-Geheimnisse. */
  encryptSecret(plain: string): string;
  decryptSecret(encrypted: string): string;
  /** SHA-256 (hex) fuer Tokens, die nur gehasht gespeichert werden. */
  hashToken(token: string): string;
  /** Kryptografisch zufaelliges URL-sicheres Token. */
  randomToken(bytes?: number): string;
}

/* ================================================================== */
/* NEXORA 1.0 - Vertraege der neuen Module                             */
/* ================================================================== */
/*
 * Gemeinsame Regeln fuer alle folgenden Module:
 * - Geld in Integer-Cent, Saetze in Basispunkten. Unbekannte Werte sind null (nie 0 erfinden) und werden
 *   zusaetzlich in einem Feld `unknown` (Schluesselliste) ausgewiesen.
 * - Modulfunktionen pruefen KEINE Berechtigung (Ausnahme: ausdruecklich vermerkt); das tut die aufrufende
 *   Server Action / der Route Handler mit requirePermission() und schreibt writeAudit().
 * - Funktionen mit `tx`-Parameter laufen in der Transaktion des Aufrufers und nutzen ausschliesslich dieses tx.
 * - Fehler als DomainError mit stabilem code (UI uebersetzt ueber den Code).
 */

export type ComplianceStatus = "ok" | "missing" | "blocked";
export type ApprovalState = "none" | "pending" | "approved" | "rejected";
export type ControlMode = "manual" | "semi" | "autopilot";
export type Paginated<T> = { items: T[]; total: number; page: number; pageSize: number };
/** Status einer externen Verbindung: ehrlich gekennzeichnet, nie vorgetaeuscht. */
export type ConnectionState = "connected" | "not_connected" | "error";
export type { ComplianceIssue, F24Line, ScoreBreakdown, TicketAttachment };

/* ------------------------------------------------------------------ */
/* pricing  (src/server/pricing) - Profit Engine                       */
/* ------------------------------------------------------------------ */

/** Vollkosten einer Variante je Stueck bei einem Verkaufspreis. */
export type CostBreakdown = {
  variantId: string;
  /** Verkaufspreis in der Preisbedeutung laut Einstellungen (Standard brutto). */
  priceCents: number;
  /** Erloes ohne Umsatzsteuer (Inlandsverkauf als Referenz; bei forfettario = Preis). */
  netRevenueCents: number | null;
  vatCents: number | null;
  purchaseCents: number;
  supplierShippingCents: number | null;
  paymentFeeCents: number | null;
  returnCostCents: number | null;
  adCostCents: number | null;
  otherCostCents: number | null;
  /** null, sobald ein Pflichtanteil unbekannt ist. */
  totalCostCents: number | null;
  profitCents: number | null;
  marginBp: number | null;
  /** Schluessel der unbekannten Anteile, z. B. ["supplierShippingCents", "paymentFeeCents"]. */
  unknown: string[];
  /** Angewendete Preisregel (pricing_rules.id) oder null = Standardwerte aus settings.pricing. */
  ruleId: string | null;
};

export type PriceRecommendation = {
  variantId: string;
  currentPriceCents: number;
  /** null, wenn mangels Daten keine Empfehlung moeglich ist. */
  recommendedPriceCents: number | null;
  /** Mindestpreis fuer Mindestgewinn und Mindestmarge. */
  minPriceCents: number | null;
  maxPriceCents: number | null;
  /** Stabile Begruendungscodes, z. B. "target_margin", "min_profit", "max_price_cap", "rounding_x90". */
  reasons: string[];
  ruleId: string | null;
  unknown: string[];
};

export type VariantEvaluation = {
  variantId: string;
  status: "ok" | "below_min_profit" | "below_min_margin" | "negative_margin" | "above_max_price" | "unknown";
  cost: CostBreakdown;
  recommendation: PriceRecommendation;
  /** Was applyRules tun wuerde bzw. getan hat (abhaengig von autoAdjust/autoDeactivate und Control-Modus). */
  action: "none" | "adjust_price" | "deactivate";
};

export interface PricingModule {
  /** Vollkostenrechnung; ohne priceCents zum aktuellen Preis. */
  computeCost(variantId: string, opts?: { priceCents?: number }): Promise<CostBreakdown>;
  recommendPrice(variantId: string): Promise<PriceRecommendation>;
  evaluateVariant(variantId: string): Promise<VariantEvaluation>;
  /** Regeln auf alle Varianten eines Produkts anwenden; dryRun aendert nichts. Aenderungen erzeugen control_events. */
  applyRules(productId: string, opts?: { dryRun?: boolean; actorId?: string | null }): Promise<{ evaluations: VariantEvaluation[]; adjusted: number; deactivated: number }>;
  /** Job pricing.reprice. */
  repriceAll(opts?: { productIds?: string[]; dryRun?: boolean }): Promise<{ checked: number; adjusted: number; deactivated: number; unknown: number }>;
}

/* ------------------------------------------------------------------ */
/* finder  (src/server/finder) - Product Finder                        */
/* ------------------------------------------------------------------ */

export type CandidateStatus = "new" | "shortlisted" | "rejected" | "imported";

export type CandidateListItem = {
  id: string;
  supplierId: string;
  supplierName: string;
  supplierSku: string;
  title: string;
  categoryHint: string | null;
  costCents: number | null;
  shippingCents: number | null;
  stock: number | null;
  deliveryDaysMin: number | null;
  deliveryDaysMax: number | null;
  warehouseCountry: string | null;
  imageUrls: string[];
  imageRights: "unknown" | "supplier_licensed" | "own";
  /** 0-100; null = nicht bewertet. Marktdaten ohne offizielle Quelle stehen in unknownFactors. */
  score: number | null;
  scoreBreakdown: ScoreBreakdown | null;
  unknownFactors: string[];
  status: CandidateStatus;
  importedProductId: string | null;
  firstSeenAt: Date;
  lastSeenAt: Date;
};

export interface FinderModule {
  /** Job finder.rescore. Bewertet aus Lieferantendaten und eigenen Verkaufsdaten; nichts wird geschaetzt oder erfunden. */
  rescoreCandidates(opts?: { supplierId?: string; candidateIds?: string[] }): Promise<{ scored: number; skipped: number }>;
  /** Legt einen Produktentwurf (status draft, approvalState none) an. Wirft DomainError("candidate_already_imported"). */
  importCandidate(candidateId: string, opts: { actorId: string; categoryId?: string | null }): Promise<{ productId: string }>;
  listCandidates(query?: {
    status?: CandidateStatus;
    supplierId?: string;
    minScore?: number;
    search?: string;
    sort?: "score" | "newest" | "cost";
    page?: number;
    pageSize?: number;
  }): Promise<Paginated<CandidateListItem>>;
}

/* ------------------------------------------------------------------ */
/* compliance  (src/server/compliance) - GPSR                          */
/* ------------------------------------------------------------------ */

export interface ComplianceModule {
  /**
   * Prueft Pflichtangaben (Hersteller, EU-Verantwortlicher, Warnhinweise je Shop-Sprache, CE wo noetig, Bilder,
   * Bildrechte). persist (Standard true) schreibt complianceStatus/-Issues/-CheckedAt ans Produkt.
   * Bei settings.compliance.blockWithoutGpsr wird ein aktives Produkt mit blocking-Befund auf "blocked" gesetzt.
   */
  checkProduct(productId: string, opts?: { persist?: boolean }): Promise<{ status: ComplianceStatus; issues: ComplianceIssue[] }>;
  /** Job compliance.recheck. */
  recheckAll(opts?: { productIds?: string[] }): Promise<{ checked: number; ok: number; missing: number; blocked: number }>;
}

/* ------------------------------------------------------------------ */
/* publisher  (src/server/publisher) - Product Publisher               */
/* ------------------------------------------------------------------ */

export type PublishCheck = {
  /** z. B. "compliance", "profitability", "translations", "images", "stock", "category", "price". */
  code: string;
  ok: boolean;
  severity: "blocking" | "warning";
  message?: string | null;
};

export interface PublisherModule {
  /**
   * Prueft Qualitaet, Recht (compliance), Sicherheit und Rentabilitaet (pricing). Bei settings.control.requireApproval.newProducts
   * -> approvalState "pending"; sonst und wenn alle blocking-Pruefungen ok sind -> veroeffentlicht (status active).
   */
  requestPublish(productId: string, actorId: string | null): Promise<{ state: ApprovalState; published: boolean; checks: PublishCheck[] }>;
  /** Freigabe (Berechtigung products.publish beim Aufrufer). Veroeffentlicht nur, wenn alle blocking-Pruefungen ok sind. */
  approve(productId: string, actorId: string, note?: string | null): Promise<{ published: boolean; checks: PublishCheck[] }>;
  reject(productId: string, actorId: string, reason: string): Promise<void>;
  /** Autopilot: veroeffentlicht freigegebene/freigabefreie Produkte, die alle Pruefungen bestehen (nur im Modus autopilot). */
  autoPublishEligible(opts?: { limit?: number }): Promise<{ published: string[]; skipped: { productId: string; reasons: string[] }[] }>;
}

/* ------------------------------------------------------------------ */
/* reviews  (src/server/reviews) - nur verifizierte Kaeufe             */
/* ------------------------------------------------------------------ */

export type PublicReview = {
  id: string;
  rating: number;
  title: string | null;
  body: string | null;
  authorName: string | null;
  locale: string;
  createdAt: Date;
  /** Immer true: es gibt nur Bewertungen aus Bestellungen. */
  verifiedPurchase: true;
};

export type RatingSummary = { average: number | null; count: number };

export interface ReviewsModule {
  /** Bestellpositionen bezahlter/zugestellter Bestellungen des Kunden, die noch nicht bewertet sind. */
  listReviewableItems(userId: string): Promise<{ orderItemId: string; orderNumber: string; productId: string; productName: string; deliveredAt: Date | null }[]>;
  /** Nur fuer eine eigene, bezahlte Bestellposition; Status pending bis zur Moderation. DomainError("review_not_allowed" | "review_exists"). */
  submitReview(input: {
    orderItemId: string;
    userId: string;
    rating: number;
    title?: string | null;
    body?: string | null;
    authorName?: string | null;
    locale: Locale;
  }): Promise<{ reviewId: string; status: "pending" | "published" }>;
  listPublishedReviews(productId: string, opts?: { locale?: Locale; page?: number; pageSize?: number }): Promise<Paginated<PublicReview> & { summary: RatingSummary }>;
  getRatingSummaries(productIds: string[]): Promise<Record<string, RatingSummary>>;
  moderateReview(reviewId: string, decision: "published" | "rejected", actorId: string, note?: string | null): Promise<void>;
}

/* ------------------------------------------------------------------ */
/* wishlist  (src/server/wishlist)                                     */
/* ------------------------------------------------------------------ */

/** Angemeldet: userId; Gast: Klartext-Token aus dem Cookie (in der DB nur gehasht). */
export type WishlistOwner = { userId: string } | { token: string };

export type WishlistView = { id: string; items: (CatalogProductSummary & { addedAt: Date; variantId: string | null })[] };

export interface WishlistModule {
  getWishlist(owner: WishlistOwner | null, locale: Locale): Promise<WishlistView | null>;
  /** Legt bei Gaesten ohne Token eine Liste an und gibt das neue Klartext-Token zurueck (sonst null). */
  addToWishlist(owner: WishlistOwner | null, productId: string, opts: { variantId?: string | null; locale: Locale }): Promise<{ token: string | null; wishlist: WishlistView }>;
  removeFromWishlist(owner: WishlistOwner, productId: string, locale: Locale): Promise<WishlistView>;
  /** Nach der Anmeldung: Gastliste in die Kundenliste uebernehmen (idempotent). */
  mergeGuestWishlist(token: string, userId: string): Promise<void>;
}

/* ------------------------------------------------------------------ */
/* compare  (rein clientseitig erlaubt)                                */
/* ------------------------------------------------------------------ */

export type CompareItem = {
  productId: string;
  slug: string;
  name: string;
  imageUrl: string | null;
  fromPriceCents: number;
  available: boolean;
  brand: string | null;
  categoryName: string | null;
  /** Vergleichbare Merkmale aus Variantenoptionen; fehlende Werte fehlen (nicht "unbekannt" erfinden). */
  attributes: Record<string, string>;
  rating: RatingSummary | null;
};

/** Optionaler Serverteil (z. B. in src/server/catalog oder einer Route); die Vergleichsliste selbst lebt im Browser (localStorage, max. 4). */
export interface CompareModule {
  getCompareItems(productIds: string[], locale: Locale): Promise<CompareItem[]>;
}

/* ------------------------------------------------------------------ */
/* service  (src/server/service) - Tickets, Retouren, Reklamationen    */
/* ------------------------------------------------------------------ */

export type TicketType = "question" | "complaint" | "delivery" | "return" | "payment" | "other";
export type TicketStatus = "open" | "waiting_customer" | "waiting_staff" | "resolved" | "closed";
export type TicketPriority = "low" | "normal" | "high" | "urgent";
export type TicketChannel = "web" | "email" | "chat" | "whatsapp";
export type ReturnStatus = "requested" | "approved" | "rejected" | "received" | "refunded" | "closed";

export type TicketMessageView = {
  id: string;
  authorType: "customer" | "staff" | "assistant" | "system";
  authorName: string | null;
  body: string;
  internal: boolean;
  attachments: TicketAttachment[];
  createdAt: Date;
};

export type TicketView = {
  id: string;
  number: string;
  email: string;
  userId: string | null;
  orderId: string | null;
  orderNumber: string | null;
  type: TicketType;
  status: TicketStatus;
  priority: TicketPriority;
  channel: TicketChannel;
  subject: string;
  locale: string;
  assignedTo: string | null;
  createdAt: Date;
  lastMessageAt: Date | null;
  /** Fuer Kunden ohne interne Notizen. */
  messages: TicketMessageView[];
};

export type ReturnRequestView = {
  id: string;
  number: string;
  kind: "return" | "complaint";
  orderId: string;
  orderNumber: string;
  status: ReturnStatus;
  reason: string;
  customerNote: string | null;
  staffNote: string | null;
  refundId: string | null;
  labelUrl: string | null;
  items: { orderItemId: string; name: string; quantity: number; reason: string | null }[];
  createdAt: Date;
};

export interface ServiceModule {
  /** Gaeste erhalten ein Klartext-Zugriffstoken (nur Hash in der DB). Benachrichtigt den Betreiber (notify). */
  createTicket(input: {
    email: string;
    userId?: string | null;
    orderId?: string | null;
    type: TicketType;
    subject: string;
    body: string;
    locale: Locale;
    channel?: TicketChannel;
    attachments?: TicketAttachment[];
  }): Promise<{ ticketId: string; number: string; accessToken: string | null }>;
  addMessage(input: {
    ticketId: string;
    authorType: "customer" | "staff" | "assistant" | "system";
    authorId?: string | null;
    body: string;
    internal?: boolean;
    attachments?: TicketAttachment[];
  }): Promise<{ messageId: string }>;
  /** Kundenansicht (ohne interne Notizen): eigenes Ticket per userId oder Gast per Nummer + Token. */
  getTicketForCustomer(ref: { ticketId: string; userId: string } | { number: string; accessToken: string }): Promise<TicketView | null>;
  listTicketsForUser(userId: string): Promise<Omit<TicketView, "messages">[]>;
  adminListTickets(query?: { status?: TicketStatus; type?: TicketType; assignedTo?: string; search?: string; page?: number; pageSize?: number }): Promise<Paginated<Omit<TicketView, "messages">>>;
  adminGetTicket(ticketId: string): Promise<TicketView | null>;
  setTicketStatus(ticketId: string, status: TicketStatus, actorId: string): Promise<void>;
  assignTicket(ticketId: string, assigneeId: string | null, actorId: string): Promise<void>;
  /** Retoure/Reklamation zu einer eigenen, bezahlten Bestellung. DomainError("return_not_allowed" | "return_quantity_exceeded"). */
  createReturnRequest(input: {
    orderId: string;
    userId?: string | null;
    /** Gast: Bestellnummer + Zugriffstoken der Bestellung. */
    orderAccess?: { orderNumber: string; accessToken: string };
    kind: "return" | "complaint";
    reason: string;
    customerNote?: string | null;
    items: { orderItemId: string; quantity: number; reason?: string | null }[];
  }): Promise<{ returnRequestId: string; number: string }>;
  listReturnRequestsForUser(userId: string): Promise<ReturnRequestView[]>;
  adminListReturnRequests(query?: { status?: ReturnStatus; kind?: "return" | "complaint"; page?: number; pageSize?: number }): Promise<Paginated<ReturnRequestView>>;
  /** Statuswechsel; "refunded" nur mit erfolgter Erstattung ueber payments.refundOrder (refundId). */
  setReturnStatus(returnRequestId: string, status: ReturnStatus, actorId: string, opts?: { staffNote?: string | null; refundId?: string | null; labelUrl?: string | null }): Promise<void>;
}

/* ------------------------------------------------------------------ */
/* assistant  (src/server/assistant) - regelbasiert, ohne KI-Dienst    */
/* ------------------------------------------------------------------ */

export interface AssistantModule {
  /**
   * Beantwortet Fragen aus faq_entries (Sprache it/de/en, Rueckfall Italienisch) und einfachen Regeln
   * (z. B. Bestellstatus nur mit Nummer + Token). Ohne sicheren Treffer: escalate = true (Ticket anbieten).
   */
  answer(
    question: string,
    locale: Locale,
    context?: { userId?: string | null; orderNumber?: string | null; orderAccessToken?: string | null },
  ): Promise<{ answer: string; sources: { faqId: string; question: string }[]; escalate: boolean }>;
}

/* ------------------------------------------------------------------ */
/* control  (src/server/control) - Control Center                      */
/* ------------------------------------------------------------------ */

/** Automatisierbare Handlungen, die das Control Center freigibt oder sperrt. */
export type ControlActionKind =
  | "purchase_order.send"
  | "price.adjust"
  | "product.publish"
  | "product.deactivate"
  | "ad.spend"
  | "sales.checkout";

export type ControlEventInput = {
  kind: string;
  severity?: "info" | "warning" | "critical";
  message: string;
  data?: Record<string, unknown>;
  entity?: string | null;
  entityId?: string | null;
  actorId?: string | null;
};

export interface ControlModule {
  getMode(): Promise<ControlMode>;
  /**
   * Wirft DomainError("control_blocked", ..., { kind, reasons }) wenn Not-Aus, Modus oder Limits die Handlung
   * verbieten (z. B. "killswitch_sales" sperrt die Kasse). Protokolliert Sperren als control_event.
   */
  assertAllowed(kind: ControlActionKind, ctx?: { amountCents?: number; automatic?: boolean; entity?: string; entityId?: string }): Promise<void>;
  /** Schreibt control_events; mit tx in der Transaktion des Aufrufers. */
  recordEvent(event: ControlEventInput, tx?: DbOrTx): Promise<void>;
  /**
   * Vor jeder Lieferantenbestellung: Bestand, Einkaufspreis, Deckungsbeitrag, Liquiditaet (Mindestreserve),
   * Tages-/Monatslimit, Hoechstbetrag je Bestellung, Not-Aus. reasons = stabile Codes.
   */
  checkPurchaseOrderAllowed(po: { purchaseOrderId: string; automatic: boolean }): Promise<{ allowed: boolean; requiresApproval: boolean; reasons: string[] }>;
}

/* ------------------------------------------------------------------ */
/* cashflow  (src/server/cashflow)                                     */
/* ------------------------------------------------------------------ */

export type CashflowSnapshot = {
  asOf: Date;
  /** Von Kunden bezahlt (Zeitraum, aus payments). */
  paidCents: number;
  /** Stripe: ausstehend / verfuegbar (letzte Momentaufnahme); null = Stripe nicht verbunden. */
  pendingCents: number | null;
  availableCents: number | null;
  /** Auszahlungen unterwegs (payouts pending/in_transit). */
  inTransitCents: number | null;
  /** Kontostand laut letztem Kontoauszug-Import; null = kein Import. */
  inBankCents: number | null;
  reserves: {
    taxCents: number;
    socialCents: number;
    refundCents: number;
    chargebackCents: number;
    fixedCostsCents: number;
    totalCents: number;
    /** false, solange der Betreiber die Ruecklagensaetze nicht festgelegt hat. */
    configured: boolean;
  };
  /** Frei verfuegbar = (verfuegbar + auf dem Konto) - Ruecklagen; null wenn eine Quelle unbekannt ist. */
  freeCents: number | null;
  sources: { stripe: ConnectionState; balanceTakenAt: Date | null; bankImportedAt: Date | null };
  unknown: string[];
};

export interface CashflowModule {
  getCashflow(opts?: { from?: Date; to?: Date }): Promise<CashflowSnapshot>;
}

/* ------------------------------------------------------------------ */
/* stripe-account  (src/server/stripe-account)                         */
/* ------------------------------------------------------------------ */

export type StripeSyncOutcome = { status: "ok"; count: number } | { status: "not_connected" };

export interface StripeAccountModule {
  /** Job stripe.sync_balance: schreibt stripe_balance_snapshots. Ohne Stripe-Schluessel: not_connected, kein Fehler. */
  syncBalance(): Promise<StripeSyncOutcome>;
  /** Job stripe.sync_payouts: Upsert in payouts (idempotent ueber stripe_payout_id). */
  syncPayouts(opts?: { since?: Date }): Promise<StripeSyncOutcome>;
  /** Job stripe.sync_disputes: Upsert in disputes (idempotent ueber stripe_dispute_id). */
  syncDisputes(opts?: { since?: Date }): Promise<StripeSyncOutcome>;
}

/* ------------------------------------------------------------------ */
/* bank  (src/server/bank) - Kontoauszug-Import und Abgleich           */
/* ------------------------------------------------------------------ */

export interface BankModule {
  /** CSV (Spaltenzuordnung optional) oder CAMT.053-XML; Dubletten ueber dedupe_hash. DomainError("bank_file_invalid"). */
  importStatement(
    file: { filename: string; content: string },
    format: "csv" | "camt053",
    opts: { actorId: string; csvMapping?: Record<string, string> },
  ): Promise<{ importId: string; rows: number; inserted: number; duplicates: number }>;
  /** Ordnet Gutschriften den Stripe-Auszahlungen zu (Betrag, Datumsfenster, Referenz). */
  reconcile(opts?: { importId?: string; actorId?: string | null }): Promise<{ matched: number; unmatched: number }>;
}

/* ------------------------------------------------------------------ */
/* tax-center  (src/server/tax-center) - Steuerkalender, F24, INPS     */
/* ------------------------------------------------------------------ */

export type TaxDeadlineView = {
  id: string;
  dueDate: string;
  kind: string;
  title: string;
  description: string | null;
  status: "open" | "prepared" | "paid" | "skipped";
  amountEstimateCents: number | null;
  notes: string | null;
};

export type TaxEstimate = {
  /** Immer true: Schaetzung, keine Steuerberechnung mit Rechtswirkung. */
  estimate: true;
  year: number;
  amountCents: number | null;
  basis: { label: string; amountCents: number | null }[];
  unknown: string[];
  notes: string[];
};

export interface TaxCenterModule {
  /** Erzeugt fehlende Fristen idempotent (dedupe_key) und listet sie. */
  listDeadlines(query?: { from?: string; to?: string; status?: TaxDeadlineView["status"] }): Promise<TaxDeadlineView[]>;
  /** F24-Entwurf (nie Uebermittlung, nie Zahlung). period z. B. "2026-06". */
  prepareF24(period: string, actorId: string): Promise<{ draftId: string; lines: F24Line[]; totalCents: number; estimate: true }>;
  estimateInps(year: number): Promise<TaxEstimate>;
  estimateTaxReserve(year: number): Promise<TaxEstimate>;
}

/* ------------------------------------------------------------------ */
/* marketing  (src/server/marketing)                                   */
/* ------------------------------------------------------------------ */

export type CampaignView = {
  id: string;
  name: string;
  channel: string;
  status: "draft" | "scheduled" | "active" | "ended";
  discountCode: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  budgetCents: number | null;
  notes: string | null;
};

export interface MarketingModule {
  /** Google-Merchant-Feed (RSS 2.0 / g:-Namensraum) nur aus aktiven, verkaeuflichen, compliance-ok Produkten. */
  merchantFeed(locale: Locale): Promise<{ contentType: string; body: string; itemCount: number; skipped: { productId: string; reasons: string[] }[] }>;
  /** Speichert eine Einwilligung mit Nachweis; liefert das Klartext-Token fuer Bestaetigung/Abmeldung. */
  recordConsent(input: { email: string; userId?: string | null; source: string; locale: Locale; consentVersion?: string | null }): Promise<{ consentId: string; token: string }>;
  withdrawConsent(ref: { token: string } | { email: string }): Promise<{ withdrawn: number }>;
  /** Job marketing.abandoned_cart: nur wenn settings.marketing.abandonedCartEnabled und gueltige Einwilligung. */
  runAbandonedCart(now?: Date): Promise<{ sent: number; skipped: number }>;
  listCampaigns(query?: { status?: CampaignView["status"] }): Promise<CampaignView[]>;
}

/* ------------------------------------------------------------------ */
/* notify  (src/server/notify)                                         */
/* ------------------------------------------------------------------ */

export type NotifyChannelResult = "sent" | "queued" | "disabled" | "not_connected" | "failed";

export interface NotifyModule {
  /**
   * Meldung an den Betreiber: Telegram (TELEGRAM_BOT_TOKEN + settings.notifications) per Job notify.telegram,
   * E-Mail per admin_alert. kind = stabiler Code (z. B. "order_paid", "purchase_order_blocked", "dispute_created").
   * Wirft nie wegen eines nicht verbundenen Kanals.
   */
  notifyAdmin(kind: string, data: Record<string, unknown>): Promise<{ telegram: NotifyChannelResult; email: NotifyChannelResult }>;
}

/* ------------------------------------------------------------------ */
/* ops  (src/server/ops) - Fehlerprotokoll, Backups, Systemstatus      */
/* ------------------------------------------------------------------ */

export type ErrorEventView = {
  id: string;
  fingerprint: string;
  level: "warning" | "error" | "fatal";
  source: string;
  message: string;
  stack: string | null;
  context: Record<string, unknown> | null;
  count: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
  resolvedAt: Date | null;
};

export type SystemStatus = {
  checkedAt: Date;
  database: { ok: boolean; driver: "pglite" | "pg" | null; latencyMs: number | null };
  jobs: { pending: number; dead: number; oldestDueAt: Date | null; missingHandlers: { type: string; module: string }[] };
  integrations: {
    stripe: "test" | "live" | "not_connected";
    smtp: ConnectionState;
    telegram: ConnectionState;
  };
  lastBackup: { status: "running" | "succeeded" | "failed"; finishedAt: Date | null; sizeBytes: number | null } | null;
  unresolvedErrors: number;
  /** Freier Speicher (Datenbank-/Projektordner und Sicherungsordner); null = nicht ermittelbar. */
  disk: { data: DiskUsage; backups: DiskUsage };
  /** Version aus package.json, Commit aus NEXORA_COMMIT (Build-Argument); null = unbekannt. */
  build: { version: string | null; commit: string | null; nodeVersion: string };
  /** Juengster Herzschlag von Worker oder Cron; fresh = innerhalb von 5 Minuten. */
  heartbeat: { lastBeatAt: Date | null; source: "worker" | "scheduler" | null; fresh: boolean };
};

export type DiskUsage = { path: string; freeBytes: number; totalBytes: number } | null;

export interface OpsModule {
  /** Fehler erfassen (gleicher Fingerprint = Zaehler +1). Entfernt Secrets aus Kontext/Stack. Wirft nie. */
  captureError(input: {
    level?: "warning" | "error" | "fatal";
    source: string;
    message: string;
    stack?: string | null;
    context?: Record<string, unknown>;
  }): Promise<void>;
  listErrors(query?: { resolved?: boolean; source?: string; page?: number; pageSize?: number }): Promise<Paginated<ErrorEventView>>;
  /** Job backup.run: Datensicherung lokal (keine kostenpflichtigen Dienste); schreibt backup_runs. */
  runBackup(kind: "database" | "files" | "full", actorId?: string | null): Promise<{ backupRunId: string; status: "succeeded" | "failed"; path: string | null; error: string | null }>;
  systemStatus(): Promise<SystemStatus>;
}
