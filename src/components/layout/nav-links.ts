import { SHOP_ROUTES } from "@/lib/ui/routes";

/**
 * Welche Entdecken-Seiten es gerade mit Inhalt gibt (vom Layout ermittelt). Bestseller und Angebote
 * erscheinen nur, wenn tatsaechlich Produkte dahinterstehen - keine leeren oder erfundenen Rubriken.
 */
export type DiscoverAvailability = { bestsellers: boolean; offers: boolean };

export type DiscoverLink = { key: "bestsellers" | "offers"; href: string };

/** Links der Kopfzeile auf Bestseller und Angebote, in fester Reihenfolge, nur fuer vorhandene Inhalte. */
export function discoverLinks(discover: DiscoverAvailability): DiscoverLink[] {
  const links: DiscoverLink[] = [];
  if (discover.bestsellers) links.push({ key: "bestsellers", href: SHOP_ROUTES.bestsellers });
  if (discover.offers) links.push({ key: "offers", href: SHOP_ROUTES.offers });
  return links;
}

/** Hoechstens so viele Eintraege stehen direkt in der Kopfzeile; alle weiteren sind ueber das Menue erreichbar. */
export const MAX_INLINE_NAV_ITEMS = 6;

/** Anzahl der Kategorien, die neben den Entdecken-Links noch in die Kopfzeile passen (mindestens 0). */
export function inlineCategoryCount(total: number, discoverCount: number): number {
  return Math.max(0, Math.min(total, MAX_INLINE_NAV_ITEMS - discoverCount));
}

/** Zaehler auf Symbolen (Warenkorb, Wunschliste): ab 100 gekuerzt, damit die Plakette klein bleibt. */
export function badgeCount(count: number): string {
  return count > 99 ? "99+" : String(Math.max(0, Math.trunc(count)));
}
