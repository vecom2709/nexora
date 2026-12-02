import { SUPPORTED_LOCALES } from "@/lib/countries";

/**
 * Pfade des Shops OHNE Sprachpraefix (die Link-Komponente aus "@/i18n/navigation" ergaenzt die Sprache).
 * Layout-Komponenten (Header, Footer) verlinken ausschliesslich ueber diese Konstanten.
 */
export const SHOP_ROUTES = {
  home: "/",
  search: "/search",
  cart: "/cart",
  checkout: "/checkout",
  account: "/account",
  wishlist: "/wishlist",
  compare: "/compare",
  bestsellers: "/bestsellers",
  offers: "/offers",
  returnsInfo: "/returns-info",
  category: (slug: string) => `/category/${encodeURIComponent(slug)}`,
  product: (slug: string) => `/product/${encodeURIComponent(slug)}`,
  /** Bewertung einer zugestellten Bestellposition (Link aus Kundenkonto und E-Mail; Anmeldung erforderlich). */
  review: (slug: string, orderItemId: string) => `/product/${encodeURIComponent(slug)}/review?item=${encodeURIComponent(orderItemId)}`,
  legal: {
    imprint: "/legal/imprint",
    terms: "/legal/terms",
    withdrawal: "/legal/withdrawal",
    privacy: "/legal/privacy",
    shippingPayment: "/legal/shipping-payment",
  },
} as const;

/** Pfade der Verwaltung (einsprachig, ohne Sprachpraefix). */
export const ADMIN_ROUTES = {
  login: "/admin/login",
  dashboard: "/admin",
  orders: "/admin/orders",
  products: "/admin/products",
  categories: "/admin/categories",
  suppliers: "/admin/suppliers",
  purchaseOrders: "/admin/purchase-orders",
  shipping: "/admin/shipping",
  discounts: "/admin/discounts",
  invoices: "/admin/invoices",
  finance: "/admin/finance",
  reports: "/admin/reports",
  expenses: "/admin/expenses",
  automation: "/admin/automation",
  users: "/admin/users",
  auditLog: "/admin/audit-log",
  settings: "/admin/settings",
  /* NEXORA 1.0 */
  customers: "/admin/customers",
  finder: "/admin/finder",
  pricing: "/admin/pricing",
  returns: "/admin/returns",
  service: "/admin/service",
  /** FAQ-Pflege des Kundenservice. */
  faq: "/admin/service/faq",
  reviews: "/admin/reviews",
  stripe: "/admin/stripe",
  bank: "/admin/bank",
  taxes: "/admin/taxes",
  marketing: "/admin/marketing",
  statistics: "/admin/statistics",
  control: "/admin/control",
  security: "/admin/security",
  backups: "/admin/backups",
  errors: "/admin/errors",
  /** Systemstatus (Reiter neben dem Fehlerprotokoll). */
  system: "/admin/errors/system",
  setup: "/admin/setup",
  /** Abmelden: POST-Formular (Route Handler des Auth-Bereichs). */
  logout: "/api/auth/logout",
} as const;

/** Name des Warenkorb-Cookies (Klartext-Token, httpOnly; gesetzt vom Checkout-Bereich). */
export const CART_COOKIE = "cart";
/** Wunschliste von Gaesten: Klartext-Token (httpOnly, 180 Tage); in der Datenbank nur als SHA-256. */
export const WISHLIST_COOKIE = "wishlist";
/** localStorage-Schluessel der Vergleichsliste (hoechstens 4 Produkt-IDs, nur im Browser). */
export const COMPARE_STORAGE_KEY = "nexora.compare";
/** Cookie fuer die gewaehlte Darstellung: "light" | "dark"; fehlt = Systemeinstellung. */
export const THEME_COOKIE = "theme";

/**
 * Persoenliche Seiten des Kundenservice (je Sprache): Ticketansicht per Link und Retourenformular. Die Seiten setzen
 * selbst noindex; der robots-Eintrag ist die zweite Absicherung. robots.txt vergleicht Praefixe: "/returns" allein wuerde
 * auch die oeffentliche Seite "/returns-info" sperren. Deshalb "/returns$" (genau diese Seite, Platzhalter nach RFC 9309
 * bzw. Google/Bing) und "/returns?" (mit Bestellnummer und Token).
 */
const PRIVATE_SERVICE_PATHS = ["/support/ticket", "/returns$", "/returns?"] as const;

/** Pfade, die Suchmaschinen nicht abrufen sollen: Verwaltung, API und alle persoenlichen Bereiche des Shops. */
export function robotsDisallowedPaths(): string[] {
  const perLocale = [SHOP_ROUTES.checkout, SHOP_ROUTES.account, SHOP_ROUTES.cart, SHOP_ROUTES.wishlist, SHOP_ROUTES.compare, ...PRIVATE_SERVICE_PATHS];
  return ["/admin", "/api/", ...SUPPORTED_LOCALES.flatMap((locale) => perLocale.map((path) => `/${locale}${path}`))];
}
