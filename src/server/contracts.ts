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
import type { AddressSnapshot, TaxBreakdownLine } from "@/db/schema";
import type { Locale } from "@/lib/countries";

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
 * - domestic: italienische IVA (regime ordinario, Lieferung nach IT oder EU-B2C unter der 10.000-EUR-Schwelle ohne OSS).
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
  /** Summe der EU-B2C-Fernverkaeufe (netto) ausserhalb Italiens im Kalenderjahr - fuer die 10.000-EUR-Schwelle. */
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
   * Idempotent. Setzt paid, legt/aktualisiert den Zahlungsdatensatz an, leert den zugehoerigen Warenkorb,
   * erhoeht usedCount des Rabattcodes und reiht Folgejobs ein:
   * invoice.issue, supplier.create_purchase_orders, email.send(order_confirmation), ledger.record_payment.
   */
  markOrderPaid(input: {
    orderId: string;
    stripePaymentIntentId: string;
    stripeChargeId?: string | null;
    amountCents: number;
    method?: string | null;
    livemode: boolean;
  }): Promise<void>;
  /** Zahlung fehlgeschlagen/abgelaufen: Bestellung stornieren und Bestand freigeben. Idempotent. */
  cancelUnpaidOrder(orderId: string, reason: string): Promise<void>;
  /** Wird vom Lieferantenmodul aufgerufen, sobald eine Sendung erfasst ist. Setzt shipped, sobald alle POs versendet sind; reiht Versandmail ein. */
  onShipmentRecorded(orderId: string, shipmentId: string): Promise<void>;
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
  refundOrder(input: { orderId: string; amountCents: number; reason?: string; actorId?: string | null }): Promise<{ refundId: string }>;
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
  /** Uebermittelt die PO (E-Mail mit CSV-Anhang, API-Adapter oder manuell markiert). Idempotent bei Status sent. */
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
  "payments.sync_fee": { paymentId: string };
  "orders.cancel_unpaid": { orderId: string };
  "email.send": EmailMessage;
  "maintenance.cleanup": Record<string, never>;
};
export type JobType = keyof JobPayloads;

export interface JobsModule {
  /** Reiht einen Job ein. Mit `tx` nimmt der Job an der Transaktion teil (Outbox-Muster). Gleiches dedupeKey = kein Duplikat. */
  enqueueJob<T extends JobType>(
    type: T,
    payload: JobPayloads[T],
    opts?: { runAt?: Date; dedupeKey?: string; maxAttempts?: number; tx?: DbOrTx },
  ): Promise<void>;
  /** Faellige Jobs verarbeiten (mit Sperre, Retry mit exponentiellem Backoff). Gibt die Anzahl verarbeiteter Jobs zurueck. */
  runDueJobs(opts?: { limit?: number; workerId?: string }): Promise<number>;
  /** Wiederkehrende Aufgaben einplanen (Feed-Sync, unbezahlte Bestellungen stornieren, Aufraeumen). Vom Cron/Worker je Minute aufgerufen. */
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
  | "admin_alert";

export type EmailMessage = {
  to: string;
  template: EmailTemplate;
  locale: Locale;
  /** Template-Daten; z. B. { orderId } - das Template laedt die Bestellung selbst. */
  data: Record<string, unknown>;
  entity?: string;
  entityId?: string;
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
  role: "customer" | "staff" | "admin";
  locale: string;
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
