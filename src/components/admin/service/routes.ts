/** Pfade der Verwaltung fuer Kundenservice, Retouren, FAQ und Kunden. */
export const SERVICE_ADMIN_ROUTES = {
  inbox: "/admin/service",
  ticket: (id: string) => `/admin/service/${encodeURIComponent(id)}`,
  faq: "/admin/service/faq",
  faqEdit: (id: string) => `/admin/service/faq/${encodeURIComponent(id)}`,
  returns: "/admin/returns",
  returnDetail: (id: string) => `/admin/returns/${encodeURIComponent(id)}`,
  customers: "/admin/customers",
  customer: (id: string) => `/admin/customers/${encodeURIComponent(id)}`,
  order: (id: string) => `/admin/orders/${encodeURIComponent(id)}`,
} as const;

/** Link mit Suchparametern; leere Werte entfallen. */
export function hrefWith(path: string, params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

export function firstValue(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export function pageParam(value: string | string[] | undefined): number {
  const n = Number(firstValue(value) || "1");
  return Number.isInteger(n) && n > 0 ? Math.min(n, 10_000) : 1;
}
