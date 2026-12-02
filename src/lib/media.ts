/**
 * Eigene Bilder des Shops (Medienbibliothek der Verwaltung). Reine Hilfsfunktionen ohne Dateizugriff,
 * damit Schemas, Server und Browser dieselben Regeln verwenden.
 *
 * Hochgeladene Bilder werden beim Upload in WebP umgerechnet und unter einem zufaelligen Namen
 * (32 Hex-Zeichen + ".webp") gespeichert. Ausgeliefert werden sie unter /media/<name>.
 */

/** Oeffentlicher Pfad der Medien. */
export const MEDIA_PATH_PREFIX = "/media/";

/** Dateiname einer gespeicherten Mediendatei. */
export const MEDIA_NAME_RE = /^[a-f0-9]{32}\.webp$/;

/** Groesste erlaubte Upload-Datei (vor der Umrechnung). */
export const MEDIA_UPLOAD_MAX_BYTES = 15 * 1024 * 1024;

/** Laengste Kante nach der Umrechnung; groessere Bilder werden verkleinert, kleinere nicht vergroessert. */
export const MEDIA_MAX_EDGE = 2560;

export function isMediaName(value: string): boolean {
  return MEDIA_NAME_RE.test(value);
}

export function mediaUrl(name: string): string {
  return `${MEDIA_PATH_PREFIX}${name}`;
}

/** Dateiname aus einem Medienpfad ("/media/<name>"), sonst null. */
export function mediaNameFromUrl(url: string): string | null {
  if (!url.startsWith(MEDIA_PATH_PREFIX)) return null;
  const name = url.slice(MEDIA_PATH_PREFIX.length);
  return isMediaName(name) ? name : null;
}

export function isMediaUrl(url: string): boolean {
  return mediaNameFromUrl(url) !== null;
}
