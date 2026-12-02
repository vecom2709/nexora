import { DomainError } from "@/server/contracts";
import type { Locale } from "@/lib/countries";

/** Stripe: Mindestbetrag einer EUR-Zahlung und Obergrenze der Positionen je Session. */
export const STRIPE_MIN_AMOUNT_CENTS = 50;
export const STRIPE_MAX_LINE_ITEMS = 100;
const STRIPE_MAX_NAME_LENGTH = 250;

export type CheckoutLineSource = {
  name: string;
  variantTitle: string;
  quantity: number;
  /** Stueckpreis brutto laut Bestellposition. */
  unitGrossCents: number;
  /** Positionssumme brutto NACH Rabatt. */
  grossCents: number;
};

export type CheckoutOrderSource = {
  totalCents: number;
  shippingNetCents: number;
  taxCents: number;
  shippingMethodName: string | null;
  locale: Locale;
  items: CheckoutLineSource[];
};

export type CheckoutLine = { name: string; unitAmountCents: number; quantity: number };

const SHIPPING_LABEL: Record<Locale, string> = {
  it: "Spedizione",
  de: "Versand",
  en: "Shipping",
  fr: "Livraison",
  es: "Envío",
};

function clip(name: string): string {
  return name.length > STRIPE_MAX_NAME_LENGTH ? `${name.slice(0, STRIPE_MAX_NAME_LENGTH - 1)}…` : name;
}

function mismatch(message: string, details: Record<string, unknown>): DomainError {
  return new DomainError("total_mismatch", message, details);
}

export function sumLines(lines: CheckoutLine[]): number {
  return lines.reduce((sum, l) => sum + l.unitAmountCents * l.quantity, 0);
}

/**
 * Bildet die Stripe-Positionen so, dass ihre Summe exakt order.totalCents ergibt.
 *
 * - Artikel: rabattierte Positionssumme (grossCents). Ist sie durch die Menge teilbar, wird
 *   Stueckpreis x Menge uebergeben; sonst Menge 1 mit Gesamtbetrag und Namenszusatz "N x".
 * - Versand: eigene Position = totalCents - Summe der Artikel. Der Wert muss zum gespeicherten
 *   Versand passen (netto <= brutto <= netto + gesamte Steuer), sonst total_mismatch.
 * - Keine Ausgleichsposition.
 */
export function buildCheckoutLines(order: CheckoutOrderSource): CheckoutLine[] {
  const details = { totalCents: order.totalCents };
  if (!Number.isSafeInteger(order.totalCents) || order.totalCents <= 0) {
    throw mismatch("Bestellsumme ist nicht positiv.", details);
  }
  if (order.items.length === 0) throw mismatch("Bestellung ohne Positionen.", details);

  const lines: CheckoutLine[] = [];
  for (const item of order.items) {
    if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
      throw mismatch("Position mit ungueltiger Menge.", { ...details, quantity: item.quantity });
    }
    if (!Number.isSafeInteger(item.grossCents) || item.grossCents < 0) {
      throw mismatch("Position mit ungueltigem Bruttobetrag.", { ...details, grossCents: item.grossCents });
    }
    const baseName = item.variantTitle.trim() === "" ? item.name : `${item.name} - ${item.variantTitle.trim()}`;
    if (item.unitGrossCents >= 0 && item.unitGrossCents * item.quantity === item.grossCents) {
      lines.push({ name: clip(baseName), unitAmountCents: item.unitGrossCents, quantity: item.quantity });
    } else if (item.grossCents % item.quantity === 0) {
      // Rabattierter, aber glatt teilbarer Betrag.
      lines.push({ name: clip(baseName), unitAmountCents: item.grossCents / item.quantity, quantity: item.quantity });
    } else {
      lines.push({ name: clip(`${item.quantity} x ${baseName}`), unitAmountCents: item.grossCents, quantity: 1 });
    }
  }

  const itemsGross = sumLines(lines);
  const shippingGross = order.totalCents - itemsGross;
  const shippingDetails = { ...details, itemsGrossCents: itemsGross, shippingGrossCents: shippingGross, shippingNetCents: order.shippingNetCents };
  if (shippingGross < 0) {
    throw mismatch("Summe der Positionen uebersteigt die Bestellsumme.", shippingDetails);
  }
  if (order.shippingNetCents <= 0) {
    if (shippingGross !== 0) throw mismatch("Positionen ergeben nicht die Bestellsumme (kein Versand berechnet).", shippingDetails);
  } else {
    const maxShippingGross = order.shippingNetCents + Math.max(order.taxCents, 0);
    if (shippingGross < order.shippingNetCents || shippingGross > maxShippingGross) {
      throw mismatch("Restbetrag passt nicht zum gespeicherten Versand.", shippingDetails);
    }
    const label = SHIPPING_LABEL[order.locale];
    const method = order.shippingMethodName?.trim() ?? "";
    lines.push({ name: clip(method === "" ? label : `${label}: ${method}`), unitAmountCents: shippingGross, quantity: 1 });
  }

  if (sumLines(lines) !== order.totalCents) {
    throw mismatch("Positionen ergeben nicht die Bestellsumme.", { ...details, linesCents: sumLines(lines) });
  }
  if (order.totalCents < STRIPE_MIN_AMOUNT_CENTS) {
    throw new DomainError("amount_too_small", "Betrag liegt unter dem Stripe-Mindestbetrag von 0,50 EUR.", details);
  }
  if (lines.length > STRIPE_MAX_LINE_ITEMS) {
    throw new DomainError("too_many_line_items", "Stripe Checkout erlaubt hoechstens 100 Positionen.", { count: lines.length });
  }
  return lines;
}

/**
 * Ablaufzeitpunkt der Session (Unix-Sekunden): Bestellzeit + Timeout, begrenzt auf das
 * Stripe-Fenster (mindestens 30 Minuten, hoechstens 24 Stunden ab jetzt) mit einer Minute Puffer
 * gegen Uhrabweichungen. Auf volle Minuten gerundet, damit Wiederholungen denselben Wert liefern.
 */
export function computeExpiresAt(orderCreatedAt: Date, timeoutMinutes: number, now: Date = new Date()): number {
  const nowSec = Math.floor(now.getTime() / 1000);
  const wanted = Math.floor(orderCreatedAt.getTime() / 1000) + timeoutMinutes * 60;
  const min = nowSec + 31 * 60;
  const max = nowSec + 24 * 60 * 60 - 60;
  const clamped = Math.min(Math.max(wanted, min), max);
  return Math.ceil(clamped / 60) * 60 > max ? Math.floor(clamped / 60) * 60 : Math.ceil(clamped / 60) * 60;
}
