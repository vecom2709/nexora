/**
 * Textabgleich ohne externe KI: Normalisierung, Stoppwoerter, leichtes Stemming und ein
 * Aehnlichkeitsmass aus Wortueberlappung (Kosinus auf Mengen), Praefixtreffern und Schluesselwoertern.
 * Reine Funktionen (deterministisch, testbar).
 */

export type AssistantLanguage = "it" | "de" | "en";

/** Sprache der Antworten: it/de/en; fr und es fallen auf Englisch zurueck. */
export function assistantLanguage(locale: string): AssistantLanguage {
  return locale === "it" || locale === "de" ? locale : "en";
}

const STOPWORDS: Record<AssistantLanguage, readonly string[]> = {
  it: [
    "il", "lo", "la", "i", "gli", "le", "un", "uno", "una", "di", "a", "da", "in", "con", "su", "per", "tra", "fra", "e", "o", "ma", "che",
    "chi", "come", "cosa", "quando", "quanto", "quanti", "quale", "quali", "dove", "mi", "ti", "si", "ci", "vi", "non", "del", "della",
    "dei", "delle", "al", "alla", "ai", "alle", "nel", "nella", "sono", "sei", "e'", "ho", "hai", "ha", "abbiamo", "posso", "puoi", "può",
    "mio", "mia", "miei", "mie", "vostro", "vostra", "è", "essere", "avere", "anche", "più", "piu", "molto", "ciao", "salve", "grazie",
  ],
  de: [
    "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "und", "oder", "aber", "ich", "du", "sie", "er",
    "es", "wir", "ihr", "mein", "meine", "meinen", "meinem", "dein", "ist", "sind", "bin", "habe", "hat", "haben", "kann", "koennen",
    "können", "wie", "was", "wann", "wo", "wer", "welche", "welcher", "warum", "mit", "von", "zu", "zum", "zur", "fuer", "für", "auf",
    "in", "im", "an", "am", "bei", "nicht", "kein", "keine", "noch", "schon", "auch", "bitte", "danke", "hallo", "man", "mir", "mich",
  ],
  en: [
    "the", "a", "an", "and", "or", "but", "i", "you", "he", "she", "it", "we", "they", "my", "your", "our", "is", "are", "am", "was",
    "were", "be", "have", "has", "had", "do", "does", "did", "can", "could", "how", "what", "when", "where", "who", "which", "why",
    "with", "of", "to", "for", "on", "in", "at", "by", "from", "not", "no", "any", "some", "please", "thanks", "hello", "hi", "me",
  ],
};

const STOP = new Set(Object.values(STOPWORDS).flat().map((w) => fold(w)));

/** Kleinbuchstaben ohne diakritische Zeichen. */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .toLowerCase();
}

/** Normalisierter Text: nur Buchstaben/Ziffern, einfache Leerzeichen. */
export function normalize(text: string): string {
  return fold(text)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const SUFFIXES = ["azioni", "azione", "zioni", "zione", "mente", "ungen", "ung", "ing", "ate", "ati", "ato", "ata", "are", "ere", "ire", "en", "er", "es", "ed", "e", "i", "o", "a", "s", "n"];

/** Sehr leichtes, sprachuebergreifendes Stemming: haeufige Endungen ab, Stamm mindestens 3 Zeichen. */
export function stem(token: string): string {
  if (token.length <= 4 || /^\d+$/.test(token)) return token;
  for (const suffix of SUFFIXES) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 3) return token.slice(0, -suffix.length);
  }
  return token;
}

/** Bedeutungstragende Woerter (ohne Stoppwoerter, gestemmt), ohne Duplikate. */
export function terms(text: string): string[] {
  const out = new Set<string>();
  for (const token of normalize(text).split(" ")) {
    if (token.length < 2 || STOP.has(token)) continue;
    out.add(stem(token));
  }
  return [...out];
}

function tokenMatch(a: string, b: string): number {
  if (a === b) return 1;
  // Gemeinsamer Anfang (mind. 5 Zeichen) gilt als Wortverwandtschaft: "spedizione" ~ "spedire".
  const min = Math.min(a.length, b.length);
  if (min >= 5) {
    let i = 0;
    while (i < min && a[i] === b[i]) i++;
    if (i >= 5) return 0.8;
  }
  return 0;
}

/**
 * Aehnlichkeit 0..1 zwischen einer Frage und einem FAQ-Eintrag.
 * - Kosinus der Wortmengen (Frage des Eintrags + Schluesselwoerter),
 * - Bonus je Schluesselwort/-phrase, die woertlich (normalisiert) in der Frage vorkommt.
 */
export function similarity(question: string, entry: { question: string; keywords: readonly string[] }): number {
  const q = terms(question);
  if (q.length === 0) return 0;
  const e = [...new Set([...terms(entry.question), ...entry.keywords.flatMap((k) => terms(k))])];
  if (e.length === 0) return 0;
  let overlap = 0;
  for (const qt of q) {
    let best = 0;
    for (const et of e) {
      const m = tokenMatch(qt, et);
      if (m > best) best = m;
      if (best === 1) break;
    }
    overlap += best;
  }
  const cosine = overlap / Math.sqrt(q.length * e.length);
  const normalizedQuestion = ` ${normalize(question)} `;
  let keywordHits = 0;
  for (const keyword of entry.keywords) {
    const k = normalize(keyword);
    if (k.length >= 3 && normalizedQuestion.includes(` ${k} `)) keywordHits++;
  }
  return Math.min(1, cosine + Math.min(0.45, keywordHits * 0.25));
}

/** Bestellnummer im Freitext, z. B. "O-2026-000123" (Gross-/Kleinschreibung egal). */
export function extractOrderNumber(text: string): string | null {
  const match = /\bO-(\d{4})-(\d{1,8})\b/i.exec(text);
  if (!match) return null;
  return `O-${match[1]}-${(match[2] ?? "").padStart(6, "0")}`;
}

/** E-Mail-Adresse im Freitext. */
export function extractEmail(text: string): string | null {
  const match = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}/.exec(text);
  return match ? match[0].toLowerCase() : null;
}
