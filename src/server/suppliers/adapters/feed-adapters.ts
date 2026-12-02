import "server-only";
import { DomainError } from "@/server/contracts";
import { mapParsedFeed, parseFeedText, type FeedFormat } from "../feed/parse";
import { fetchFeedText } from "../net/safe-fetch";
import { authHeadersFromCredentials } from "../shared";
import { unsupported, type CatalogResult, type SupplierAdapter, type SupplierContext } from "./types";

async function fetchMappedFeed(ctx: SupplierContext, format: FeedFormat): Promise<CatalogResult> {
  const { supplier } = ctx;
  if (!supplier.feedUrl) throw new DomainError("feed_url_missing", `Lieferant ${supplier.code}: keine Feed-URL hinterlegt`);
  if (!supplier.feedMapping) throw new DomainError("feed_mapping_missing", `Lieferant ${supplier.code}: keine Feldzuordnung hinterlegt`);
  const { text } = await fetchFeedText(supplier.feedUrl, { headers: authHeadersFromCredentials(ctx.credentials) });
  return mapParsedFeed(parseFeedText(text, format, supplier.feedMapping), supplier.feedMapping);
}

function feedAdapter(key: "csv_feed" | "xml_feed", format: FeedFormat): SupplierAdapter {
  return {
    key,
    capabilities: { catalog: true, orders: false, tracking: false },
    fetchCatalog: (ctx) => fetchMappedFeed(ctx, format),
    submitOrder: async () => {
      throw unsupported(key, "die Bestelluebermittlung");
    },
    fetchTracking: async () => {
      throw unsupported(key, "den Abruf von Sendungsdaten");
    },
  };
}

/** Katalog/Bestand aus einer CSV-Datei per URL. */
export const csvFeedAdapter = feedAdapter("csv_feed", "csv");
/** Katalog/Bestand aus einer XML-Datei per URL. */
export const xmlFeedAdapter = feedAdapter("xml_feed", "xml");
