# Modul-API (Stand nach Welle 1)

Zusaetzlich zu src/server/contracts.ts exportierte Funktionen je Modul, laut Bericht der jeweiligen Umsetzung. Massgeblich ist immer der Code.

## tax

TaxModule vollstaendig in TypeScript implementiert (src/server/tax). 44 Tests gruen, tsc ohne Fehler in src/server/tax.

Umfang: calculateTax (alle fuenf Behandlungsarten, Brutto-/Netto-Modus, Rundung je Position mit Abgleich der Steuer je Satz auf die Gruppensumme (|Steuer - vatOnNet(Netto)| <= 1 Cent, SdI-Pruefung 00421), breakdown nach Satz, Summen = Summe der Positionen; Bestimmungslandprinzip fuer EU-B2C-Fernverkaeufe, wenn OSS registriert ist oder die Schwelle (ossThresholdCents, netto) im Vorjahr ueberschritten wurde bzw. im laufenden Jahr einschliesslich der aktuell berechneten Bestellung ueberschritten wird - "ueberschritten" heisst > Schwelle, Art. 59c MwStSystRL), getVatRate (juengster Satz <= Stichtag, Klassen-Rueckfall, eingebaute Tabelle bei leerer vat_rates), seedVatRates (idempotent, ueberschreibt gepflegte Zeilen nicht), getCrossBorderB2cTurnoverCents, validateVatNumber (Formatpruefung je Land, VIES-POST, Timeout 8 s, valid:null bei Stoerung), listVatRates, upsertVatRate, isValidPartitaIva, isValidCodiceFiscale.

Entscheidungen, die die Koordination kennen sollte:
- Die Satztabelle stammt aus meinem Wissensstand (06/2026), nicht aus einem Live-Abgleich mit der Kommissionsdatenbank. Vor Produktivbetrieb pruefen lassen.
- Bei Laendern mit zwei ermaessigten Saetzen steht in "reduced" der hoehere (z. B. AT 13, BE 12, FR 10, SE 12). Fuer Buecher/Lebensmittel ist das in vielen Laendern zu hoch; korrigierbar ueber upsertVatRate.
- Stichtag und Jahresgrenzen laufen in italienischer Ortszeit (Europe/Rome).
- taxCountry bei reverse_charge ist das Bestimmungsland, bei domestic/forfettario_no_vat "IT".
- "EL" wird ueberall als "GR" akzeptiert.
- ENTWICKLUNGSBERICHT: Sprache TypeScript, Rust eingesetzt: NEIN (laut Projektvorgabe geprueft und nicht vorgesehen).

### Exporte

Aus "@/server/tax" (zusaetzlich zu den fuenf Vertragsfunktionen):

- listVatRates(filter?: { country?: string }): Promise<VatRateRow[]>
  Sortiert nach Land, Klasse, validFrom absteigend.
- upsertVatRate(input: { country: string; vatClass: VatClass; rateBp: number; validFrom: string /* YYYY-MM-DD */ }): Promise<VatRateRow>
  Schluessel (country, vatClass, validFrom). Wirft DomainError "invalid_input" (u. a. zero mit Satz != 0, ungueltiges Datum) bzw. "country_not_supported" (kein EU-Land).
- isValidPartitaIva(value: string): boolean  (11 Ziffern, optionales Praefix "IT", Trennzeichen erlaubt)
- isValidCodiceFiscale(value: string): boolean  (16-stellig mit Kontrollzeichen inkl. Omocodia, oder 11-stellig numerisch)
- type VatRateRow = { country: string; vatClass: VatClass; rateBp: number; validFrom: string }

Fehlercodes des Moduls: "country_not_supported", "vat_rate_missing", "invalid_input" (details.issues enthaelt die zod-Meldungen).

Nicht ueber index exportiert, aber modulintern vorhanden: parseVatNumber() in identifiers.ts (reine Funktion ohne server-only; liefert country, viesCountryCode, number, formatValid). Falls die UI eine Formatpruefung ohne Netzaufruf braucht, bitte Bescheid geben, dann wird sie exportiert.

## catalog

Das Katalogmodul ist vollstaendig umgesetzt: CatalogModule laut Vertrag plus alle geforderten Verwaltungsfunktionen. 30 Vitest-Tests gegen echte PGlite-Datenbank sind gruen, `npx tsc --noEmit` meldet projektweit 0 Fehler.

Fachliche Entscheidungen, die die Aufgabe offen liess:
- **Storefront:** Produkte ohne aktive Variante oder ohne jede Uebersetzung erscheinen nicht. Eine inaktive Kategorie blendet ihren ganzen Teilbaum aus; Produkte darin bleiben in der allgemeinen Liste, aber mit `categorySlug = null`.
- **Suche:** durchsucht wird die angezeigte Uebersetzung (gewuenschte Sprache inkl. Fallback), dazu Marke und SKU aktiver Varianten. Mehrere Begriffe sind UND-verknuepft, `%`, `_` und `\` werden woertlich gesucht.
- **Paginierung:** `page`/`pageSize` werden im Storefront begrenzt statt abgelehnt (Standard 24, max 60). `adminListProducts` lehnt `pageSize` ueber 100 mit `invalid_input` ab.
- **reserveStock/releaseStock:** ein bedingtes UPDATE je Variante, alle Positionen in einem Savepoint, sodass auch ohne umgebende Transaktion keine Teilreservierung bleibt. Bei `allowBackorder` wird der Bestand negativ (damit `releaseStock` exakt zurueckbucht); im Storefront wird er als 0 gezeigt. `releaseStock` ueberspringt geloeschte Varianten.
- **Aktive Produkte bleiben verkaeuflich:** `updateVariant`/`deleteVariant` werfen `product_requires_sellable_variant`, wenn ein aktives Produkt danach keine aktive Variante mit Preis > 0 mehr haette. Das Produkt muss vorher auf `draft` gesetzt werden.
- **Loeschen:** `deleteProduct` archiviert bestellte Produkte, `deleteVariant` deaktiviert bestellte Varianten. `deleteCategory` verweigert bei Unterkategorien; zugeordnete Produkte verlieren nur die Zuordnung.
- **Slugs:** automatisch aus dem Namen der Standardsprache mit Suffix `-2`, `-3`; ein ausdruecklich angegebener, belegter Slug ergibt `slug_taken`.
- **Marge in `adminGetProduct`:** bezogen auf den Inlandsverkauf. Bei forfettario oder Nettopreisen gilt Preis = Erloes; bei ordinario mit Bruttopreisen wird die IVA ueber `tax.getVatRate` herausgerechnet. Fehlt der Steuersatz, sind die Margenfelder `null`.

Eine Falle fuer andere Module: `getSettings()` darf nicht innerhalb einer offenen Transaktion aufgerufen werden. Mit PGlite (eine Verbindung) blockiert das dauerhaft; im Katalog wird die Standardsprache deshalb immer vor der Transaktion gelesen.

### Exporte

Alles aus "@/server/catalog". Alle IDs sind UUIDs; ungueltige Eingaben werfen DomainError("invalid_input", …, { issues }).

Konstanten und Helfer:
- DEFAULT_PAGE_SIZE = 24, MAX_PAGE_SIZE = 60
- slugify(input: string, maxLength?: number): string  ("" wenn kein verwertbares Zeichen)
- isHttpsUrl(value: string): boolean

Produkte:
- createProduct(input: CreateProductInput): Promise<AdminProduct>  — legt immer als draft an. Input: { slug?, categoryId?, supplierId?, brand?, vatClass? (Standard "standard"), hsCode?, originCountry?, featured?, translations: [{ locale, name, description?, seoTitle?, seoDescription? }] (mind. 1), variants?: CreateVariantInput[], images?: [{ url (https), alt? }] }
- updateProduct(productId: string, patch: UpdateProductInput): Promise<AdminProduct>  — Patch: { slug?, categoryId?, supplierId?, brand?, vatClass?, hsCode?, originCountry?, featured? }; null leert ein Feld, undefined laesst es unveraendert
- setProductStatus(productId: string, status: "draft" | "active" | "archived"): Promise<AdminProduct>
- deleteProduct(productId: string): Promise<{ outcome: "deleted" | "archived" }>
- upsertProductTranslation(productId: string, translation: ProductTranslationInput): Promise<void>  — ersetzt die Sprache vollstaendig
- adminListProducts(query?: { status?, supplierId?, categoryId?, search?, page? (Standard 1), pageSize? (Standard 25, max 100) }): Promise<{ items: AdminProductListItem[]; total: number; page: number; pageSize: number }>
- adminGetProduct(productId: string): Promise<AdminProduct | null>

Bilder:
- addProductImage(productId: string, image: { url: string; alt?: string | null }): Promise<AdminProductImage>  — haengt hinten an
- removeProductImage(imageId: string): Promise<void>
- reorderProductImages(productId: string, imageIds: string[]): Promise<void>  — muss genau alle Bilder des Produkts enthalten

Varianten und Bestand:
- createVariant(productId: string, input: CreateVariantInput): Promise<{ id: string }>  — Input: { sku, priceCents, title?, options?, compareAtCents?, costCents?, stock?, allowBackorder?, supplierSku?, ean?, weightGrams?, active?, position? }
- updateVariant(variantId: string, patch: UpdateVariantInput): Promise<void>  — alle Felder ausser stock
- deleteVariant(variantId: string): Promise<{ outcome: "deleted" | "deactivated" }>
- adjustStock(variantId: string, delta: number): Promise<{ stock: number }>  — atomar, delta != 0
- setStock(variantId: string, stock: number): Promise<{ stock: number }>  — absoluter Wert (Inventur)
- getLowStockVariants(threshold?: number (Standard 5)): Promise<LowStockVariant[]>  — aktive Varianten nicht archivierter Produkte, knappste zuerst, max. 1000

Kategorien:
- adminListCategories(): Promise<AdminCategory[]>  — auch inaktive, alle Sprachen, mit productCount
- createCategory(input: { slug?, parentId?, position?, imageUrl? (https), active?, translations: [{ locale, name, description? }] (mind. 1) }): Promise<AdminCategory>
- updateCategory(categoryId: string, patch: { slug?, parentId?, position?, imageUrl?, active? }): Promise<AdminCategory>
- deleteCategory(categoryId: string): Promise<void>
- upsertCategoryTranslation(categoryId: string, translation: { locale, name, description? }): Promise<void>

Exportierte Typen: ProductStatus, AdminProduct (inkl. hasOrders, supplierName, translations, images, variants), AdminProductTranslation, AdminProductImage, AdminVariant (inkl. costCents, netPriceCents, marginCents, marginBp — die drei letzten koennen null sein), AdminProductListItem (name, imageUrl, variantCount, activeVariantCount, totalStock, minPriceCents), AdminProductListQuery, AdminCategory, LowStockVariant, CreateProductInput, UpdateProductInput, ProductTranslationInput, ProductImageInput, CreateVariantInput, UpdateVariantInput, CreateCategoryInput, UpdateCategoryInput, CategoryTranslationInput.

DomainError-Codes: invalid_input, out_of_stock ({ variantId, requested, available }), variant_unavailable ({ variantId }), product_not_found, variant_not_found, category_not_found, supplier_not_found, image_not_found, slug_taken, sku_taken, product_not_activatable ({ problems: ("no_active_variant_with_price" | "missing_default_locale_name")[], defaultLocale }), product_requires_sellable_variant, invalid_image_order, too_many_images (max 50), stock_out_of_range, category_cycle, category_has_children, category_in_use.

## checkout-orders

CheckoutModule und OrdersModule sind vollstaendig implementiert; 36 Tests gegen echte PGlite-DB laufen gruen, `npx tsc --noEmit` meldet 0 Fehler in src/server/checkout und src/server/orders.

Checkout:
- Warenkorb per Zufallstoken, nur der Hash steht in carts.tokenHash. Mengen 1..99, durch Bestand begrenzt (ausser allowBackorder). Nicht mehr verfuegbare Positionen bleiben sichtbar (available=false) und zaehlen nicht in Zwischensumme, Gewicht und Rabatt.
- Rabattcodes mit Pruefung von active, Zeitraum, maxUses und minOrderCents; percent/fixed; Verteilung proportional mit Restcent auf die groesste Position.
- Versandarten nach Land und Gewicht, freeAboveCents gegen Zwischensumme nach Rabatt.
- quoteCheckout: Positionen nach Rabatt plus Versandzeile ref "shipping" mit der Steuerklasse der groessten Position. Optionales billingCountry: Rechnungsland fuer das Laenderpraefix einer USt-IdNr. ohne Praefix (Vorschau und placeOrder nutzen dieselbe Quelle, resolveVatNumber).
- Die OSS-Schwelle zaehlt nach gespeicherter Steuerbehandlung (domestic, oss, forfettario_no_vat, forfettario_oss bei Lieferland != IT), nicht nach customerType; reverse_charge ist ausgenommen.
- onRefundSucceeded erzeugt bei paidAt === null (spaete Zahlung auf stornierte Bestellung) keine Gutschrift, sondern einen Journal-Eintrag refund mit dedupeKey "refund:<refundId>:no_document".
- placeOrder laeuft in zwei Phasen, weil PGlite bei Abfragen ueber getDb() innerhalb einer offenen Transaktion blockiert. Phase 1 liest Preise aus der DB und ruft tax.calculateTax auf; Phase 2 ist eine Transaktion (Warenkorb sperren, Preisstand per Fingerprint gegenpruefen, reserveStock, nextNumber, orders + order_items, Zugriffstoken-Hash, Job orders.cancel_unpaid). Weicht der Stand ab, wird bis zu dreimal neu gerechnet.

Orders:
- nextNumber als atomares Upsert auf order_counters, Jahr nach Europe/Rome.
- Statusmaschine als Tabelle (ORDER_TRANSITIONS).
- markOrderPaid idempotent; Betragsabweichung fuehrt zu amount_mismatch plus admin_alert; spaete Zahlung auf stornierte Bestellung wird reaktiviert, wenn der Bestand reicht, sonst admin_alert.
- cancelUnpaidOrder, onShipmentRecorded, markDelivered, onRefundSucceeded und Token-Zugriff mit timingSafeEqual wie beauftragt.
- reevaluateShipmentState(orderId): Versandstand ohne neue Sendung neu bewerten (nach Stornierung einer von mehreren Lieferantenbestellungen); keine Mail, idempotent. Wird von suppliers.cancelPurchaseOrder aufgerufen.
- onRefundSucceeded erkennt die Erstattung einer Doppelzahlung (PaymentIntent der Zahlung != PaymentIntent der Bestellung): nur Zahlungsstatus fortschreiben plus admin_alert `duplicate_payment_refunded`; kein Statuswechsel, keine Bestandsfreigabe, keine Gutschrift.
- Verwaltung: adminListOrders, adminGetOrder (inkl. Marge), setInternalNote, adminCancelOrder, getDashboardStats.
- CRUD fuer shipping_rates und discount_codes liegt in @/server/checkout, nicht in orders, um einen Importzyklus zu vermeiden.

ENTWICKLUNGSBERICHT
- Projekt: EU-Dropshipping-Shop
- Verwendete Programmiersprachen: TypeScript
- Rust eingesetzt: NEIN
- Rust-Komponenten: keine
- Grund der Sprachwahl: Last liegt in Datenbank und Netzwerk; Projektvorgabe TypeScript
- Durchgefuehrte Tests: Vitest, 36 Tests in 2 Dateien, gruen; tsc ohne Fehler in den eigenen Pfaden
- Gemessene Verbesserungen: keine
- Offene Probleme: siehe openIssues

### Exporte

@/server/checkout (zusaetzlich zum Vertrag):
- clearCart(cartToken: string): Promise<void> — leert Positionen und Rabattcode; fuer die Bestellbestaetigungsseite bei Gaesten.
- Konstanten: MAX_CART_QUANTITY = 99, MIN_ORDER_TOTAL_CENTS = 50, SHIPPING_TAX_REF = "shipping".
- allocateDiscount(lines: {key: string; amountCents: number}[], discountCents: number): Map<string, number>
- computeDiscountCents(type: "percent" | "fixed", value: number, subtotalCents: number): number
- Versandtarife:
  - listShippingRates(): Promise<ShippingRateRow[]>
  - createShippingRate(input: ShippingRateInput): Promise<ShippingRateRow>
  - updateShippingRate(id: string, patch: ShippingRatePatch): Promise<ShippingRateRow>
  - deleteShippingRate(id: string): Promise<void>
  - ShippingRateInput = { name; countries: string[]; priceCents; minWeightGrams?; maxWeightGrams?: number | null; freeAboveCents?: number | null; deliveryDaysMin?; deliveryDaysMax?; active? }
- Rabattcodes:
  - listDiscountCodes(): Promise<DiscountCodeAdminRow[]>
  - createDiscountCode(input: DiscountCodeInput): Promise<DiscountCodeAdminRow>
  - updateDiscountCode(id: string, patch: DiscountCodePatch): Promise<DiscountCodeAdminRow>
  - deleteDiscountCode(id: string): Promise<void>
  - DiscountCodeInput = { code; type: "percent" | "fixed"; value (percent: Basispunkte 1..10000, fixed: Cent); minOrderCents?; startsAt?: Date | null; endsAt?: Date | null; maxUses?: number | null; active? }
- Typen: ShippingRateRow, ShippingRateInput, ShippingRatePatch, DiscountCodeAdminRow, DiscountCodeInput, DiscountCodePatch.
- CartLine.maxQuantity: null = Backorder (nur die Obergrenze 99 gilt), 0 = nicht mehr verkaeuflich, sonst min(99, Bestand).
- updateCartItem mit quantity 0 entfernt die Position.

DomainError-Codes Checkout:
- Allgemein: validation_failed (details.issues oder details.field), cart_not_found, cart_empty, cart_item_not_found, cart_item_unavailable (details.variantIds), cart_changed.
- Mengen: variant_unavailable, out_of_stock, quantity_exceeds_stock (details.maxQuantity), quantity_limit.
- Rabatt: discount_not_found, discount_inactive, discount_not_started, discount_expired, discount_exhausted, discount_min_order, discount_code_exists, discount_code_not_found.
- Versand: shipping_rate_invalid, shipping_rate_not_found, country_not_supported.
- Bestellung: terms_required, vat_number_required, vat_number_invalid, sdi_or_pec_required, codice_fiscale_required, order_total_too_low.

@/server/orders (zusaetzlich zum Vertrag):
- adminListOrders(query?: { status?: OrderStatus; from?: Date; to?: Date; search?: string; page?: number; pageSize?: number }): Promise<{ items: AdminOrderListItem[]; total; page; pageSize }> — from inklusiv, to exklusiv auf createdAt; Suche in Nummer und E-Mail; pageSize hoechstens 200.
- adminGetOrder(orderId: string): Promise<AdminOrderDetail | null> — { order (ohne accessTokenHash), items, payments, refunds, purchaseOrders (+ supplierName), shipments, invoices, margin: OrderMargin, allowedTransitions }.
- setInternalNote(orderId: string, note: string | null): Promise<void>
- adminCancelOrder(orderId: string, reason?: string): Promise<void> — unbezahlt: sofort mit Stornomail; bezahlt: nur aus Status refunded und vor Versand.
- getDashboardStats(range: { from: Date; to: Date }): Promise<DashboardStats> — { revenueGrossCents, revenueNetCents, orderCount, averageOrderCents, refundedCents, refundRateBp, costOfGoodsCents, paymentFeeCents, marginCents, marginBp, openPurchaseOrders, series: { date: "YYYY-MM-DD"; orders; revenueGrossCents }[] }; Basis ist paidAt in [from, to), Tage nach Europe/Rome, hoechstens 1100 Tage.
- ORDER_STATUSES, ORDER_TRANSITIONS, canTransition(from, to), assertTransition(from, to), Typ OrderStatus, CANCEL_REASON_TIMEOUT = "timeout".
- Typen: AdminOrderListItem, AdminOrderListQuery, AdminOrderDetail, OrderMargin, DashboardStats.

DomainError-Codes Orders: order_not_found, invalid_transition (details from/to), amount_mismatch, payment_intent_conflict, refund_required (details.openCents), refund_not_found, refund_not_succeeded, shipment_not_found, validation_failed.

admin_alert-Mails tragen data.kind: amount_mismatch, duplicate_payment, duplicate_payment_refunded, paid_after_cancellation_no_stock, refunded_with_open_purchase_orders; dazu orderId und orderNumber.

Kundenmails tragen data.orderId, zusaetzlich shipmentId (order_shipped), refundId und amountCents (order_refunded), reason (order_cancelled).

## payments

PaymentsModule vollstaendig mit dem offiziellen stripe SDK 23.2.0 (gepinnte API-Version 2026-11-18.endive, Typen direkt aus dem SDK) umgesetzt, dazu die Webhook-Route.

Kernpunkte:
- client.ts: Lazy-Client aus env().STRIPE_SECRET_KEY. Live-Riegel wird bei JEDEM getStripe()-Aufruf geprueft (auch bei injiziertem Test-Client): sk_live_/rk_live_ nur mit STRIPE_LIVE_MODE_CONFIRMED === "true", sonst DomainError("stripe_live_not_confirmed"); ohne Schluessel oder mit unbekanntem Praefix DomainError("stripe_not_configured"). stripeMode() liefert fuer einen nicht freigegebenen Live-Schluessel "unconfigured".
- line-items.ts (rein, ohne DB): Artikelpositionen aus den rabattierten order_items.grossCents; bei glatt teilbarem Betrag Stueckpreis x Menge, sonst Menge 1 mit Gesamtbetrag und Namenszusatz "N x". Versand = totalCents minus Artikelsumme als eigene Position, mit Plausibilitaetsgrenzen (shippingNet <= Versand <= shippingNet + taxCents; ohne Versand muss der Rest 0 sein). Keine Ausgleichsposition; sonst DomainError("total_mismatch"). Zusaetzlich amount_too_small (< 0,50 EUR) und too_many_line_items (> 100).
- createCheckoutSession: nur pending_payment, Zugriffstoken wird gegen orders.accessTokenHash geprueft, offene Session wird wiederverwendet, abgeschlossene Session => checkout_already_completed. mode payment, automatic_tax aus, customer_email, locale, client_reference_id, metadata + payment_intent_data.metadata, success/cancel-URL wie vorgegeben, expires_at = Bestellzeit + Timeout, begrenzt auf 31 min bis 24 h minus 1 min ab jetzt. Idempotency-Key "checkout:<orderId>:<Vorgaenger-Session|first>:<expiresAt>" (gleicher Key = gleiche Parameter). Session-ID wird an der Bestellung gespeichert.
- handleWebhook: echte Signaturpruefung auf dem Rohtext, Idempotenz ueber stripe_events (INSERT ON CONFLICT DO NOTHING; verarbeitet => handled:false; Fehler wird gespeichert und geworfen, naechste Zustellung verarbeitet erneut). Alle geforderten Eventtypen; zusaetzlich refund.failed und charge.refund.updated. Abgelaufene/fehlgeschlagene Sessions stornieren nur, wenn die Bestellung noch pending_payment ist und die Session die aktuelle ist. Dashboard-Erstattungen werden angelegt; charge.refunded ruft die Erstattungen per stripe.refunds.list ab, weil sie im Event nicht zuverlaessig enthalten sind.
- refundOrder: Pruefung und Reservierung in einer Transaktion mit Zeilensperre auf der Bestellung (offene + erfolgreiche Erstattungen und orders.refundedCents zaehlen), Stripe-Aufruf mit Idempotency-Key "refund:<refundId>", Audit-Eintrag. Abschluss ausschliesslich ueber den Webhook. Erstattet die Hauptzahlung (PaymentIntent der Bestellung, ersatzweise aelteste erfolgreiche Zahlung); optional `paymentId` erstattet gezielt eine (Doppel-)Zahlung, deren Grenze nur aus ihren eigenen Erstattungen besteht; unbekannte paymentId -> payment_not_found.
- syncPaymentFee: Charge mit expand balance_transaction (ersatzweise ueber den PaymentIntent), feeCents + balanceTransactionId speichern, Journalbuchung stripe_fee negativ mit dedupeKey "stripe_fee:<paymentId>"; fehlende Balance-Transaktion => DomainError("balance_transaction_pending").
- Route: POST, runtime nodejs, dynamic force-dynamic, req.text(), 400 nur bei invalid_signature, 500 bei jedem anderen Fehler (Details nur per console.error), sonst 200.

ENTWICKLUNGSBERICHT
- Projekt: EU-Dropshipping-Shop, Bereich Stripe
- Verwendete Programmiersprachen: TypeScript
- Rust eingesetzt: NEIN
- Rust-Komponenten: keine
- Grund der Sprachwahl: Vorgabe des Projekts; die Last liegt in Netzwerk und Datenbank
- Durchgefuehrte Tests: 56 Vitest-Tests gruen (siehe testsRun)
- Gemessene Verbesserungen: keine
- Offene Probleme: siehe openIssues

### Exporte

Aus "@/server/payments" (zusaetzlich zum Vertrag):

- getStripeStatus(): Promise<StripeStatus>
  type StripeStatus = { mode: "test" | "live" | "unconfigured"; configured: boolean; keyKind: "none" | "test" | "live" | "invalid"; liveKeyBlocked: boolean; liveModeConfirmed: boolean; webhookSecretSet: boolean; account: { id: string; country: string | null; defaultCurrency: string | null; chargesEnabled: boolean; payoutsEnabled: boolean; detailsSubmitted: boolean } | null; accountError: string | null }
  Wirft nicht; ruft Stripe nur auf, wenn mode !== "unconfigured" (stripe.accounts.retrieveCurrent). liveKeyBlocked = Live-Schluessel hinterlegt, aber nicht freigegeben.

- expireCheckoutSession(orderId: string): Promise<boolean>
  Schliesst die offene Stripe-Session einer Bestellung (true, wenn eine geschlossen wurde). Gedacht fuer das Stornieren unbezahlter Bestellungen.

- setStripeClientForTesting(client: Stripe | null): void  (nur Tests)

DomainError-Codes fuer die UI:
- createCheckoutSession schliesst eine offene, in < 60 s ablaufende Session per stripe.checkout.sessions.expire, bevor eine neue entsteht; status complete oder payment_status paid ergibt checkout_already_completed.
- createCheckoutSession: invalid_input, stripe_not_configured, stripe_live_not_confirmed, order_not_found, invalid_access_token, order_not_payable, unsupported_currency, checkout_already_completed, checkout_in_progress, total_mismatch, amount_too_small, too_many_line_items, stripe_session_without_url, stripe_error
- refundOrder: invalid_input, order_not_found, order_not_paid, refund_exceeds_paid (details.refundableCents), stripe_refund_failed, refund_create_failed
- syncPaymentFee: payment_not_found, payment_without_stripe_reference, charge_not_available, balance_transaction_pending, fee_currency_unsupported
- handleWebhook: invalid_signature, stripe_webhook_not_configured, payment_intent_missing, refund_sync_failed

Audit-Aktionen: refund.requested, refund.request_failed, refund.failed, payment.dispute_created, payment.amount_mismatch (jeweils entity "order").
admin_alert-Jobs (email.send, an shop.supportEmail, ersatzweise company.email): data.kind = "refund_failed" | "dispute_created" | "payment_amount_mismatch"; dedupeKeys "alert:refund_failed:<refundId>", "alert:dispute_created:<disputeId>", "alert:payment_amount_mismatch:<sessionId>".

## accounting

AccountingModule ist vollstaendig umgesetzt (TypeScript, kein Rust). 22 Vitest-Tests gegen echte PGlite-DB sind gruen, `npx tsc --noEmit` meldet projektweit 0 Fehler. Nicht geprueft: XSD-Validierung des FatturaPA-XML und Parallelitaet gegen echtes PostgreSQL.

Umgesetzt unter src/server/accounting:
- **Dokumente**: `issueDocumentForOrder` und `issueCreditNoteForRefund` sind idempotent (Zeilensperre auf der Bestellung). Nummern entstehen luecklos ueber `invoice_counters` in derselben Transaktion, Format "<Serie> <Jahr>/<6-stellig>", Jahr und Buchungstag in Europe/Rome.
- **Steuerbehandlungen**: forfettario_no_vat (N2.2, Bollo 200 Cent ab 77,48 EUR nur auf Rechnungen, Summe unveraendert), reverse_charge (N3.2), oss / forfettario_oss (N7), domestic. Rechtshinweise stehen immer im italienischen Pflichtwortlaut, bei anderer Dokumentsprache folgt direkt die Uebersetzung.
- **FatturaPA FPR12 (v1.2.2)**: TD01/TD04 mit xmlbuilder2, Dateiname `IT<PIVA>_<5-stellig Base36>.xml`, Progressivo fortlaufend aus `settings.tax.fatturapaProgressive`. Fehlen Stammdaten, entsteht das Dokument ohne XML mit sdiStatus pending.
- **OSS-Abbildung im XML** (im Dateikopf von fatturapa.ts dokumentiert): alle Zeilen Aliquota 0.00 / N7, auslaendische IVA je Zeile in AltriDatiGestionali und zusaetzlich als eigene Zeile je Satz; Riepilogo N7 mit Imponibile = Brutto, Imposta 0.00.
- **Gutschrift**: proportional je Steuersatz des Ursprungsdokuments, Summe centgenau gleich Erstattungsbetrag; die Erstattung des Restbetrags gleicht Netto und IVA exakt aus. Bei Ursprung "receipt" ohne XML, sdiStatus not_required.
- **PDF**: pdf-lib/Helvetica, A4, Seitenumbruch mit wiederholtem Tabellenkopf, Beschriftungen in it/de/en/fr/es; an zwei Beispielen visuell geprueft.
- **Journal, Ausgaben, Auswertungen, CSV**: wie beauftragt, alle Auswertungen lesen aus dem Journal.

ENTWICKLUNGSBERICHT
- Projekt: EU-Dropshipping-Shop, Modul accounting
- Verwendete Programmiersprachen: TypeScript
- Rust eingesetzt: NEIN
- Rust-Komponenten: keine
- Grund der Sprachwahl: Projektvorgabe; die Last liegt in Datenbank und Dokumenterzeugung
- Durchgefuehrte Tests: 22 Vitest-Tests (echte PGlite-DB), tsc --noEmit mit 0 Fehlern
- Gemessene Verbesserungen: keine Messung
- Offene Probleme: siehe openIssues

### Exporte

Alle aus "@/server/accounting". Vertragsfunktionen: issueDocumentForOrder, issueCreditNoteForRefund, renderInvoicePdf, recordLedgerEntry.

SdI / XML
- markInvoiceExported(invoiceId: string): Promise<void> — pending -> exported, idempotent. DomainError: invoice_not_found, fatturapa_missing, fatturapa_not_applicable.
- setSdiResult(invoiceId: string, status: "sent" | "delivered" | "rejected", identifier?: string | null): Promise<void>
- regenerateFatturapaXml(invoiceId: string): Promise<{ filename: string }> — nach ergaenzten Stammdaten oder SdI-Ablehnung. DomainError: company_profile_incomplete, customer_fiscal_data_incomplete, fatturapa_already_transmitted, fatturapa_not_applicable.
- Konstanten: BOLLO_CENTS (200), BOLLO_THRESHOLD_CENTS (7747), LEDGER_TYPES, FORFETTARIO_IMMEDIATE_EXIT_CENTS (10_000_000).

Dokumente
- listInvoices(filter?: { type?: "invoice" | "credit_note" | "receipt"; sdiStatus?; orderId?; from?: Date; to?: Date; search? }, pagination?: { page?: number; pageSize?: number }): Promise<{ items: InvoiceListItem[]; total; page; pageSize }> — InvoiceListItem = Zeile ohne fatturapaXml plus hasFatturapaXml: boolean.
- getInvoice(invoiceId: string): Promise<Invoice | null> — inkl. XML.
- exportInvoicesCsv(filter?): Promise<string>
- exportFatturapaZipEntries(from: Date, to: Date): Promise<{ invoiceId: string; filename: string; xml: string }[]> — aendert den Status nicht; nach dem Download markInvoiceExported je invoiceId aufrufen.

Ausgaben (Datum als "YYYY-MM-DD")
- createExpense(input: { date; vendor; description; category; documentNumber?; netCents; vatCents?; totalCents?; vendorCountry?; createdBy? }): Promise<Expense>
- updateExpense(expenseId: string, patch): Promise<Expense>
- deleteExpense(expenseId: string): Promise<void>
- listExpenses(query?: { from?; to?; category?; search?; page?; pageSize? }): Promise<{ items: Expense[]; total; totalCents; page; pageSize }>
- DomainError: expense_not_found, expense_total_mismatch, invalid_input.

Auswertungen (Zeitraeume einschliesslich beider Grenzen, Geschaeftstag Europe/Rome)
- getOssReport(year: number, quarter: number): Promise<OssReport> — { year, quarter, from, to, rows: { country, ossCountryCode ("EL" fuer GR), rateBp, netCents, vatCents, grossCents }[], totalNetCents, totalVatCents }
- getCorrispettiviRegister(from: Date, to: Date): Promise<CorrispettiviRegister> — rows: { date, taxTreatment, country, rateBp, salesGrossCents, refundsGrossCents, netCents, vatCents, grossCents }[] plus Summen
- getVatSummary(from: Date, to: Date): Promise<VatSummary> — { regime, applicable, debitByRate, debitCents, creditCents, balanceCents, months, quarters, reverseChargeNetCents, ossNetCents }
- getForfettarioOverview(year: number): Promise<ForfettarioOverview> — { estimate: true, collectedCents, refundedCents, revenueCents, limitCents, utilizationBp, remainingCents, warningLevel: "ok" | "warning" | "limit_exceeded" | "immediate_exit", taxableIncomeCents, estimatedInpsCents, estimatedSubstituteTaxCents, bolloCents, bolloDocuments, months, ... }
- getProfitAndLoss(from: Date, to: Date): Promise<ProfitAndLoss> — { revenueNetCents, costOfGoodsCents, shippingCostCents, stripeFeeCents, otherExpenseCents, grossProfitCents, resultCents, costsNetOfVat, months }

CSV (Semikolon, Dezimalkomma, UTF-8 mit BOM, CRLF; Rueckgabe string)
- exportLedgerCsv(from: Date, to: Date, types?: LedgerType[])
- exportOssReportCsv(year, quarter)
- exportCorrispettiviCsv(from, to)
- exportVatSummaryCsv(from, to)
- exportForfettarioOverviewCsv(year)
- exportProfitAndLossCsv(from, to)

Typen: Invoice, InvoiceListItem, InvoiceFilter, Pagination, Expense, CreateExpenseInput, UpdateExpenseInput, ListExpensesQuery, SellerSnapshot, LedgerType, OssReport, OssReportRow, CorrispettiviRegister, CorrispettiviRow, VatSummary, VatPeriod, ForfettarioOverview, ForfettarioWarningLevel, ProfitAndLoss, ProfitAndLossFigures.

Weitere DomainError-Codes der Vertragsfunktionen: order_not_found, order_not_paid, order_has_no_items, order_totals_inconsistent, refund_not_found, refund_not_succeeded, refund_amount_invalid, invoice_not_found, invalid_input, invalid_period.

## suppliers

Lieferantenmodul (src/server/suppliers) vollstaendig umgesetzt; tsc ohne Fehler im eigenen Verzeichnis, 43 Tests gruen.

Umfang:
- Adapter-Schnittstelle + Registry (adapters/types.ts): fetchCatalog / submitOrder(po) / fetchTracking(po), registerAdapter/getAdapter/hasAdapter/listAdapters. Mitgeliefert: csv_feed, xml_feed (Katalog per URL), email (Job email.send, Template supplier_purchase_order, data { purchaseOrderId }), manual (PO bleibt pending). Kein erfundener Anbieter-Adapter.
- Uebermittlungsweg: Typ api mit bestellfaehigem Adapter -> api; sonst orderEmail gesetzt -> email; sonst manual.
- Feed-Abruf (net/safe-fetch.ts): nur http/https, keine Zugangsdaten in der URL, dns.lookup aller Adressen mit Ablehnung privater/Loopback/Link-Local/Metadaten/CGNAT/NAT64/6to4/IPv4-gemappter Adressen; Adresspruefung im Verbindungsaufbau (node:http/https mit gebundener lookup-Funktion, kein DNS-Rebinding: assertPublicUrl liefert die geprueften Adressen, feedTransport.request ist der austauschbare Transport, Tests ersetzen ihn per vi.spyOn), Redirects manuell (max 3) mit erneuter Pruefung, Timeout 60 s, Limit 50 MB (Header und Stream), Auth-Header nur an den Ursprungs-Host, Charset-Erkennung.
- Parser: CSV (csv-parse, Trennzeichen aus Mapping oder automatisch ; , Tab, BOM), XML (fast-xml-parser, itemPath oder automatische Erkennung, Attribute als "@name", verschachtelt als "a.b").
- Abgleich: Bestand/Einkaufspreis ueber variants.supplierSku + products.supplierId; optional Verkaufspreis (markupBp, bei pricesIncludeVat + IT-Standardsatz ueber tax.getVatRate, Rundung auf ,90/,99); createMissing legt Entwurf mit Uebersetzung, Bild, Variante an (Savepoint je Artikel); fehlende Varianten Bestand 0; Batches a 200 in Transaktionen; Lauf in supplier_sync_runs, Fehler max 50, lastSyncAt.
- testFeed, importFeedFromText, createPurchaseOrdersForOrder (idempotent), sendPurchaseOrder, markPurchaseOrderSentManually, cancelPurchaseOrder, buildPurchaseOrderCsv, recordShipment, importTrackingCsv, buildTrackingUrl (DHL, GLS, BRT, DPD, UPS, Poste Italiane, SDA, FedEx, TNT), enqueueDueFeedSyncs, Lieferanten-CRUD (Zugangsdaten nur ueber auth.encryptSecret, nie in Rueckgaben), listPurchaseOrders/getPurchaseOrder, listSyncRuns, getSupplierStats.

Eigene Festlegungen, wo die Vorgabe offen war:
- Rundung ",99 bzw. ,90": naechstgelegener Preis mit Endung ,90 oder ,99, bei Gleichstand der hoehere, nie unter Einstandspreis (bei Bruttopreisen inkl. USt).
- createMissing ohne markupBp: Entwurf wird mit Aufschlag 0 angelegt (Preis = Einstand, gerundet); Preis muss vor Aktivierung gepflegt werden.
- Feed ohne einen gueltigen Artikel: Lauf schlaegt fehl, es wird NICHTS auf Bestand 0 gesetzt (Schutz vor leerem/falsch gemapptem Feed).
- Fehlgeschlagener Sync: Lauf "failed" protokolliert, lastSyncAt gesetzt UND DomainError("feed_sync_failed", details.runId/cause) geworfen, damit der Job wiederholt.
- sendPurchaseOrder-Fehler: Status "failed" + lastError; erneutes Senden aus pending/failed moeglich. Stornierte PO: stiller No-op.
- recordShipment auf nie gesendeter PO holt "sent via manual" inkl. Kostenbuchung nach. cancelPurchaseOrder nach Uebermittlung bucht Ausgleich (dedupeKey supplier_cost_reversal:<poId>); Stornogrund steht in cancelReason (Freitext der Verwaltung bzw. order_<status>), lastError wird beim Stornieren auf null gesetzt; danach orders.reevaluateShipmentState.
- Order-Position mit Lieferant aber ohne supplierSku: eigene SKU wird als Lieferanten-SKU in die PO uebernommen.
- Bestell-CSV: englische Beschriftung, Dezimalkomma, CRLF, Schutz vor Formel-Injektion.

ENTWICKLUNGSBERICHT
- Projekt: EU-Dropshipping-Shop, Modul suppliers
- Verwendete Programmiersprachen: TypeScript
- Rust eingesetzt: NEIN
- Rust-Komponenten: keine
- Grund der Sprachwahl: Projektvorgabe; Last liegt in Netzwerk und Datenbank
- Durchgefuehrte Tests: vitest (43 Tests, echte PGlite-DB, fetch/dns gemockt), tsc --noEmit
- Gemessene Verbesserungen: keine Messung
- Offene Probleme: siehe openIssues

### Exporte

Alles aus "@/server/suppliers". Kein Aufruf prueft selbst die Berechtigung oder schreibt ins Audit-Log - das muss die aufrufende Server Action tun (requireStaff/audit).

Lieferanten:
- createSupplier(input: CreateSupplierInput): Promise<SupplierView>
- updateSupplier(supplierId: string, patch: UpdateSupplierInput): Promise<SupplierView>  // credentials: undefined = unveraendert, null = loeschen
- listSuppliers(filter?: { active?: boolean }): Promise<SupplierView[]>
- getSupplier(supplierId: string): Promise<SupplierView | null>
- CreateSupplierInput: { code: string; name: string; type?: "manual"|"csv_feed"|"xml_feed"|"api"; adapter?: string|null; orderEmail?: string|null; feedUrl?: string|null; feedMapping?: FeedMapping|null; credentials?: Record<string,string>|null; country?: string|null; vatNumber?: string|null; leadTimeDays?: number; autoForward?: boolean; syncIntervalMinutes?: number; active?: boolean; notes?: string|null }
- SupplierView: alle Spalten ohne credentialsEncrypted, dafuer hasCredentials: boolean
- Zugangsdaten fuer Feed-Abruf: { username, password } -> Basic; { bearerToken } -> Bearer; { headerName, headerValue } -> eigener Header
- getSupplierStats(supplierId): Promise<SupplierStats> { supplierId, productCount, activeProductCount, variantCount, variantsInStock, stockCostCents, purchaseOrders: { total, open, failed, inTransit, cancelled }, purchaseVolumeCents, lastSync: { runId, status, startedAt, finishedAt } | null }
- listSyncRuns(supplierId: string, limit = 20): Promise<SyncRunView[]>  // { id, supplierId, status, stats: SyncStats|null, error, startedAt, finishedAt }
- countOpenPurchaseOrders(): Promise<number>

Feed:
- testFeed(input: string /* supplierId */ | { url: string; type: "csv_feed"|"xml_feed"|"csv"|"xml"; mapping?: { delimiter?, itemPath?, fields? } | null }): Promise<FeedTestResult>
  FeedTestResult: { format: "csv"|"xml"; columns: string[]; itemPath: string|null; totalRows: number; rows: { line: number; raw: Record<string,string>; item: FeedItem|null; error: string|null }[] }  // max 5 Zeilen; ohne fields nur Rohwerte
- importFeedFromText(supplierId: string, text: string, format: "csv"|"xml"): Promise<{ runId: string }>
- feedMappingSchema (zod), detectDelimiter(text): string, buildShopSku(supplierCode, supplierSku): string
- computeSalePriceCents({ costCents, markupBp, pricesIncludeVat, vatRateBp }): number; roundToCharmPrice(cents): number
- isBlockedAddress(ip: string): boolean

Lieferantenbestellungen:
- listPurchaseOrders(filter?: { status?: PurchaseOrderStatus | PurchaseOrderStatus[]; supplierId?: string; orderId?: string; search?: string; page?: number; pageSize?: number }): Promise<{ items: PurchaseOrderSummary[]; total: number; page: number; pageSize: number }>
- getPurchaseOrder(id: string): Promise<PurchaseOrderDetail | null>  // Summary + channel ("api"|"email"|"manual"|null), shippingAddress, items[], shipments[]
- markPurchaseOrderSentManually(purchaseOrderId: string, supplierReference?: string | null): Promise<void>
- markPurchaseOrderConfirmed(purchaseOrderId: string, supplierReference?: string | null): Promise<void>
- cancelPurchaseOrder(purchaseOrderId: string, reason?: string | null): Promise<void>
- buildPurchaseOrderCsv(purchaseOrderId: string): Promise<{ filename: string; content: string }>  // content beginnt mit BOM

Sendungen:
- importTrackingCsv(supplierId: string, text: string): Promise<TrackingImportReport>  // { columns, rows, created, duplicates, errors: { line, message }[], shipments: { line, purchaseOrderId, purchaseOrderNumber, shipmentId }[] }
- pollPurchaseOrderTracking(purchaseOrderId: string): Promise<number>  // nur Typ api mit Tracking-Faehigkeit
- buildTrackingUrl(carrier, trackingNumber): string | null; normalizeCarrier(name): CarrierKey | null; carrierLabel(name): string | null; listSupportedCarriers(): { key, label }[]

Adapter:
- registerAdapter(adapter: SupplierAdapter): void; getAdapter(key): SupplierAdapter; hasAdapter(key): boolean; listAdapters(): { key, capabilities }[]; resolveOrderChannel(supplierRow); resolveCatalogAdapter(supplierRow); BUILTIN_ADAPTER_KEYS
- Typen: SupplierAdapter, SupplierContext, CatalogResult, FeedItem, FeedRowResult, PurchaseOrderPayload, SubmitOrderResult, TrackingUpdate

DomainError-Codes: validation_error, supplier_not_found, supplier_code_taken, supplier_credentials_invalid, supplier_order_email_missing, adapter_not_found, adapter_not_configured, adapter_unsupported, adapter_key_invalid, feed_url_forbidden, feed_url_invalid, feed_url_missing, feed_mapping_missing, feed_host_unresolved, feed_http_error, feed_too_large, feed_too_many_redirects, feed_timeout, feed_fetch_failed, feed_parse_error, feed_empty, feed_item_path_missing, feed_not_configured, feed_sync_running, feed_sync_failed, order_not_found, order_not_paid, purchase_order_not_found, purchase_order_cancelled, purchase_order_not_cancellable, purchase_order_invalid_status, purchase_order_empty, tracking_columns_missing, shipment_not_saved.

## jobs-email

Jobs- und E-Mail-Modul, Worker und Cron-Route sind vollstaendig umgesetzt; 98 Tests gruen (dreimal hintereinander), tsc in meinen Pfaden 0 Fehler. Nicht gegen echtes PostgreSQL getestet, nur gegen PGlite.

**Jobs (`src/server/jobs`)**
- `enqueueJob`: zod-Pruefung je Jobtyp, nimmt mit `tx` an der Transaktion teil, `dedupeKey` ueber ON CONFLICT DO NOTHING.
- `runDueJobs`: Sperre per `UPDATE ... WHERE id = (SELECT ... FOR UPDATE SKIP LOCKED) RETURNING` - laeuft in PGlite, die Ausweichvariante war nicht noetig.
- Backoff 30 s x 2^n, hoechstens 6 h; der Jitter aus `crypto.randomInt` verkuerzt um bis zu 20 %, sodass die Obergrenze nie ueberschritten wird.
- Nach `maxAttempts` Status `dead` plus `admin_alert`-Mail (dedupeKey je Job und Tag). Fehlertext auf 2000 Zeichen gekuerzt.
- Haengende Jobs (running > 15 min) werden freigegeben.
- `scheduleRecurring`: Feed-Syncs, taegliches `maintenance.cleanup`, jeder Schritt einzeln abgesichert.
- Verwaltung: `listJobs`, `retryJob`, `getJobStats`.

**E-Mail (`src/server/email`)**
- Alle neun Templates in it/de/en/fr/es; der Typ `Messages` erzwingt zur Compilezeit, dass keine Sprache einen Schluessel auslaesst.
- Templates beschreiben Inhalt als Textbloecke; HTML und Textfassung entstehen an einer Stelle, dort wird escaped. Links nur als http(s).
- `sendEmail`: `email_log` queued -> sent/failed, ohne `SMTP_HOST` `logged_only`. Nicht renderbare Nachrichten werden als `failed` protokolliert.
- Die Datenformen habe ich an die bereits vorhandenen Aufrufer angepasst (orders, payments, auth, suppliers), u. a. `admin_alert` mit `{ kind, ... }` statt `{ subject, message }`.

**Worker und Cron**
- `scripts/worker.ts` startet unter `tsx` (real ausprobiert, mit In-Memory-DB). Das Paket `server-only` wirft ausserhalb von Next; der Worker loest es per `module.registerHooks` auf ein leeres Modul auf.
- `/api/cron`: GET/POST, Bearer-Vergleich zeitkonstant ueber SHA-256, ohne `CRON_SECRET` immer 503.

ENTWICKLUNGSBERICHT
- Projekt: EU-Dropshipping-Shop
- Verwendete Programmiersprachen: TypeScript
- Rust eingesetzt: NEIN
- Rust-Komponenten: keine
- Grund der Sprachwahl: Last liegt in Datenbank und Netzwerk; Rust ist laut Projektvorgabe geprueft und nicht vorgesehen
- Durchgefuehrte Tests: Vitest, 98 Tests in 3 Dateien gegen In-Memory-PGlite; tsc --noEmit; Worker-Start unter tsx
- Gemessene Verbesserungen: keine Messung
- Offene Probleme: siehe openIssues

### Exporte

@/server/jobs (zusaetzlich zu enqueueJob, runDueJobs, scheduleRecurring):
- listJobs(filter?: { status?: JobStatus; type?: JobType }, pagination?: { page?: number; pageSize?: number }): Promise<{ items: JobRow[]; total: number; page: number; pageSize: number }>  -- neueste zuerst, pageSize Standard 50, max 200; DomainError("job_filter_invalid")
- retryJob(id: string): Promise<void>  -- setzt dead/failed/pending auf pending, attempts 0, runAt jetzt; DomainError("job_not_found" | "job_not_retryable")
- getJobStats(): Promise<{ byStatus: Record<JobStatus, number>; total: number; due: number; oldestDueAt: Date | null }>
- computeBackoffMs(failedAttempts: number): number
- formatJobError(err: unknown): string
- Typen: JobRow (= typeof jobs.$inferSelect), JobStatus ("pending" | "running" | "done" | "failed" | "dead"), JobListFilter, JobListResult, JobStats, JobType, JobPayloads
- Konstanten: JOB_TYPES, JOB_STATUSES, BACKOFF_BASE_MS, BACKOFF_MAX_MS, STALE_LOCK_MS, HEARTBEAT_INTERVAL_MS (60 s), MAX_ERROR_LENGTH; setHeartbeatIntervalForTesting(ms | null)
- Heartbeat: waehrend dispatch() wird jobs.locked_at alle 60 s erneuert; releaseStaleJobs gibt nur Jobs ohne Heartbeat seit STALE_LOCK_MS (15 min) frei. completeJob schliesst einen erfolgreichen Lauf auch nach verlorener Sperre ab (Log job_completed_after_lock_lost).
- Fehlercodes von enqueueJob: job_type_unknown, job_payload_invalid, job_options_invalid

@/server/email (zusaetzlich zu sendEmail):
- renderEmail(message: EmailMessage): Promise<{ to: string; locale: Locale; subject: string; text: string; html: string; attachments: { filename: string; content: Buffer; contentType: string }[] }>  -- Rendern ohne Versand und ohne email_log, fuer eine Vorschau in der Verwaltung
- Fehlercodes: email_message_invalid, email_data_invalid, email_recipient_invalid, email_sender_missing, email_send_failed, order_not_found, purchase_order_not_found, purchase_order_csv_unavailable

Erwartete data je Template:
- order_confirmation: { orderId, accessToken? }
- order_shipped: { orderId, accessToken? }
- order_refunded: { orderId, amountCents?, accessToken? }  -- ohne amountCents wird order.refundedCents genannt
- order_cancelled: { orderId, reason? }  -- reason "timeout" ergibt den Hinweis auf die fehlende Zahlung
- invoice_available: { invoiceId, orderId? }
- password_reset / email_verify: { url, name?, expiresInMinutes? }  -- url muss http(s) sein
- supplier_purchase_order: { purchaseOrderId }
- admin_alert: { subject?, kind?, message?, ...beliebige weitere Felder }  -- weitere Felder werden als "schluessel: wert" aufgelistet

/api/cron: GET oder POST mit "Authorization: Bearer <CRON_SECRET>". Antwort { ok, scheduled, processed }; 503 ohne CRON_SECRET, 401 bei falschem Geheimnis, 500 wenn Einplanung oder Verarbeitung scheitert.

## auth-security

AuthModule ist vollstaendig in TypeScript umgesetzt (nur node:crypto, keine Auth-Bibliothek); tsc ist im ganzen Projekt fehlerfrei, 50 Tests in 2 Dateien sind gruen. Nicht geprueft: der interaktive Modus von create-admin (kein Terminal verfuegbar) und alles innerhalb einer laufenden Next-Anwendung.

Umgesetzt wie beauftragt:
- **Passwoerter:** scrypt (N=2^15, r=8, p=1, 64 Byte, 16 Byte Salt), Format `scrypt$N$r$p$salt$hash`, zeitkonstanter Vergleich, needsRehash mit automatischem Rehash beim Login, Passwortregeln 10/12 bis 200 Zeichen.
- **Sitzungen:** 32-Byte-Token, nur SHA-256 in der DB, Cookie `__Host-session` in Produktion bzw. `session` in Entwicklung, 30 Tage Kunden / 12 h Staff+Admin gleitend, Rotation bei Login und nach TOTP.
- **Login:** Rate-Limit je IP (30 / 15 min) und je (Konto, IP) (20 / 15 min), Sperre nach 8 Fehlversuchen fuer 15 min - sie gilt je auffaelliger Adresse (Fehlversuche je (Konto, IP) liegen in rate_limits, Schluessel login-fail:<hash>:<ip>); das richtige Passwort von einer unauffaelligen Adresse bleibt moeglich (kein Lockout-DoS). Dummy-Hash bei unbekannter E-Mail, immer derselbe Fehler `invalid_credentials`.
- **TOTP:** eigene RFC-6238-Implementierung inkl. Base32, Fenster +-1, Geheimnis AES-256-GCM-verschluesselt, Pflicht in requireStaff/requireAdmin sobald aktiviert.
- **Registrierung, E-Mail-Verifikation, Passwort-Reset:** Einmal-Tokens (60 min / 24 h, nur Hash), Mail ueber Job `email.send` in derselben Transaktion, Reset beendet alle Sitzungen.
- **DSGVO:** exportUserData, requestErasure, eraseUser; Bestellungen und Rechnungen bleiben erhalten, `orders.userId` wird geloest.
- **Kundenkonto und Benutzerverwaltung:** Profil, Passwortwechsel, Adressen, listUsers/createStaffUser/setUserRole/deactivateUser mit Schutz des letzten Admins.
- **scripts/create-admin.ts:** per ADMIN_EMAIL/ADMIN_PASSWORD gegen eine Wegwerf-Datenbank gelaufen (anlegen, bestehendes Konto hochstufen, zu kurzes Passwort, kein Terminal).

Entscheidungen, die ueber den Auftrag hinausgehen oder ihn auslegen:
- **Harte Sitzungsobergrenze:** 180 Tage Kunden, 7 Tage Staff/Admin; das Cookie lebt so lange, die Leerlaufzeit setzt die DB durch. Sitzungen, die noch auf TOTP warten, laufen nach 15 min ab.
- **register() legt keine Sitzung an** und antwortet auch bei vergebener Adresse identisch; die Inhaberin bekommt dann eine Reset-Mail.
- **TOTP-Replay-Schutz liegt in `rate_limits`** (Schluessel `totp-step:<userId>`), weil das Schema keine Spalte dafuer hat.
- **Deaktivierung = `lockedUntil` 9999-12-31**, ebenfalls mangels Spalte.
- **`requireUser` verlangt den zweiten Faktor ebenfalls**, nicht nur requireStaff/requireAdmin.
- **TOTP-Einrichtung nur fuer staff/admin** (laut Schema-Kommentar).
- **create-admin startet sich selbst neu** mit `--conditions=react-server`, weil `server-only` unter tsx sonst wirft; zusaetzlich gibt es `--reset-2fa`.
- **`next/navigation` wird erst bei Bedarf geladen**, damit `@/server/auth` auch im Worker importierbar bleibt.
- **Beim Loeschen werden auch Warenkoerbe entfernt** und die E-Mail in `audit_log` und `gdpr_requests` durch die Ersatzadresse ersetzt.

### Exporte

Alles aus "@/server/auth" (index.ts). Fehler sind DomainError mit stabilem code.

SITZUNG / ZUGRIFF
- getCurrentUser(): Promise<SessionUser | null>
- requireUser(): Promise<SessionUser>  // "unauthenticated"; bei fehlendem 2. Faktor "forbidden" mit details.reason === "mfa_required"
- requireStaff(): Promise<SessionUser>; requireAdmin(): Promise<SessionUser>  // "unauthenticated" | "forbidden" (ggf. details.reason "mfa_required")
- requireUserOrRedirect(t: { loginPath: string; mfaPath?: string }): Promise<SessionUser>  // fuer Seiten/Layouts: redirect() statt Fehler
- requireStaffOrRedirect(t), requireAdminOrRedirect(t)  // fehlende Rolle bleibt DomainError("forbidden")
- sessionCookieName(): string; sessionCookieOptions(maxAgeSeconds: number); SESSION_POLICY
- logoutAll(userId: string, opts?: { keepCurrent?: boolean }): Promise<number>
- listSessions(userId: string): Promise<SessionInfo[]>  // { id, createdAt, expiresAt, ip, userAgent, mfaVerified, current }
- revokeSession(userId: string, sessionId: string): Promise<boolean>
- cleanupExpiredAuthData(): Promise<{ sessions: number; authTokens: number; rateLimits: number }>

ANMELDUNG / 2FA (setzen Cookies: nur in Server Actions oder Route-Handlern aufrufen)
- login(email: string, password: string, meta?: { ip?: string | null; userAgent?: string | null }): Promise<{ user: SessionUser; mfaRequired: boolean }>  // "invalid_credentials" | "rate_limited"
- logout(): Promise<void>
- verifyTotp(code: string): Promise<SessionUser>  // "invalid_totp" | "rate_limited" | "unauthenticated" | "totp_not_enabled"
- beginTotpEnrollment(): Promise<{ secret: string; otpauthUri: string }>  // nur staff/admin; "totp_already_enabled" | "forbidden"
- confirmTotpEnrollment(code: string): Promise<SessionUser>  // "invalid_totp" | "totp_not_pending"; beendet andere Sitzungen
- disableTotp(password: string): Promise<SessionUser>  // "invalid_credentials"
- LOGIN_MAX_FAILURES = 8, LOGIN_LOCK_MINUTES = 15

REGISTRIERUNG / VERIFIKATION / RESET
- register(input: { email: string; password: string; name?: string | null; locale?: Locale; marketingConsent?: boolean }, meta?: { ip?: string | null }): Promise<{ status: "verification_sent" }>  // keine Sitzung; "weak_password" | "invalid_input" | "rate_limited"
- requestEmailVerification(userId: string): Promise<void>
- verifyEmail(token: string): Promise<{ userId: string }>  // "invalid_token"
- requestPasswordReset(email: string, meta?: { ip?: string | null }): Promise<{ status: "sent_if_exists" }>
- resetPassword(token: string, newPassword: string, meta?: { ip?: string | null }): Promise<void>  // "invalid_token" | "weak_password"
- PASSWORD_RESET_TTL_MINUTES = 60, EMAIL_VERIFY_TTL_HOURS = 24
- E-Mail-Jobs: template "email_verify" mit data { url }, template "password_reset" mit data { url, expiresInMinutes }

PASSWORT
- hashPassword(password: string): Promise<string>; verifyPassword(password: string, stored: string): Promise<boolean>; needsRehash(stored: string): boolean
- assertPasswordPolicy(password: string, ctx?: { email?: string | null; role?: "customer" | "staff" | "admin" }): void  // "weak_password", details.reason: "too_short" | "too_long" | "same_as_email"
- PASSWORD_MIN_LENGTH = 10, PASSWORD_MIN_LENGTH_STAFF = 12, PASSWORD_MAX_LENGTH = 200

ANFRAGE / CSRF / AUDIT
- getClientIp(): Promise<string>  // "unknown", wenn nicht ermittelbar
- getUserAgent(): Promise<string | null>
- clientIpFromHeaders(get: (name: string) => string | null): string
- assertSameOrigin(request: Request): void  // "csrf_failed"; GET/HEAD/OPTIONS werden durchgelassen
- sanitizeAuditData(data: Record<string, unknown>): Record<string, unknown>
- rateLimit(key, limit, windowSeconds)  // windowSeconds hoechstens 86400; Fehler traegt details.retryAfterSeconds

KUNDENKONTO (userId vorher ueber requireUser() ermitteln; die Funktionen pruefen nur das Eigentum an Adressen)
- getProfile(userId): Promise<UserProfile>  // { id, email, name, locale, role, emailVerified, marketingConsent, mfaEnabled, createdAt }
- updateProfile(userId, input: { name?: string | null; locale?: Locale; marketingConsent?: boolean }): Promise<UserProfile>
- changePassword(userId, input: { currentPassword: string; newPassword: string }): Promise<void>  // "invalid_credentials" | "weak_password" | "rate_limited"
- listAddresses(userId): Promise<Address[]>
- createAddress(userId, input: AddressInput): Promise<Address>  // "address_limit_reached" (max. 20)
- updateAddress(userId, addressId, input: AddressInput): Promise<Address>  // "address_not_found"
- deleteAddress(userId, addressId): Promise<void>; setDefaultAddress(userId, addressId): Promise<void>
- AddressInput: { name, company?, line1, line2?, postalCode, city, province?, country (ISO-2), phone?, vatNumber?, codiceFiscale?, sdiCode?, pec?, isDefault? }

DSGVO
- exportUserData(userId, opts?: { actor?: SessionUser | null }): Promise<UserDataExport>  // JSON-serialisierbar
- requestErasure(userId, note?: string | null): Promise<{ requestId: string }>
- eraseUser(userId, opts?: { actor?: SessionUser | null; note?: string | null }): Promise<void>  // prueft KEINE Berechtigung; "last_admin"; idempotent
- listGdprRequests(filter?: { status?; type? }): Promise<GdprRequest[]>  // nur Admin
- rejectGdprRequest(requestId, note): Promise<void>  // nur Admin

BENUTZERVERWALTUNG (rufen requireAdmin() selbst auf)
- listUsers(query?: { role?; search?; page?; pageSize? }): Promise<{ items: AdminUserView[]; total; page; pageSize }>
- createStaffUser(input: { email; password; name?; role: "staff" | "admin"; locale? }): Promise<AdminUserView>  // "email_taken" | "weak_password"
- setUserRole(userId, role): Promise<AdminUserView>  // "last_admin" | "user_not_found"; beendet die Sitzungen des Kontos
- deactivateUser(userId): Promise<AdminUserView>  // "last_admin"
- reactivateUser(userId): Promise<AdminUserView>  // hebt auch die 15-Minuten-Sperre auf
- countOtherActiveAdmins(userId): Promise<number>
- AdminUserView: { id, email, name, role, locale, active, lockedUntil, mfaEnabled, emailVerified, createdAt }

## frontend-foundation

Frontend-Fundament steht: Konfiguration, Proxy, i18n, Designsystem, UI-Bausteine, Shop-Layout, Verwaltungs-Shell, Fehlerseiten. Keine page.tsx angelegt. `npx tsc --noEmit` ist projektweit bei 0 Fehlern, ESLint auf meinen Pfaden ebenfalls, 136 Vitest-Tests gruen. Nicht geprueft: echtes Rendern im Browser (kein next dev/build erlaubt).

- **Konfiguration:** `next.config.ts` mit next-intl-Plugin, standalone, Sicherheitsheadern (HSTS nur Produktion) und https-Bildquellen. `eslint.config.mjs` als Flat-Config.
- **Proxy (`src/proxy.ts`):** next-intl-Routing (it Standard, Praefix immer, Accept-Language), `/admin` und `/api` ohne Sprache, CSP mit Nonce je Anfrage, `/admin` mit noindex und no-store. Kein DB-Zugriff.
- **i18n:** `routing.ts`, `request.ts`, `navigation.ts`, `namespaces.ts` (statische Importliste), Fallback auf Italienisch bei fehlenden Schluesseln. `common`, `nav`, `footer`, `errors` vollstaendig in fuenf Sprachen (41 Fehlercodes plus Fallback); die uebrigen acht Namensraeume als `{}`.
- **Designsystem:** Tokens in `globals.css`, Hell/Dunkel ueber `prefers-color-scheme` plus Cookie `theme` (serverseitig gelesen, kein Inline-Skript), nur Systemschriften. WCAG-AA-Kontraste beider Modi werden per Test aus der CSS-Datei geprueft.
- **UI-Bausteine:** alle geforderten Komponenten unter `src/components/ui`, Sammelexport ueber `@/components/ui`. Mehrere liegen gebuendelt in einer Datei (z. B. `layout.tsx`, `data-display.tsx`, `navigation.tsx`).
- **Layouts:** `[locale]/layout.tsx` laedt Einstellungen, Kategorien und Warenkorbzahl fehlertolerant und setzt hreflang je Seite. `admin/(panel)/layout.tsx` schuetzt mit `requireStaff()` und leitet auf `/admin/login` um.
- **Server Actions:** `runAction` in `src/lib/ui/action.ts` wie spezifiziert; `redirect`/`notFound` werden durchgereicht.

Die Seiten-Agenten finden die Regeln in `docs/DESIGN.md`. Wichtig: Das Sprach-Layout rendert bereits `<main id="main">`.

ENTWICKLUNGSBERICHT
- Projekt: EU-Dropshipping-Shop, Bereich Frontend-Geruest
- Verwendete Programmiersprachen: TypeScript/TSX, CSS, JSON
- Rust eingesetzt: NEIN
- Rust-Komponenten: keine
- Grund der Sprachwahl: Next.js/React-Oberflaeche, Rust laut Projektvorgabe nicht vorgesehen
- Durchgefuehrte Tests: 136 Vitest-Tests, tsc, ESLint, Tailwind-Kompilat von globals.css
- Gemessene Verbesserungen: keine Messung
- Offene Probleme: siehe requests und openIssues

### Exporte

Alle Signaturen gekuerzt; Details stehen als JSDoc an den Props.

**@/components/ui (Sammelexport)**
- `Button({ variant?: "primary"|"secondary"|"outline"|"ghost"|"danger"|"link", size?: "sm"|"md"|"lg"|"icon", loading?, loadingLabel?, fullWidth?, asChild? })`, Standard `type="button"`; `buttonVariants({ variant?, size?, fullWidth?, className? }): string`
- `Input`, `Textarea`, `Select({ options?: {value,label,disabled?}[], placeholder? })`, `Label({ required?, optionalLabel? })`
- `Field({ label, hint?, error?: string|string[]|null, required?, optionalLabel?, hideLabel?, children: genau ein Formularelement })` setzt id, aria-describedby, aria-invalid, required
- `Checkbox({ label, description?, error?, ...inputProps })`, `RadioGroup({ legend, name, options: {value,label,description?,disabled?}[], defaultValue?|value?, onValueChange?, required?, error?, variant?: "plain"|"cards" })`
- `Badge({ tone?: Tone, dot? })`, `StatusBadge({ kind: StatusKind, status: string, label? })`
- `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`
- `Table({ label?, wrapperClassName? })`, `TableHeader`, `TableBody`, `TableFooter`, `TableRow`, `TableHead({ align? })`, `TableCell({ align? })`, `TableCaption`, `TableEmpty({ colSpan })`
- `Tabs({ defaultValue?|value?, onValueChange? })`, `TabsList({ label })`, `TabsTrigger({ value })`, `TabsContent({ value })`
- `Dialog({ open, onClose, title, description?, footer?, size?, dismissible?, closeLabel? })`, `Drawer({ open, onClose, title, side?: "left"|"right", footer?, closeLabel?, hideTitle? })`, `useModalDialog(ref, open, onClose, dismissible?)`
- `Dropdown({ trigger, label?, items: { key, label, icon?, onSelect?, href?, disabled?, danger?, selected?, lang? }[], align?, side?, linkComponent? })`
- `ToastProvider({ regionLabel?, dismissLabel? })` (in beiden Layouts vorhanden), `useToast(): { toast({ title, description?, tone?: "info"|"success"|"danger", duration? }): number; dismiss(id) }`
- `Alert({ tone?, title?, action?, live? })`, `FormMessage({ tone? })`, `ActionMessage({ result: ActionResult|null, success?, translate?: (code, message?) => string })`
- `Price({ cents, compareAtCents?, locale?, currency?, labels?: {sale,regular}, size? })`
- `QuantityStepper({ value?|defaultValue?, onValueChange?, min?, max?: number|null, name?, id?, disabled?, labels?: {quantity,increase,decrease}, size? })`
- `SubmitButton({ pending?, ...ButtonProps })` (useFormStatus), `ConfirmButton({ title, description?, confirmLabel?, cancelLabel?, confirmVariant?, onConfirm?, name?, value?, formAction? })` (ohne onConfirm wird das umgebende Formular abgeschickt)
- `Container({ size?: "page"|"prose"|"narrow", as? })`, `SectionHeading({ eyebrow?, title, description?, actions?, as?, align?, variant?: "display"|"plain" })`, `Separator`, `Skeleton`, `EmptyState({ icon?, title, description?, action? })`, `Spinner({ label? })`
- `Breadcrumbs({ items: {label, href?}[], label?, linkComponent? })`, `Pagination({ page, pageCount, hrefFor: (page) => string, labels?, linkComponent?, siblings? })`
- `DataList({ items: {label,value}[], layout?: "rows"|"stacked"|"grid" })`, `Stat({ label, value, hint?, delta?: { value, direction: "up"|"down"|"flat", tone?, label? }, icon? })`
- `LineChart` / `BarChart({ title, description?, data: {label,value}[], formatValue?, labelHeader?, valueHeader?, tableLabel?, emptyLabel?, height? })`
- `useErrorMessage(): (code: string) => string` (nur Shop, Namensraum errors)

**@/lib/ui/action**
- `type ActionResult<T = void>`, `type ActionFailure`
- `runAction<T>(fn: () => Promise<T>|T, opts?: { exposeMessage?: boolean }): Promise<ActionResult<T>>`
- `actionError(code, { message?, fieldErrors? })`, `zodFieldErrors(error)`, `fieldError(result, field): string|undefined`

**@/lib/ui/routes**
- `SHOP_ROUTES` (home, search, cart, checkout, account, `category(slug)`, `product(slug)`, `legal.{imprint,terms,withdrawal,privacy,shippingPayment}`), jeweils ohne Sprachpraefix
- `ADMIN_ROUTES` (login, dashboard, orders, products, categories, suppliers, purchaseOrders, shipping, discounts, invoices, finance, reports, expenses, automation, users, auditLog, settings, logout)
- `CART_COOKIE = "cart"`, `THEME_COOKIE = "theme"`, `robotsDisallowedPaths()`

**@/lib/ui/status**
- `type Tone`, `type StatusKind` (order, purchaseOrder, job, payment, refund, sdi, product, sync, email, gdpr)
- `STATUS_META`, `statusMeta(kind, status): { label, tone }`, `SHOP_ORDER_STATUSES`, `shopOrderStatusKey(status)` liefert Schluessel im Namensraum common oder null

**@/lib/ui/errors**
- `KNOWN_ERROR_CODES`, `isKnownErrorCode(code)`, `errorMessageKey(code)` liefert `codes.<code>` oder `fallback`, `adminErrorMessage(code, message?)` (deutsch)

**@/lib/ui (weitere)**
- `cn(...classes)` in `cn.ts`
- `server.ts` (server-only): `readTheme(): Promise<{ attribute, choice }>`, `loadOr(label, load, fallback)`
- `csp.ts`: `NONCE_HEADER = "x-nonce"`, `PATHNAME_HEADER = "x-shop-pathname"`, `createNonce()`, `buildCsp(nonce, { dev? })`
- `pagination.ts`: `paginationRange(page, pageCount, siblings?)`, `pageCountOf(total, pageSize)`
- `theme.ts`: `type ThemeChoice`, `themeAttribute(cookieValue)`, `nextTheme(choice)`

**@/i18n**
- `navigation.ts`: `Link`, `redirect`, `permanentRedirect`, `usePathname`, `useRouter`, `getPathname`
- `routing.ts`: `routing`, `LOCALE_NAMES`
- `alternates.ts`: `localeAlternates(pathname, locale): { canonical, languages }`, `stripLocale`, `localizedPath`, `localeFromPathname`, `pickLocale(acceptLanguage)`
- `messages.ts`: `loadMessages(locale)`, `mergeMessages`, `messageAt(tree, path)`
- `namespaces.ts`: `NAMESPACES`, `type Namespace`, `loadNamespaces(locale)`

**@/components/layout**
- `Header({ shopName, categories: {slug,name}[], cartCount, theme })`
- `Footer({ shopName, company, supportEmail, categories, pricesIncludeVat, year })`
- `MobileMenu`, `SearchForm({ id? })`, `LocaleSwitcher({ variant?: "menu"|"list", side? })`, `ThemeToggle({ initial?, labels?, showLabel? })`, `CookieNotice()`, `SkipLink({ label, targetId? })`

**@/components/admin/shell**
- `AdminShell({ user: {name,email,role}, shopName, theme, logoutAction?: string })`
- `AdminPageHeader({ title, description?, breadcrumbs?, actions? })`
- `AdminNav`, `AdminMobileNav`, `ADMIN_NAV`, `isActiveAdminPath(pathname, href)`

**Uebersetzungsschluessel fuer Seiten-Agenten**
- common: `actions.*`, `a11y.*`, `pagination.*`, `price.*`, `theme.*`, `locale.*`, `cookie.*`, `status.order.<status>`, `status.stock.{inStock,outOfStock,backorder,low}`, `confirm.*`, `empty.*`, `form.*`, `meta.description`
- errors: `codes.<code>`, `fallback`, `title`, `notFound.*`, `page.*`

## NEXORA-Grundlage (Architektur, Phase N2)

Gemeinsame Basis fuer die parallel arbeitenden Bereiche. Massgeblich ist der Code; diese Uebersicht nennt Dateien und Regeln.

### Rollen und Berechtigungen

- Rollen (`user_role`): customer, staff, admin, owner, accounting, support, commercialista. staff gilt als Kundenservice (gleiche Rechte wie support).
- Matrix rein in `src/lib/permissions.ts` (auch clientseitig importierbar): `USER_ROLES`, `BACKOFFICE_ROLES`, `STAFF_ROLES` (owner, admin, staff, support), `ADMIN_ROLES` (owner, admin), `PERMISSIONS`, `ROLE_PERMISSIONS`, `can(role, perm)`, `canAny`, `canAssignRole`, `permissionsFor`, `isBackofficeRole`, `isStaffRole`, `isAdminRole`.
- Serverpruefung aus `@/server/auth` (Datei `src/server/auth/permissions.ts`): `requirePermission(perm)`, `requireAnyPermission(perms)`, `requireBackoffice()`, `requirePermissionOrRedirect(perm, { loginPath })`, `requireBackofficeOrRedirect(...)`. Gleiches Verhalten wie requireStaff: Sitzung, Rolle mit Berechtigung, zweiter Faktor bestaetigt (falls aktiviert); Fehler `unauthenticated` bzw. `forbidden` (details.permission oder details.reason = "mfa_required").
- owner: alles. admin: alles ausser `owners.manage`. staff/support: orders.read, customers.read, service.read/write. accounting: orders.read, finance.*, invoices.*, expenses.*, reports.read, tax.read/prepare, stripe.read. commercialista: finance.read, finance.export, tax.read, invoices.read.
- requireStaff = owner|admin|staff|support (accounting/commercialista NICHT), requireAdmin = owner|admin. Das Verwaltungs-Layout prueft requireBackoffice; jede Seite prueft selbst.
- Benutzerverwaltung (setUserRole, createStaffUser, deactivateUser, reactivateUser): Berechtigung users.manage; Rolle owner und Eigentuemer-Konten nur durch owner (sonst forbidden, details.reason "owner_only"); letzter Eigentuemer `last_owner`, letzter owner/admin `last_admin`. `npm run admin:create` legt einen owner an, solange keiner existiert (`--admin` erzwingt admin).

### Neue Tabellen (Exporte aus src/db/schema.ts, Migration drizzle/0003_nexora.sql)

users (+preferredLocale, adminLocale), products (+GPSR-Felder, complianceStatus/-CheckedAt/-Issues, approvalState/approvedBy/approvedAt, opportunityScore/-Breakdown), productTranslations (+safetyWarnings, careInstructions), pricingRules, productCandidates, wishlists, wishlistItems, productReviews, supportTickets, ticketMessages, returnRequests, returnRequestItems, faqEntries, controlEvents, payouts, stripeBalanceSnapshots, disputes, bankImports, bankTransactions, accountingPeriods, expenseRevisions, taxDeadlines, f24Drafts, marketingConsents, abandonedCartNotices, campaigns, contentDrafts, errorEvents, backupRuns. JSON-Typen: ComplianceIssue, ScoreBreakdown, TicketAttachment, F24Line. Nummernkreise fuer Tickets/Retouren: order_counters mit kind "ticket" bzw. "return".

### Einstellungen (src/server/settings)

shop.name "NEXORA", shop.tagline "Smart Shopping"; control { mode manual, killSwitches, limits (alle 0 = gesperrt bis gesetzt), requireApproval { newProducts true, purchaseOrdersAboveCents 0 } }; pricing { defaultMinProfitCents null, defaultMinMarginBp null, blockNegativeMargin true }; reserves (0 = nicht festgelegt); notifications { telegramEnabled, telegramChatId, emailAdmin }; marketing { abandonedCartEnabled false, abandonedCartDelayMinutes 180 }; compliance { blockWithoutGpsr true }. Telegram-Token nur als Umgebungsvariable TELEGRAM_BOT_TOKEN.

### Jobtypen und Registry

Neue Typen (zod in src/server/jobs/payloads.ts): pricing.reprice, finder.rescore, compliance.recheck, stripe.sync_balance, stripe.sync_payouts, stripe.sync_disputes, marketing.abandoned_cart, notify.telegram, backup.run, control.daily_check. Zuordnung Typ -> Modul: `EXTENSION_JOB_MODULES`.
Handler registriert das Modul beim Laden: `registerJobHandler(type, fn)` und optional `registerRecurringTask(name, fn(now))` aus `@/server/jobs/registry` (auch ueber `@/server/jobs` exportiert). Damit Worker/Cron das Modul laden, entkommentiert der Bereich seine eigene Zeile in `src/server/jobs/extensions.ts`. Fehlt ein Handler: Job wird dead mit `job_handler_missing: ...` plus admin_alert. Diagnose: `listMissingJobHandlers()`.

### Modulvertraege

In src/server/contracts.ts: PricingModule, FinderModule, ComplianceModule, PublisherModule, ReviewsModule, WishlistModule, CompareModule, ServiceModule, AssistantModule, ControlModule, CashflowModule, StripeAccountModule, BankModule, TaxCenterModule, MarketingModule, NotifyModule, OpsModule sowie die Typen dazu. Pfade: src/server/{pricing,finder,compliance,publisher,reviews,wishlist,service,assistant,control,cashflow,stripe-account,bank,tax-center,marketing,notify,ops}/index.ts.

### Admin-i18n (Deutsch und Italienisch)

- Texte: messages/admin/de/<ns>.json und messages/admin/it/<ns>.json (identische Schluessel, Test src/i18n/admin.test.ts). Neuer Namensraum = Datei in beiden Ordnern, keine Registrierung.
- Server: `getAdminTranslations(ns)`, `getAdminLocale()`, `getAdminMessages(nss)` aus `@/i18n/admin`.
- Client: `useAdminTranslations(ns)`, `useAdminLocale()` aus `@/i18n/admin-client` innerhalb von `<AdminIntlProvider namespaces={[...]}>` aus `@/i18n/admin-provider`.
- Sprache: users.admin_locale, sonst Cookie admin_locale, sonst de. Umschalten: Server Action `setAdminLocaleAction` (`@/i18n/admin-actions`) bzw. `setAdminLocale(locale)` aus `@/server/auth`.
- Namensraum common: app, nav, actions, status (inkl. Status aller neuen Tabellen), roles, locale, values, pagination, confirm, empty, form, errors.

### Fehlercodes

Neue DomainError-Codes muessen in src/lib/ui/errors.ts (Abschnitt NEXORA_ERROR_CODES, unter dem Kommentar des Moduls) und in messages/<5 Sprachen>/errors.json stehen (tests/integration/error-codes.test.ts). Vorab angelegt: last_owner, control_*, sales_paused, pricing_*, negative_margin, candidate_*, compliance_blocked, publish_checks_failed, approval_not_pending, review_*, wishlist_*, ticket_*, return_*, stripe_sync_failed, bank_*, period_locked, f24_*, consent_*, campaign_not_found, content_draft_not_found, notify_channel_not_connected, backup_*.

### Grundkategorien

src/server/catalog/seed-categories.ts: `seedCategories({ force? })`, `SEED_CATEGORIES` (13 Kategorien, Slugs italienisch, Namen it/de/en/fr/es). Einmalig ueber Merker `settings.key = "seed.categories"`; vorhandene Slugs bleiben unberuehrt. Aufruf in scripts/setup.ts (Schritt 4/4).
