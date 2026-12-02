import type { LegalDocId } from "./completeness";
import type { LegalFacts } from "./facts";

/**
 * Aufbau der fuenf Rechtstexte: welche Abschnitte und Absaetze in welcher Reihenfolge erscheinen und
 * welche Variante je nach Einstellungen gilt (Steuerregime, OSS, Ruecksendekosten, vorhandene Angaben).
 * Die Texte selbst stehen in messages/<locale>/legal.json; alle Schluessel hier sind Pfade im Namensraum "legal".
 */

export type LegalWidget =
  | "company" // Anbieter: Name, Anschrift, Partita IVA, Codice Fiscale, REA
  | "contact" // E-Mail, PEC, Telefon
  | "addressee" // Empfaenger der Widerrufserklaerung (Name, Anschrift, Kontakt)
  | "extraImprint" // Freitext aus settings.legal.extraImprint
  | "withdrawalForm" // Muster-Widerrufsformular
  | "cookieTable"
  | "countries"
  | "rates";

export type LegalBlock =
  | { kind: "p"; key: string }
  | { kind: "list"; keys: string[]; ordered?: boolean }
  | { kind: "note"; key: string }
  | { kind: "widget"; widget: LegalWidget };

export type LegalSection = {
  /** Anker-ID (sprachunabhaengig, stabil fuer Verweise). */
  id: string;
  titleKey: string;
  blocks: LegalBlock[];
};

export type LegalDocument = {
  id: LegalDocId;
  titleKey: string;
  descriptionKey: string;
  /** Optionaler Einleitungsabsatz ueber dem ersten Abschnitt. */
  introKey: string | null;
  sections: LegalSection[];
};

/** URL-Segment je Dokument (entspricht SHOP_ROUTES.legal). */
export const LEGAL_DOC_SEGMENTS: Record<LegalDocId, string> = {
  imprint: "imprint",
  terms: "terms",
  withdrawal: "withdrawal",
  privacy: "privacy",
  shippingPayment: "shipping-payment",
};

type Item = LegalBlock | string | false | null | undefined;

const widget = (name: LegalWidget): LegalBlock => ({ kind: "widget", widget: name });

/** Abschnitts-Baukasten: Zeichenketten sind Absatznamen ("p1"), relativ zu "<doc>.<section>". */
function sectionBuilder(doc: LegalDocId) {
  return (id: string, name: string, items: Item[]): LegalSection => {
    const base = `${doc}.${name}`;
    const blocks: LegalBlock[] = [];
    for (const item of items) {
      if (!item) continue;
      blocks.push(typeof item === "string" ? { kind: "p", key: `${base}.${item}` } : item);
    }
    return { id, titleKey: `${base}.title`, blocks };
  };
}

const list = (base: string, names: string[], ordered = false): LegalBlock => ({
  kind: "list",
  keys: names.map((name) => `${base}.${name}`),
  ...(ordered ? { ordered } : {}),
});
const note = (key: string): LegalBlock => ({ kind: "note", key });

function imprint(facts: LegalFacts): LegalSection[] {
  const s = sectionBuilder("imprint");
  return [
    s("provider", "provider", ["p1", widget("company")]),
    facts.hasContact ? s("contact", "contact", ["p1", widget("contact")]) : null,
    facts.extraImprint.length > 0 ? s("additional", "additional", [widget("extraImprint")]) : null,
    s("disputes", "disputes", ["p1", "p2", "p3"]),
    s("content", "content", ["p1", "p2"]),
  ].filter((section): section is LegalSection => section !== null);
}

/** Preis- und Steuerhinweis je Regime (AGB und Versandseite nutzen dieselbe Auswahl). */
export function priceNoteKey(facts: Pick<LegalFacts, "regime" | "pricesIncludeVat">): string {
  if (facts.regime === "ordinario") return facts.pricesIncludeVat ? "terms.prices.ordinarioGross" : "terms.prices.ordinarioNet";
  return facts.pricesIncludeVat ? "terms.prices.forfettarioGross" : "terms.prices.forfettarioNet";
}

function terms(facts: LegalFacts): LegalSection[] {
  const s = sectionBuilder("terms");
  return [
    s("scope", "scope", ["p1", "p2", "p3"]),
    s("contract", "contract", [
      "p1",
      "p2",
      list("terms.contract.steps", ["cart", "data", "shipping", "review", "pay"], true),
      "p3",
      "p4",
      "p5",
      "p6",
      "p7",
    ]),
    s("prices", "prices", [
      { kind: "p", key: priceNoteKey(facts) },
      facts.ossRegistered ? "oss" : "ossThreshold",
      facts.regime === "ordinario" && "business",
      "shipping",
      "invoice",
    ]),
    s("payment", "payment", ["p1", "p2", "p3"]),
    s("delivery", "delivery", ["p1", "p2", "p3", "p4", "p5", "p6"]),
    s("retention-of-title", "retention", ["p1"]),
    s("withdrawal", "withdrawal", ["p1"]),
    s("warranty", "warranty", ["p1", "p2", "p3", "p4", "p5"]),
    s("liability", "liability", ["p1", "p2", "p3"]),
    s("disputes", "disputes", ["p1", "p2", "p3"]),
    s("governing-law", "law", ["p1", "p2", "p3"]),
    s("final-provisions", "final", ["p1", "p2"]),
  ];
}

function withdrawal(facts: LegalFacts): LegalSection[] {
  const s = sectionBuilder("withdrawal");
  return [
    s("right", "right", ["p1", "p2", "p3", widget("addressee"), "p4", "p5"]),
    s("consequences", "consequences", [
      "p1",
      "p2",
      facts.hasPostalAddress ? "returnWithAddress" : "returnWithoutAddress",
      note(facts.returnCosts === "consumer" ? "withdrawal.consequences.costsConsumer" : "withdrawal.consequences.costsSeller"),
      "p3",
    ]),
    s("exceptions", "exceptions", ["p1", list("withdrawal.exceptions.items", ["custom", "perishable", "sealedHygiene", "mixed", "sealedMedia", "press"]), "p2"]),
    s("form", "form", ["p1", widget("withdrawalForm")]),
    s("warranty", "warranty", ["p1"]),
  ];
}

function privacy(facts: LegalFacts): LegalSection[] {
  const s = sectionBuilder("privacy");
  return [
    s("controller", "controller", ["p1", facts.hasIdentity && widget("company"), facts.hasContact && widget("contact"), "p2"]),
    s("principles", "principles", ["p1", "p2"]),
    s("server", "server", ["p1", "p2", "p3"]),
    s("cookies", "cookies", ["p1", widget("cookieTable"), "p2"]),
    s("orders", "orders", ["p1", "p2", "p3"]),
    s("account", "account", ["p1", "p2", "p3"]),
    s("payment", "payment", ["p1", "p2", "p3"]),
    s("fulfilment", "fulfilment", ["p1", "p2"]),
    s("email", "email", ["p1", "p2"]),
    s("vat-check", "vatCheck", ["p1"]),
    s("recipients", "recipients", ["p1", list("privacy.recipients.items", ["hosting", "email", "stripe", "suppliers", "carriers", "advisors", "authorities"]), "p2"]),
    s("third-countries", "thirdCountries", ["p1", "p2"]),
    s("retention", "retention", ["p1", list("privacy.retention.items", ["accounting", "account", "erasure", "carts", "sessions", "technical"])]),
    s("rights", "rights", ["p1", list("privacy.rights.items", ["access", "rectification", "erasure", "restriction", "portability", "objection"]), "p2", "p3"]),
    s("complaint", "complaint", ["p1", "p2"]),
    s("obligation", "obligation", ["p1", "p2"]),
    s("security", "security", ["p1"]),
    s("changes", "changes", ["p1"]),
  ];
}

function shippingPayment(facts: LegalFacts): LegalSection[] {
  const s = sectionBuilder("shippingPayment");
  return [
    s("countries", "countries", ["p1", widget("countries"), "p2"]),
    s("rates", "rates", ["p1", widget("rates"), facts.pricesIncludeVat ? "gross" : "net", "p2"]),
    s("delivery", "delivery", ["p1", "p2", "p3", "p4"]),
    s("customs", "customs", ["p1", "p2"]),
    s("payment", "payment", ["p1", "p2", "p3", "p4"]),
  ];
}

const builders: Record<LegalDocId, (facts: LegalFacts) => LegalSection[]> = { imprint, terms, withdrawal, privacy, shippingPayment };

/** Dokumente mit Einleitung ueber dem ersten Abschnitt. */
const WITH_INTRO: readonly LegalDocId[] = ["withdrawal", "privacy", "shippingPayment"];

export function buildLegalDocument(id: LegalDocId, facts: LegalFacts): LegalDocument {
  return {
    id,
    titleKey: `${id}.title`,
    descriptionKey: `${id}.description`,
    introKey: WITH_INTRO.includes(id) ? `${id}.intro` : null,
    sections: builders[id](facts),
  };
}

/** Alle Nachrichten-Schluessel, die ein Dokument in dieser Auspraegung verwendet (fuer die Tests). */
export function documentMessageKeys(document: LegalDocument): string[] {
  const keys = [document.titleKey, document.descriptionKey];
  if (document.introKey) keys.push(document.introKey);
  for (const section of document.sections) {
    keys.push(section.titleKey);
    for (const block of section.blocks) {
      if (block.kind === "p" || block.kind === "note") keys.push(block.key);
      else if (block.kind === "list") keys.push(...block.keys);
    }
  }
  return keys;
}

/** Schluessel, die die Bausteine (Kopf, Inhaltsverzeichnis, Tabellen, Formular) direkt verwenden. */
export const COMPONENT_MESSAGE_KEYS = [
  "ui.eyebrow",
  "ui.updated",
  "ui.toc",
  "ui.print",
  "ui.home",
  "ui.sectionLink",
  "ui.toTop",
  "ui.more",
  "ui.loading",
  "labels.address",
  "labels.vatNumber",
  "labels.codiceFiscale",
  "labels.rea",
  "labels.pec",
  "labels.email",
  "labels.phone",
  "labels.companyMissingTitle",
  "labels.companyMissingText",
  "withdrawal.formFields.heading",
  "withdrawal.formFields.to",
  "withdrawal.formFields.statement",
  "withdrawal.formFields.ordered",
  "withdrawal.formFields.received",
  "withdrawal.formFields.name",
  "withdrawal.formFields.address",
  "withdrawal.formFields.signature",
  "withdrawal.formFields.date",
  "withdrawal.formFields.footnote",
  "privacy.cookieTable.caption",
  "privacy.cookieTable.name",
  "privacy.cookieTable.purpose",
  "privacy.cookieTable.duration",
  "privacy.cookieTable.cart.purpose",
  "privacy.cookieTable.cart.duration",
  "privacy.cookieTable.session.purpose",
  "privacy.cookieTable.session.duration",
  "privacy.cookieTable.wishlist.purpose",
  "privacy.cookieTable.wishlist.duration",
  "privacy.cookieTable.locale.purpose",
  "privacy.cookieTable.locale.duration",
  "privacy.cookieTable.theme.purpose",
  "privacy.cookieTable.theme.duration",
  "privacy.cookieTable.notice.purpose",
  "privacy.cookieTable.notice.duration",
  "privacy.cookieTable.compare.purpose",
  "privacy.cookieTable.compare.duration",
  "shippingPayment.countries.emptyTitle",
  "shippingPayment.countries.emptyText",
  "shippingPayment.table.caption",
  "shippingPayment.table.method",
  "shippingPayment.table.countries",
  "shippingPayment.table.weight",
  "shippingPayment.table.price",
  "shippingPayment.table.delivery",
  "shippingPayment.table.allCountries",
  "shippingPayment.table.weightAny",
  "shippingPayment.table.weightUpTo",
  "shippingPayment.table.weightFrom",
  "shippingPayment.table.weightRange",
  "shippingPayment.table.free",
  "shippingPayment.table.freeAbove",
  "shippingPayment.table.days",
  "shippingPayment.table.daysRange",
  "shippingPayment.table.emptyTitle",
  "shippingPayment.table.emptyText",
] as const;
