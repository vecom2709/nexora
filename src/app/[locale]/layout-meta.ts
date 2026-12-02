import { EU_COUNTRIES } from "@/lib/countries";

/**
 * Schluessel der Seitenbeschreibung (Namensraum "common"). Die EU-weite Lieferaussage steht nur dann in der
 * Beschreibung, wenn settings.shop.shipToCountries tatsaechlich alle EU-Laender enthaelt (gleiche Pruefung wie
 * die Vertrauensleiste der Startseite); sonst eine Beschreibung ohne Lieferaussage.
 */
export function metaDescriptionKey(shipToCountries: readonly string[]): "meta.description" | "meta.descriptionEu" {
  const countries = new Set(shipToCountries.map((code) => code.toUpperCase()));
  return EU_COUNTRIES.every((code) => countries.has(code)) ? "meta.descriptionEu" : "meta.description";
}
