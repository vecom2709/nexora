import deErrors from "../../../messages/de/errors.json";

/**
 * Fehlercodes (DomainError.code bzw. ActionResult.code), fuer die es in messages/<locale>/errors.json
 * unter "codes" eine Uebersetzung gibt. Unbekannte Codes fallen auf "fallback" zurueck.
 */
const CORE_ERROR_CODES = [
  "internal",
  "validation",
  "invalid_input",
  "not_found",
  "conflict",
  "network",
  "unauthenticated",
  "forbidden",
  "invalid_credentials",
  "rate_limited",
  "account_locked",
  "email_taken",
  "email_not_verified",
  "weak_password",
  "invalid_token",
  "token_expired",
  "mfa_required",
  "mfa_invalid",
  "out_of_stock",
  "variant_unavailable",
  "cart_item_unavailable",
  "cart_not_found",
  "cart_empty",
  "quantity_invalid",
  "discount_invalid",
  "discount_expired",
  "discount_min_order",
  "discount_usage_limit",
  "shipping_unavailable",
  "shipping_rate_invalid",
  "country_not_supported",
  "terms_required",
  "invalid_vat_number",
  "vat_service_unavailable",
  "vat_rate_missing",
  "stripe_not_configured",
  "payment_failed",
  "invalid_signature",
  "order_not_found",
  "order_not_payable",
  "refund_exceeds_total",
] as const;

/**
 * Feinere Codes der Fachmodule (alle in src/server/** geworfenen DomainError-Codes), ebenfalls in allen
 * Sprachen uebersetzt. Ihre interne Meldung nennt meist die konkrete Ursache (Feld, Nummer, Status).
 */
const MODULE_ERROR_CODES = [
  "validation_failed",
  "validation_error",
  "csrf_failed",
  "invalid_period",
  "invalid_transition",
  "decrypt_failed",
  "user_not_found",
  "last_admin",
  "session_create_failed",
  "invalid_totp",
  "invalid_base32",
  "totp_already_enabled",
  "totp_not_enabled",
  "totp_not_pending",
  "address_not_found",
  "address_not_saved",
  "address_limit_reached",
  "gdpr_request_not_found",
  "gdpr_request_failed",
  "product_not_found",
  "product_not_activatable",
  "product_requires_sellable_variant",
  "variant_not_found",
  "sku_taken",
  "slug_taken",
  "stock_out_of_range",
  "image_not_found",
  "invalid_image_order",
  "too_many_images",
  "category_not_found",
  "category_cycle",
  "category_has_children",
  "category_in_use",
  "cart_changed",
  "cart_item_not_found",
  "quantity_exceeds_stock",
  "quantity_limit",
  "discount_not_found",
  "discount_inactive",
  "discount_not_started",
  "discount_exhausted",
  "discount_code_exists",
  "discount_code_not_found",
  "shipping_rate_not_found",
  "order_total_too_low",
  "vat_number_required",
  "vat_number_invalid",
  "sdi_or_pec_required",
  "codice_fiscale_required",
  "order_not_paid",
  "order_has_no_items",
  "order_totals_inconsistent",
  "invalid_access_token",
  "checkout_already_completed",
  "checkout_in_progress",
  "amount_mismatch",
  "amount_too_small",
  "total_mismatch",
  "too_many_line_items",
  "unsupported_currency",
  "stripe_error",
  "stripe_live_not_confirmed",
  "stripe_webhook_not_configured",
  "stripe_session_without_url",
  "payment_not_found",
  "payment_intent_conflict",
  "payment_intent_missing",
  "payment_without_stripe_reference",
  "charge_not_available",
  "balance_transaction_pending",
  "fee_currency_unsupported",
  "refund_required",
  "refund_exceeds_paid",
  "refund_amount_invalid",
  "refund_not_found",
  "refund_not_succeeded",
  "refund_create_failed",
  "refund_sync_failed",
  "stripe_refund_failed",
  "shipment_not_found",
  "shipment_not_saved",
  "invoice_not_found",
  "invoice_insert_failed",
  "invoice_counter_failed",
  "credit_note_totals_inconsistent",
  "company_profile_incomplete",
  "customer_fiscal_data_incomplete",
  "fatturapa_missing",
  "fatturapa_not_applicable",
  "fatturapa_already_transmitted",
  "fatturapa_progressive_exhausted",
  "fatturapa_imposta_mismatch",
  "expense_not_found",
  "expense_insert_failed",
  "expense_total_mismatch",
  "supplier_not_found",
  "supplier_code_taken",
  "supplier_not_saved",
  "supplier_credentials_invalid",
  "supplier_order_email_missing",
  "adapter_key_invalid",
  "adapter_not_configured",
  "adapter_not_found",
  "adapter_unsupported",
  "feed_not_configured",
  "feed_url_missing",
  "feed_url_invalid",
  "feed_url_forbidden",
  "feed_host_unresolved",
  "feed_fetch_failed",
  "feed_http_error",
  "feed_timeout",
  "feed_too_large",
  "feed_too_many_redirects",
  "feed_empty",
  "feed_parse_error",
  "feed_item_path_missing",
  "feed_mapping_missing",
  "feed_sync_running",
  "feed_sync_failed",
  "purchase_order_not_found",
  "purchase_order_cancelled",
  "purchase_order_empty",
  "purchase_order_invalid_status",
  "purchase_order_not_cancellable",
  "purchase_order_csv_unavailable",
  "tracking_columns_missing",
  "job_not_found",
  "job_not_retryable",
  "job_type_unknown",
  "job_payload_invalid",
  "job_options_invalid",
  "job_filter_invalid",
  "schedule_failed",
  "email_message_invalid",
  "email_data_invalid",
  "email_recipient_invalid",
  "email_sender_missing",
  "email_send_failed",
  "email_log_failed",
] as const;

/**
 * NEXORA 1.0: Codes der neuen Module (vorab zentral angelegt und in allen fuenf Sprachen uebersetzt).
 * Weitere Codes traegt der jeweilige Bereich direkt unter seinem Abschnittskommentar ein und ergaenzt
 * messages/<locale>/errors.json (alle fuenf Sprachen) - sonst schlaegt tests/integration/error-codes.test.ts fehl.
 */
const NEXORA_ERROR_CODES = [
  // media
  "media_invalid_image",
  "media_not_found",
  "media_in_use",
  // auth
  "last_owner",
  // control
  "control_blocked",
  "control_limit_exceeded",
  "control_killswitch_active",
  "sales_paused",
  // pricing
  "pricing_rule_not_found",
  "pricing_rule_invalid",
  "pricing_data_missing",
  "negative_margin",
  // finder
  "candidate_not_found",
  "candidate_already_imported",
  "candidate_not_importable",
  // compliance / publisher
  "compliance_blocked",
  "publish_checks_failed",
  "approval_not_pending",
  // reviews
  "review_not_found",
  "review_not_allowed",
  "review_exists",
  // wishlist
  "wishlist_not_found",
  "wishlist_limit_reached",
  // service
  "ticket_not_found",
  "ticket_closed",
  "ticket_access_denied",
  "return_request_not_found",
  "return_not_allowed",
  "return_quantity_exceeded",
  "return_invalid_transition",
  // stripe-account / bank
  "stripe_sync_failed",
  "bank_file_invalid",
  "bank_format_unsupported",
  "bank_import_not_found",
  // accounting / tax-center
  "period_locked",
  "f24_draft_not_found",
  "f24_not_editable",
  // marketing
  "consent_not_found",
  "consent_required",
  "campaign_not_found",
  "content_draft_not_found",
  // notify / ops
  "notify_channel_not_connected",
  "backup_failed",
  "backup_running",
] as const;

export const KNOWN_ERROR_CODES = [...CORE_ERROR_CODES, ...MODULE_ERROR_CODES, ...NEXORA_ERROR_CODES] as const;

export type KnownErrorCode = (typeof KNOWN_ERROR_CODES)[number];
export type CoreErrorCode = (typeof CORE_ERROR_CODES)[number];

/**
 * true fuer die allgemeinen Codes der UI-Grundlage. Die Verwaltungsbereiche pruefen damit, ob der allgemeine
 * Text gilt, bevor sie ihre eigenen, genaueren Meldungen fuer Modul-Codes verwenden - deshalb zaehlen die
 * Modul-Codes hier bewusst nicht mit (dafuer: isTranslatedErrorCode).
 */
export function isKnownErrorCode(code: string): code is CoreErrorCode {
  return (CORE_ERROR_CODES as readonly string[]).includes(code);
}

/** true fuer jeden Code mit Uebersetzung in messages/<locale>/errors.json (allgemeine und Modul-Codes). */
export function isTranslatedErrorCode(code: string): code is KnownErrorCode {
  return (KNOWN_ERROR_CODES as readonly string[]).includes(code);
}

/** Schluessel im Namensraum "errors": t(errorMessageKey(code)). */
export function errorMessageKey(code: string): `codes.${KnownErrorCode}` | "fallback" {
  return isTranslatedErrorCode(code) ? `codes.${code}` : "fallback";
}

/**
 * Deutsche Fehlermeldung fuer die Verwaltung (ohne next-intl). Allgemeine Codes zeigen den uebersetzten Text;
 * bei Modul-Codes hat die interne Meldung Vorrang, weil sie die konkrete Ursache nennt.
 */
export function adminErrorMessage(code: string, message?: string): string {
  if (isKnownErrorCode(code) && code !== "internal") return deErrors.codes[code];
  if (message && message !== code) return message;
  return isTranslatedErrorCode(code) ? deErrors.codes[code] : deErrors.fallback;
}
