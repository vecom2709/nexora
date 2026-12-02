import "server-only";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { categoryTranslations, productImages, products, productTranslations, shippingRates, variants } from "@/db/schema";
import type { Locale } from "@/lib/countries";
import { vatOnNet } from "@/lib/money";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import type { MarketingModule, VatClass } from "@/server/contracts";
import { getSettings, type ShopSettings } from "@/server/settings";
import { calculateTax } from "@/server/tax";
import { SHOP_HIDDEN_APPROVAL_STATES } from "@/server/catalog/visibility";
import { appOrigin, shopUrl } from "./urls";

/**
 * Google-Merchant-Produktfeed (RSS 2.0 mit g:-Namensraum, https://support.google.com/merchants/answer/7052112).
 *
 * Aufgenommen wird je Variante ein Artikel, aber nur, wenn das Produkt veroeffentlicht (status active),
 * compliance-geprueft (complianceStatus ok), freigegeben (approvalState nicht pending/rejected – dieselbe Regel wie
 * isShopVisible, sonst wuerde ein im Shop verborgenes Produkt beworben) und kaufbar ist (Variante aktiv, Bestand > 0, Preis > 0), eine
 * Uebersetzung in der Feedsprache, eine Beschreibung und ein Bild hat. Verkaufsstopp (Not-Aus "sales") =
 * leerer Feed. Fehlt eine GTIN, wird identifier_exists=no gesetzt (eine MPN fuehrt der Katalog nicht).
 *
 * Preise: inkl. Umsatzsteuer. Bei "Preise inkl. USt" (Standard) ist der Shoppreis der Endpreis; sonst wird die
 * Steuer des Ziellandes ueber das Steuermodul aufgeschlagen (forfettario: keine USt).
 *
 * Streichpreise (g:sale_price mit hoeherem g:price) werden NICHT uebertragen: Nach der Omnibus-Richtlinie
 * (EU 2019/2161, Art. 6a Preisangaben-RL / Art. 17-bis Codice del Consumo) muss der Vorpreis der niedrigste Preis der
 * letzten 30 Tage sein. Solange der Katalog keine Preishistorie fuehrt, ist dieser Wert unbekannt.
 */

/** Zielland/-laender je Feedsprache (nur solche, in die laut Einstellungen geliefert wird). Erstes = Preisland. */
export const FEED_TARGET_COUNTRIES: Record<Locale, readonly string[]> = {
  it: ["IT"],
  de: ["DE", "AT"],
  en: ["IE", "MT"],
  fr: ["FR", "BE", "LU"],
  es: ["ES"],
};

export const FEED_CONTENT_TYPE = "application/xml; charset=utf-8";
const MAX_TITLE = 150;
const MAX_DESCRIPTION = 5000;
const MAX_ADDITIONAL_IMAGES = 10;

/** Gruende, aus denen ein Produkt bzw. eine Variante nicht im Feed steht (Codes, uebersetzt in der Verwaltung). */
export type FeedSkipReason =
  | "not_published"
  | "compliance_not_ok"
  | "not_approved"
  | "sales_paused"
  | "missing_translation"
  | "missing_description"
  | "missing_image"
  | "no_variants"
  | "variant_inactive"
  | "out_of_stock"
  | "backorder_only"
  | "invalid_price"
  | "vat_rate_missing";

/** Hinweise ohne Ausschluss. */
export type FeedWarning = "no_gtin" | "invalid_gtin" | "no_brand" | "no_shipping_rate" | "no_category" | "no_target_country";

export type FeedProductCheck = {
  productId: string;
  slug: string;
  name: string | null;
  included: boolean;
  /** Anzahl Varianten im Feed. */
  itemCount: number;
  reasons: FeedSkipReason[];
  warnings: FeedWarning[];
};

export type FeedBuildResult = {
  locale: Locale;
  body: string;
  itemCount: number;
  /** Zielland der Preise; null = keines der Ziellaender wird beliefert. */
  priceCountry: string | null;
  shippingCountries: string[];
  checks: FeedProductCheck[];
};

/* ------------------------------------------------------------------ */
/* Hilfsfunktionen (rein)                                              */
/* ------------------------------------------------------------------ */

/** XML-Escaping inkl. Entfernen von in XML 1.0 unzulaessigen Steuerzeichen. */
export function xmlEscape(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Klartext aus einer (evtl. HTML-/Markdown-) Beschreibung. */
export function plainText(value: string): string {
  return value
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

/** GTIN-8/12/13/14 mit gueltiger Pruefziffer (GS1-Modulo-10). */
export function isValidGtin(value: string): boolean {
  const digits = value.replace(/[\s-]/g, "");
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(digits)) return false;
  if (/^0+$/.test(digits)) return false;
  const nums = [...digits].map(Number);
  const check = nums.pop() ?? -1;
  let sum = 0;
  nums.reverse().forEach((n, i) => {
    sum += n * (i % 2 === 0 ? 3 : 1);
  });
  return (10 - (sum % 10)) % 10 === check;
}

/** "12.90 EUR" (Punkt als Dezimaltrenner, wie von Google verlangt). */
export function feedPrice(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")} EUR`;
}

/** Absolute http(s)-URL eines Bildes; relative Pfade werden auf APP_URL bezogen. */
export function absoluteImageUrl(url: string): string | null {
  try {
    const parsed = new URL(url, appOrigin());
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

type ShippingRateRow = typeof shippingRates.$inferSelect;

/** Guenstigster aktiver Tarif fuer Land und Gewicht; null = kein Tarif. Kostenlos ab freeAboveCents (Artikelpreis). */
export function cheapestShipping(rates: ShippingRateRow[], country: string, weightGrams: number, itemPriceCents: number): { name: string; priceCents: number } | null {
  let best: { name: string; priceCents: number } | null = null;
  for (const rate of rates) {
    if (!rate.active || !rate.countries.includes(country)) continue;
    if (weightGrams < rate.minWeightGrams) continue;
    if (rate.maxWeightGrams !== null && weightGrams > rate.maxWeightGrams) continue;
    const price = rate.freeAboveCents !== null && itemPriceCents >= rate.freeAboveCents ? 0 : rate.priceCents;
    if (!best || price < best.priceCents) best = { name: rate.name, priceCents: price };
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Aufbau                                                              */
/* ------------------------------------------------------------------ */

/** Steuersatz (Bp) je Umsatzsteuerklasse, falls Preise netto gepflegt sind; 0 bei forfettario bzw. Preisen inkl. USt. */
async function vatRates(settings: ShopSettings, country: string | null): Promise<Map<VatClass, number | null>> {
  const classes: VatClass[] = ["standard", "reduced", "super_reduced", "zero"];
  const out = new Map<VatClass, number | null>();
  if (settings.tax.pricesIncludeVat || settings.tax.regime === "forfettario" || !country) {
    for (const c of classes) out.set(c, 0);
    return out;
  }
  for (const vatClass of classes) {
    try {
      const result = await calculateTax({ lines: [{ ref: "feed", vatClass, amountCents: 10_000 }], shipToCountry: country, customerType: "b2c" });
      out.set(vatClass, result.lines[0]?.rateBp ?? null);
    } catch {
      out.set(vatClass, null);
    }
  }
  return out;
}

function tag(name: string, value: string): string {
  return `<${name}>${xmlEscape(value)}</${name}>`;
}

/** Baut den Feed und das Pruefergebnis je Produkt (fuer die Verwaltung). */
export async function buildMerchantFeed(locale: Locale): Promise<FeedBuildResult> {
  const settings = await getSettings();
  const db = await getDb();
  const salesPaused = settings.control.killSwitches.sales;
  const targetCountries = FEED_TARGET_COUNTRIES[locale].filter((c) => settings.shop.shipToCountries.includes(c));
  const priceCountry = targetCountries[0] ?? null;
  const rates = await vatRates(settings, priceCountry);

  const productRows = await db
    .select({
      id: products.id,
      slug: products.slug,
      status: products.status,
      brand: products.brand,
      vatClass: products.vatClass,
      categoryId: products.categoryId,
      complianceStatus: products.complianceStatus,
      approvalState: products.approvalState,
    })
    .from(products)
    .where(ne(products.status, "archived"))
    .orderBy(asc(products.createdAt), asc(products.id));
  const ids = productRows.map((p) => p.id);

  const [translations, images, variantRows, categoryNames, shipping] = ids.length
    ? await Promise.all([
        db.select().from(productTranslations).where(and(inArray(productTranslations.productId, ids), eq(productTranslations.locale, locale))),
        db.select().from(productImages).where(inArray(productImages.productId, ids)).orderBy(asc(productImages.position), asc(productImages.id)),
        db.select().from(variants).where(inArray(variants.productId, ids)).orderBy(asc(variants.position), asc(variants.sku)),
        db.select().from(categoryTranslations).where(eq(categoryTranslations.locale, locale)),
        db.select().from(shippingRates).where(eq(shippingRates.active, true)),
      ])
    : [[], [], [], [], []];

  const items: string[] = [];
  const checks: FeedProductCheck[] = [];

  for (const product of productRows) {
    const translation = translations.find((t) => t.productId === product.id);
    const reasons = new Set<FeedSkipReason>();
    const warnings = new Set<FeedWarning>();
    if (product.status !== "active") reasons.add("not_published");
    if (product.complianceStatus !== "ok") reasons.add("compliance_not_ok");
    if ((SHOP_HIDDEN_APPROVAL_STATES as readonly string[]).includes(product.approvalState)) reasons.add("not_approved");
    if (salesPaused) reasons.add("sales_paused");
    if (!translation) reasons.add("missing_translation");
    const description = translation ? plainText(translation.description) : "";
    if (translation && description === "") reasons.add("missing_description");
    const productImageUrls = images
      .filter((img) => img.productId === product.id)
      .map((img) => absoluteImageUrl(img.url))
      .filter((url): url is string => url !== null);
    if (productImageUrls.length === 0) reasons.add("missing_image");
    const productVariants = variantRows.filter((v) => v.productId === product.id);
    if (productVariants.length === 0) reasons.add("no_variants");
    const vatRate = rates.get(product.vatClass) ?? null;
    if (vatRate === null) reasons.add("vat_rate_missing");
    if (!product.brand?.trim()) warnings.add("no_brand");
    const categoryName = product.categoryId ? (categoryNames.find((c) => c.categoryId === product.categoryId)?.name ?? null) : null;
    if (!categoryName) warnings.add("no_category");
    if (!priceCountry) warnings.add("no_target_country");

    let itemCount = 0;
    const productBlocked = reasons.size > 0;
    const variantReasons = new Set<FeedSkipReason>();
    for (const variant of productVariants) {
      if (!variant.active) {
        variantReasons.add("variant_inactive");
        continue;
      }
      if (variant.priceCents <= 0) {
        variantReasons.add("invalid_price");
        continue;
      }
      if (variant.stock <= 0) {
        // Google verlangt fuer "backorder" ein Lieferdatum, das der Katalog nicht kennt – deshalb nicht im Feed.
        variantReasons.add(variant.allowBackorder ? "backorder_only" : "out_of_stock");
        continue;
      }
      const gtin = variant.ean?.trim() ?? "";
      const gtinValid = gtin !== "" && isValidGtin(gtin);
      if (gtin === "") warnings.add("no_gtin");
      else if (!gtinValid) warnings.add("invalid_gtin");
      if (productBlocked || !translation || vatRate === null) continue;

      const gross = (cents: number) => cents + vatOnNet(cents, vatRate);
      const priceCents = gross(variant.priceCents);
      const title = truncate(variant.title ? `${translation.name} – ${variant.title}` : translation.name, MAX_TITLE);
      const shippingParts: string[] = [];
      for (const country of targetCountries) {
        const rate = cheapestShipping(shipping, country, variant.weightGrams, variant.priceCents);
        if (!rate) continue;
        const shippingPrice = gross(rate.priceCents);
        shippingParts.push(`<g:shipping>${tag("g:country", country)}${tag("g:service", rate.name)}${tag("g:price", feedPrice(shippingPrice))}</g:shipping>`);
      }
      if (targetCountries.length > 0 && shippingParts.length === 0) warnings.add("no_shipping_rate");

      const parts = [
        tag("g:id", variant.sku),
        ...(productVariants.length > 1 ? [tag("g:item_group_id", product.id)] : []),
        tag("title", title),
        tag("description", truncate(description, MAX_DESCRIPTION)),
        tag("link", shopUrl(locale, SHOP_ROUTES.product(product.slug))),
        tag("g:image_link", productImageUrls[0] ?? ""),
        ...productImageUrls.slice(1, 1 + MAX_ADDITIONAL_IMAGES).map((url) => tag("g:additional_image_link", url)),
        tag("g:availability", "in_stock"),
        // Nur der aktuelle Preis: ein Streichpreis ohne belegten 30-Tage-Tiefstpreis waere unzulaessig (Omnibus).
        tag("g:price", feedPrice(priceCents)),
        ...(product.brand?.trim() ? [tag("g:brand", product.brand.trim().slice(0, 70))] : []),
        ...(gtinValid ? [tag("g:gtin", gtin.replace(/[\s-]/g, ""))] : [tag("g:identifier_exists", "no")]),
        ...(categoryName ? [tag("g:product_type", categoryName)] : []),
        ...shippingParts,
        ...(variant.weightGrams > 0 ? [tag("g:shipping_weight", `${variant.weightGrams} g`)] : []),
      ];
      items.push(`<item>${parts.join("")}</item>`);
      itemCount += 1;
    }
    if (!productBlocked && itemCount === 0) for (const r of variantReasons) reasons.add(r);
    checks.push({
      productId: product.id,
      slug: product.slug,
      name: translation?.name ?? null,
      included: itemCount > 0,
      itemCount,
      reasons: [...reasons],
      warnings: [...warnings],
    });
  }

  const shopName = settings.shop.name;
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">',
    "<channel>",
    tag("title", `${shopName} (${locale})`),
    tag("link", shopUrl(locale, "/")),
    tag("description", settings.shop.tagline || shopName),
    ...items,
    "</channel>",
    "</rss>",
    "",
  ].join("\n");

  return { locale, body, itemCount: items.length, priceCountry, shippingCountries: targetCountries, checks };
}

export const merchantFeed: MarketingModule["merchantFeed"] = async (locale) => {
  const result = await buildMerchantFeed(locale);
  return {
    contentType: FEED_CONTENT_TYPE,
    body: result.body,
    itemCount: result.itemCount,
    skipped: result.checks.filter((c) => !c.included).map((c) => ({ productId: c.productId, reasons: c.reasons })),
  };
};
