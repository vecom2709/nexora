import { z } from "zod";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/countries";
import { merchantFeed } from "@/server/marketing";

/**
 * Google-Merchant-Produktfeed je Sprache: /feeds/google/<locale>.xml (it, de, en, fr, es).
 *
 * Oeffentlich und ohne Anmeldung – wie die Sitemap: Das Merchant Center des Betreibers ruft die URL ab
 * ("geplanter Abruf"). Der Feed enthaelt nur oeffentliche Katalogdaten (Name, Beschreibung, Preis, Bild,
 * Verfuegbarkeit). Eine Verknuepfung mit dem Merchant Center richtet der Betreiber selbst ein; der Shop
 * laedt nichts hoch. Ergebnis wird je Sprache 10 Minuten im Speicher gehalten (Schutz vor Dauerabrufen).
 */

export const dynamic = "force-dynamic";

const CACHE_MS = 10 * 60 * 1000;
const feedParam = z.string().regex(/^[a-z]{2}\.xml$/).transform((value) => value.slice(0, 2)).pipe(z.enum(SUPPORTED_LOCALES));

const g = globalThis as unknown as { __nexoraFeedCache?: Map<Locale, { at: number; body: string; contentType: string }> };
const cache = (g.__nexoraFeedCache ??= new Map());

export async function GET(_request: Request, { params }: { params: Promise<{ feed: string }> }): Promise<Response> {
  const parsed = feedParam.safeParse((await params).feed);
  if (!parsed.success) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  const locale = parsed.data;
  const headers = (contentType: string) => ({
    "content-type": contentType,
    "cache-control": "public, max-age=600",
    "x-robots-tag": "noindex",
  });

  const cached = cache.get(locale);
  if (cached && Date.now() - cached.at < CACHE_MS) return new Response(cached.body, { status: 200, headers: headers(cached.contentType) });

  try {
    const feed = await merchantFeed(locale);
    cache.set(locale, { at: Date.now(), body: feed.body, contentType: feed.contentType });
    return new Response(feed.body, { status: 200, headers: headers(feed.contentType) });
  } catch (err) {
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: "error", msg: "merchant_feed_failed", locale, error: err instanceof Error ? err.message : String(err) }));
    return new Response("Feed temporarily unavailable", { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "retry-after": "300" } });
  }
}
