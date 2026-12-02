/**
 * Tippfehler-Toleranz der Suche ohne Datenbank-Erweiterung.
 *
 * pg_trgm/fuzzystrmatch stehen in PGlite nur als nachzuladende Erweiterung zur Verfuegung und brauchen eine
 * Migration (CREATE EXTENSION) sowie Aenderungen an der Datenbankinitialisierung - beides liegt ausserhalb
 * des Katalogs. Stattdessen: Liefert die Suche nichts, wird jeder Suchbegriff gegen den Wortschatz der
 * sichtbaren Produktnamen und Marken (in der Shop-Sprache) per Levenshtein-Distanz korrigiert.
 */

/** Levenshtein-Distanz mit Abbruch, sobald `max` ueberschritten ist (liefert dann max + 1). */
export function boundedLevenshtein(a: string, b: string, max: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, (previous[j - 1] ?? 0) + cost);
      current.push(value);
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return max + 1;
    previous = current;
  }
  return previous[b.length] ?? max + 1;
}

/** Erlaubte Distanz je Wortlaenge: kurze Begriffe werden nicht korrigiert (zu viele Fehltreffer). */
export function allowedDistance(length: number): number {
  if (length < 4) return 0;
  if (length < 7) return 1;
  return 2;
}

/** Woerter aus Freitext: Kleinbuchstaben, nur Buchstaben/Ziffern, mindestens 3 Zeichen. */
export function tokenize(text: string): string[] {
  return (text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => word.length >= 3);
}

/** Haeufigkeit je Wort ueber alle Texte. */
export function buildVocabulary(texts: readonly (string | null | undefined)[]): Map<string, number> {
  const vocabulary = new Map<string, number>();
  for (const text of texts) {
    if (!text) continue;
    for (const word of tokenize(text)) vocabulary.set(word, (vocabulary.get(word) ?? 0) + 1);
  }
  return vocabulary;
}

/**
 * Korrigiert die Suchbegriffe gegen den Wortschatz. Begriffe, die im Wortschatz vorkommen oder zu kurz sind,
 * bleiben unveraendert. Liefert null, wenn nichts korrigiert werden konnte.
 */
export function suggestCorrection(terms: readonly string[], vocabulary: ReadonlyMap<string, number>): string[] | null {
  let changed = false;
  const result = terms.map((term) => {
    const lower = term.toLocaleLowerCase();
    if (vocabulary.has(lower)) return term;
    const max = allowedDistance(lower.length);
    if (max === 0) return term;
    let best: { word: string; distance: number; frequency: number } | null = null;
    for (const [word, frequency] of vocabulary) {
      const distance = boundedLevenshtein(lower, word, max);
      if (distance > max) continue;
      if (
        !best ||
        distance < best.distance ||
        (distance === best.distance && frequency > best.frequency) ||
        (distance === best.distance && frequency === best.frequency && word < best.word)
      ) {
        best = { word, distance, frequency };
      }
    }
    if (!best) return term;
    changed = true;
    return best.word;
  });
  return changed ? result : null;
}
