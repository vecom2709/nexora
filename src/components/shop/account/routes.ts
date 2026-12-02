import { SHOP_ROUTES } from "@/lib/ui/routes";

/**
 * Pfade der Anmeldung und des Kundenkontos OHNE Sprachpraefix (Link aus "@/i18n/navigation" ergaenzt die Sprache).
 * Ergaenzt SHOP_ROUTES um die Unterseiten dieses Bereichs.
 */
export const ACCOUNT_ROUTES = {
  login: "/login",
  register: "/register",
  forgot: "/account/forgot",
  reset: "/account/reset",
  verify: "/account/verify",
  overview: SHOP_ROUTES.account,
  orders: "/account/orders",
  order: (id: string) => `/account/orders/${encodeURIComponent(id)}`,
  invoice: (orderId: string, invoiceId: string) =>
    `/account/orders/${encodeURIComponent(orderId)}/invoice/${encodeURIComponent(invoiceId)}`,
  addresses: "/account/addresses",
  addressNew: "/account/addresses/new",
  address: (id: string) => `/account/addresses/${encodeURIComponent(id)}`,
  profile: "/account/profile",
  security: "/account/security",
  privacy: "/account/privacy",
  privacyExport: "/account/privacy/export",
  returns: "/account/returns",
  returnNew: (orderId?: string) => (orderId ? `/account/returns/new?order=${encodeURIComponent(orderId)}` : "/account/returns/new"),
  support: "/account/support",
  supportNew: (opts: { orderId?: string; type?: string } = {}) => {
    const params = new URLSearchParams();
    if (opts.orderId) params.set("order", opts.orderId);
    if (opts.type) params.set("type", opts.type);
    const query = params.toString();
    return query ? `/account/support/new?${query}` : "/account/support/new";
  },
  supportTicket: (id: string) => `/account/support/${encodeURIComponent(id)}`,
  wishlist: "/account/wishlist",
  reviews: "/account/reviews",
  /** Oeffentliche Seiten des Kundenservice (auch fuer Gaeste). */
  guestSupport: "/support",
  guestTicket: (number: string, token: string) => `/support/ticket?number=${encodeURIComponent(number)}&token=${encodeURIComponent(token)}`,
  guestReturns: "/returns",
  /** Abmelden: POST-Formular (Route Handler, ohne Sprachpraefix). */
  logout: "/api/auth/logout",
} as const;
