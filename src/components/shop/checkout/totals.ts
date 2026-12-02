import type { CheckoutQuote, OrderView, ShippingOption } from "@/server/contracts";

/** Steueraufschluesselung je Satz (Basispunkte, Cent). */
export type TaxBreakdownView = { rateBp: number; netCents: number; vatCents: number; grossCents: number };

export type QuoteLineView = {
  variantId: string;
  productSlug: string;
  name: string;
  variantTitle: string;
  imageUrl: string | null;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  available: boolean;
};

/** Summenvorschau der Kasse - nur das, was die Oberflaeche braucht (serialisierbar). */
export type QuoteView = {
  lines: QuoteLineView[];
  itemCount: number;
  hasUnavailable: boolean;
  subtotalCents: number;
  discountCode: string | null;
  discountCents: number;
  shippingOptions: ShippingOption[];
  selectedShippingRateId: string | null;
  shippingCents: number | null;
  tax: {
    regime: string;
    treatment: string;
    taxCountry: string;
    netCents: number;
    vatCents: number;
    breakdown: TaxBreakdownView[];
  } | null;
  /** Endbetrag; null, solange keine Versandart gewaehlt ist. */
  totalCents: number | null;
  /**
   * Differenz zwischen Endbetrag und (Zwischensumme - Rabatt + Versand):
   * > 0 = Steuer kommt hinzu (Nettopreise), < 0 = enthaltene Steuer entfaellt (Reverse Charge), 0 = Preise sind Endpreise.
   */
  vatAdjustmentCents: number;
};

export function toQuoteView(quote: CheckoutQuote): QuoteView {
  const shippingCents = quote.selectedShipping?.priceCents ?? null;
  const listTotal = quote.cart.subtotalCents - quote.cart.discountCents + (shippingCents ?? 0);
  return {
    lines: quote.cart.lines.map((line) => ({
      variantId: line.variantId,
      productSlug: line.productSlug,
      name: line.name,
      variantTitle: line.variantTitle,
      imageUrl: line.imageUrl,
      quantity: line.quantity,
      unitPriceCents: line.unitPriceCents,
      lineTotalCents: line.lineTotalCents,
      available: line.available,
    })),
    itemCount: quote.cart.itemCount,
    hasUnavailable: quote.cart.lines.some((line) => !line.available),
    subtotalCents: quote.cart.subtotalCents,
    discountCode: quote.cart.discountCode,
    discountCents: quote.cart.discountCents,
    shippingOptions: quote.shippingOptions.map((option) => ({
      rateId: option.rateId,
      name: option.name,
      priceCents: option.priceCents,
      deliveryDaysMin: option.deliveryDaysMin,
      deliveryDaysMax: option.deliveryDaysMax,
    })),
    selectedShippingRateId: quote.selectedShipping?.rateId ?? null,
    shippingCents,
    tax: quote.tax
      ? {
          regime: quote.tax.regime,
          treatment: quote.tax.treatment,
          taxCountry: quote.tax.taxCountry,
          netCents: quote.tax.netCents,
          vatCents: quote.tax.vatCents,
          breakdown: quote.tax.breakdown.map((line) => ({
            rateBp: line.rateBp,
            netCents: line.netCents,
            vatCents: line.vatCents,
            grossCents: line.grossCents,
          })),
        }
      : null,
    totalCents: quote.totalCents,
    vatAdjustmentCents: quote.tax && quote.selectedShipping ? quote.tax.grossCents - listTotal : 0,
  };
}

/**
 * Art des Steuerhinweises:
 * - "vat": Umsatzsteuer ist ausgewiesen (domestic, oss, forfettario_oss ...) -> Betraege je Satz zeigen.
 * - "reverse_charge": Steuerschuldnerschaft des Leistungsempfaengers, Betrag netto.
 * - "no_vat": regime forfettario, kein Steuerausweis.
 */
export type TaxNoteKind = "vat" | "reverse_charge" | "no_vat";

export function taxNoteKind(treatment: string): TaxNoteKind {
  if (treatment === "reverse_charge") return "reverse_charge";
  if (treatment === "forfettario_no_vat") return "no_vat";
  return "vat";
}

/** true, wenn die Umsatzsteuer eines anderen Landes als Italien angewendet wurde (OSS). */
export function isDestinationVat(treatment: string): boolean {
  return treatment === "oss" || treatment === "forfettario_oss";
}

/** Nur Saetze mit tatsaechlich ausgewiesener Steuer, aufsteigend nach Satz. */
export function vatLines(breakdown: readonly TaxBreakdownView[]): TaxBreakdownView[] {
  return breakdown.filter((line) => line.vatCents > 0).sort((a, b) => a.rateBp - b.rateBp);
}

export type OrderTotals = {
  /** Summe der Positionen (nach Rabatt), so wie berechnet. */
  itemsCents: number;
  /** Versand, so wie berechnet (Endbetrag minus Positionen). */
  shippingCents: number;
  totalCents: number;
  refundedCents: number;
  hasDiscount: boolean;
};

export function orderTotals(order: Pick<OrderView, "items" | "totalCents" | "refundedCents" | "discountNetCents">): OrderTotals {
  const itemsCents = order.items.reduce((sum, item) => sum + item.grossCents, 0);
  return {
    itemsCents,
    shippingCents: Math.max(0, order.totalCents - itemsCents),
    totalCents: order.totalCents,
    refundedCents: order.refundedCents,
    hasDiscount: order.discountNetCents > 0,
  };
}

/** Schritte der Fortschrittsanzeige auf der Bestellseite. */
export const ORDER_PROGRESS_STEPS = ["placed", "paid", "processing", "shipped", "delivered"] as const;
export type OrderProgressStep = (typeof ORDER_PROGRESS_STEPS)[number];

/**
 * Anzahl abgeschlossener Schritte (0..5) fuer einen Bestellstatus; null = Bestellung ist nicht mehr
 * im regulaeren Ablauf (storniert, erstattet) und bekommt statt des Fortschritts einen Hinweis.
 */
export function completedProgressSteps(status: string, hasShipment = false): number | null {
  switch (status) {
    case "pending_payment":
      return 1;
    case "paid":
      return 2;
    case "processing":
      return 3;
    case "shipped":
      return 4;
    case "delivered":
      return 5;
    case "partially_refunded":
      // Teilerstattung aendert den Lieferstand nicht; bezahlt ist die Bestellung in jedem Fall.
      return hasShipment ? 4 : 2;
    default:
      return null;
  }
}

/** Nur http(s)-Adressen werden als Link ausgegeben (Sendungsverfolgung stammt vom Lieferanten). */
export function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** Bildquellen, die next/image laut next.config.ts laden darf (https oder lokaler Pfad). */
export function safeImageSrc(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}
