import { normalize } from "./text";

/**
 * Absichtserkennung ueber Schluesselphrasen (it/de/en, dazu haeufige fr/es-Woerter), sprachuebergreifend,
 * weil Kunden Sprachen mischen. Phrasen werden normalisiert (ohne Akzente, Kleinbuchstaben) verglichen.
 */
export type Intents = {
  /** Frage nach einer konkreten eigenen Bestellung ("mein Paket", "my order", "il mio ordine"). */
  orderLookup: boolean;
  /** Allgemein zu Bestellung/Status. */
  orderStatus: boolean;
  shipping: boolean;
  /** Allgemeine Frage nach Kosten oder Dauer ("Quanto costa la spedizione?"), nicht nach einer eigenen Bestellung. */
  generalInfo: boolean;
  returnRequest: boolean;
  human: boolean;
  greeting: boolean;
  thanks: boolean;
};

const PHRASES: Record<keyof Intents, readonly string[]> = {
  orderLookup: [
    "mio ordine", "il mio ordine", "mio pacco", "mia spedizione", "dov e il mio", "dove il mio", "stato del mio",
    "meine bestellung", "mein paket", "meine lieferung", "meine sendung", "wo ist meine", "wo bleibt",
    "my order", "my package", "my parcel", "my shipment", "where is my",
    "ma commande", "mon colis", "mi pedido", "mi paquete",
  ],
  orderStatus: ["ordine", "stato ordine", "bestellung", "bestellstatus", "order", "order status", "commande", "pedido"],
  shipping: [
    "spedizione", "spedito", "tracking", "consegna", "pacco", "corriere", "versand", "versendet", "sendung", "lieferung",
    "paket", "sendungsverfolgung", "shipping", "shipped", "delivery", "parcel", "track", "livraison", "colis", "envio", "paquete", "entrega",
  ],
  generalInfo: [
    "quanto costa", "quanto costano", "costo", "costi", "prezzo", "quanto tempo", "quanto ci vuole", "quanti giorni", "tempi",
    "wie viel", "wieviel", "kosten", "kostet", "wie lange", "lieferzeit", "how much", "cost", "costs", "how long", "price",
    "combien", "cuanto", "cuesta", "coste",
  ],
  returnRequest: [
    "reso", "rendere", "restituire", "restituzione", "recesso", "rimborso", "retoure", "zurucksenden", "zuruckschicken",
    "rucksendung", "widerruf", "erstattung", "umtausch", "return", "refund", "send back", "retour", "rembourser", "remboursement",
    "devolucion", "devolver", "reembolso",
  ],
  human: [
    "operatore", "una persona", "parlare con", "assistenza umana", "mitarbeiter", "mensch", "echte person", "agent", "human",
    "real person", "speak to", "talk to", "humain", "conseiller", "agente", "humano",
  ],
  greeting: ["ciao", "buongiorno", "buonasera", "salve", "hallo", "guten tag", "servus", "hi", "hello", "hey", "good morning", "bonjour", "hola"],
  thanks: ["grazie", "danke", "vielen dank", "thanks", "thank you", "merci", "gracias"],
};

const NORMALIZED = Object.fromEntries(Object.entries(PHRASES).map(([k, list]) => [k, list.map((p) => normalize(p))])) as Record<keyof Intents, string[]>;

export function detectIntents(text: string): Intents {
  const haystack = ` ${normalize(text)} `;
  const has = (key: keyof Intents) => NORMALIZED[key].some((phrase) => phrase.length > 0 && haystack.includes(` ${phrase} `));
  return {
    orderLookup: has("orderLookup"),
    orderStatus: has("orderStatus"),
    shipping: has("shipping"),
    generalInfo: has("generalInfo"),
    returnRequest: has("returnRequest"),
    human: has("human"),
    greeting: has("greeting"),
    thanks: has("thanks"),
  };
}

/** Nur Gruss/Dank ohne weiteren Inhalt (hoechstens fuenf Woerter). */
export function isSmallTalk(text: string, intents: Intents): boolean {
  const words = normalize(text).split(" ").filter(Boolean);
  return (intents.greeting || intents.thanks) && words.length <= 5 && !intents.orderLookup && !intents.returnRequest && !intents.human;
}
