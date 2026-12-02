import { DEFAULT_LOCALE, type Locale } from "@/lib/countries";
import { loadNamespaces, type MessageTree, type Messages } from "./namespaces";

/** Tiefes Zusammenfuehren: Werte aus `override` gewinnen, fehlende Schluessel kommen aus `base`. */
export function mergeMessages(base: MessageTree, override: MessageTree): MessageTree {
  const out: MessageTree = { ...base };
  for (const [key, value] of Object.entries(override)) {
    const existing = out[key];
    if (typeof value === "object" && typeof existing === "object") {
      out[key] = mergeMessages(existing, value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Texte einer Sprache, namensraumweise zusammengefuehrt. Fehlt in einer Sprache ein Schluessel,
 * greift der Text der Standardsprache (Italienisch) statt einer Fehlermeldung.
 */
export async function loadMessages(locale: Locale): Promise<Messages> {
  const own = await loadNamespaces(locale);
  if (locale === DEFAULT_LOCALE) return own;
  const fallback = await loadNamespaces(DEFAULT_LOCALE);
  return mergeMessages(fallback, own) as Messages;
}

/** Einzelnen Text per Punktpfad lesen ("errors.notFound.title") - fuer Stellen ohne next-intl-Kontext. Ohne Treffer: der Pfad. */
export function messageAt(tree: MessageTree, path: string): string {
  let node: string | MessageTree | undefined = tree;
  for (const part of path.split(".")) {
    if (typeof node !== "object") return path;
    node = node[part];
  }
  return typeof node === "string" ? node : path;
}
