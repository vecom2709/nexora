import type { MetadataRoute } from "next";
import { localizedPath } from "@/i18n/alternates";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "@/lib/countries";
import { env } from "@/lib/env";
import { SHOP_ROUTES } from "@/lib/ui/routes";
import { listBestsellers, listCategories, listProducts, MAX_PAGE_SIZE } from "@/server/catalog";

/** Immer aus der Datenbank: neue Produkte und Kategorien erscheinen ohne neuen Build. */
export const dynamic = "force-dynamic";

/** Eine Sitemap-Datei fasst hoechstens 50.000 Adressen; jeder Pfad erscheint einmal je Sprache. */
const MAX_PATHS = Math.floor(50_000 / SUPPORTED_LOCALES.length);

function origin(): string {
  try {
    return new URL(env().APP_URL).origin;
  } catch {
    return "http://localhost:3000";
  }
}

type PathEntry = { path: string; changeFrequency: "daily" | "weekly" | "monthly"; priority: number };

/** Ein Eintrag je Sprache, jeweils mit hreflang-Verweisen auf alle Sprachfassungen. */
function entriesFor(base: string, { path, changeFrequency, priority }: PathEntry): MetadataRoute.Sitemap {
  const languages: Record<string, string> = {};
  for (const locale of SUPPORTED_LOCALES) languages[locale] = `${base}${localizedPath(path, locale)}`;
  languages["x-default"] = `${base}${localizedPath(path, DEFAULT_LOCALE)}`;
  return SUPPORTED_LOCALES.map((locale) => ({
    url: `${base}${localizedPath(path, locale)}`,
    changeFrequency,
    priority,
    alternates: { languages },
  }));
}

/** Alle aktiven Kategorien und Produkte. Die Slugs sind sprachunabhaengig, daher genuegt eine Sprache zum Auflisten. */
async function catalogPaths(): Promise<PathEntry[]> {
  const paths: PathEntry[] = [];
  // Listenseiten nur, wenn es echte Inhalte gibt (Bestseller-Seite ohne Verkaeufe antwortet mit 404).
  const [bestsellers, offers] = await Promise.all([listBestsellers({ locale: DEFAULT_LOCALE, limit: 1 }), listProducts({ locale: DEFAULT_LOCALE, onSale: true, pageSize: 1 })]);
  if (bestsellers.length > 0) paths.push({ path: SHOP_ROUTES.bestsellers, changeFrequency: "daily", priority: 0.6 });
  if (offers.total > 0) paths.push({ path: SHOP_ROUTES.offers, changeFrequency: "daily", priority: 0.6 });
  const categories = await listCategories(DEFAULT_LOCALE);
  for (const category of categories) {
    paths.push({ path: SHOP_ROUTES.category(category.slug), changeFrequency: "weekly", priority: 0.7 });
  }
  for (let page = 1; paths.length < MAX_PATHS; page++) {
    const result = await listProducts({ locale: DEFAULT_LOCALE, sort: "newest", page, pageSize: MAX_PAGE_SIZE });
    for (const product of result.items) {
      paths.push({ path: SHOP_ROUTES.product(product.slug), changeFrequency: "daily", priority: 0.8 });
    }
    if (result.items.length < result.pageSize || page * result.pageSize >= result.total) break;
  }
  return paths;
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = origin();
  const staticPaths: PathEntry[] = [
    { path: SHOP_ROUTES.home, changeFrequency: "daily", priority: 1 },
    { path: SHOP_ROUTES.returnsInfo, changeFrequency: "monthly", priority: 0.3 },
    ...Object.values(SHOP_ROUTES.legal).map((path): PathEntry => ({ path, changeFrequency: "monthly", priority: 0.3 })),
  ];

  let dynamicPaths: PathEntry[] = [];
  try {
    dynamicPaths = await catalogPaths();
  } catch (error) {
    // Datenbank nicht erreichbar: lieber eine Sitemap ohne Katalog als ein Fehler fuer den Crawler.
    console.error("[sitemap] Katalog konnte nicht geladen werden:", error);
  }

  return [...staticPaths, ...dynamicPaths].slice(0, MAX_PATHS).flatMap((entry) => entriesFor(base, entry));
}
