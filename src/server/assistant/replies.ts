import type { AssistantLanguage } from "./text";

/**
 * Feste Antworttexte des Assistenten (it/de/en). Es gibt bewusst keine freie Textgenerierung:
 * Alles, was der Assistent sagt, steht hier, in faq_entries oder kommt aus der Datenbank (Bestellung, Sendung).
 */
export type Replies = {
  empty: string;
  unknown: string;
  unsure: string;
  greeting: string;
  thanks: string;
  human: string;
  needVerification: string;
  needVerificationReturn: string;
  orderNotFound: string;
  shippingRatesIntro: string;
  shippingRateLine: string;
  shippingFreeAbove: string;
  shippingRatesCheckout: string;
  orderIntro: string;
  orderStatusLine: string;
  paymentLine: string;
  paymentNone: string;
  refundLine: string;
  notShipped: string;
  shipmentLine: string;
  shipmentDelivered: string;
  shipmentCarrierUnknown: string;
  trackingNumber: string;
  trackingNone: string;
  returnRecorded: string;
  returnExisting: string;
  returnDeadline: string;
  returnDeadlineStarts: string;
  returnDeadlineExpired: string;
  returnNotPossible: string;
  returnAccountHint: string;
  returnSubject: string;
  escalated: string;
  linkTrack: string;
  linkReturnForm: string;
  linkOrder: string;
  orderStatus: Record<string, string>;
  paymentStatus: Record<string, string>;
  refundStatus: Record<string, string>;
};

const it: Replies = {
  empty: "Scrivi la tua domanda e provo ad aiutarti.",
  unknown: "Non lo so, inoltro la tua richiesta al nostro servizio clienti.",
  unsure: "Non sono sicuro di aver capito. Forse cercavi una di queste risposte? Altrimenti inoltro la richiesta al servizio clienti.",
  greeting: "Ciao! Posso aiutarti con domande frequenti, lo stato dell'ordine, la spedizione o un reso.",
  thanks: "Prego! Se ti serve altro, scrivimi pure.",
  human: "Certo, inoltro la richiesta a una persona del nostro servizio clienti.",
  needVerification: "Per motivi di sicurezza fornisco i dettagli di un ordine in chat solo dopo l'accesso al tuo account. Senza account trovi lo stato dell'ordine tramite il link nella conferma d'ordine che hai ricevuto via e-mail. Se non hai più il link, inoltro la tua richiesta al servizio clienti, che ti risponderà via e-mail.",
  needVerificationReturn: "Un reso si richiede nel tuo account oppure tramite il link nella conferma d'ordine che hai ricevuto via e-mail. Se non hai più il link, inoltro la tua richiesta al servizio clienti.",
  orderNotFound: "Non ho trovato nessun ordine con questi dati. Controlla numero d'ordine ed e-mail.",
  shippingRatesIntro: "Le nostre tariffe di spedizione attuali:",
  shippingRateLine: "• {name}: {price}, {days} giorni lavorativi ({countries})",
  shippingFreeAbove: "Gratuita da {amount}.",
  shippingRatesCheckout: "Il costo esatto per il tuo carrello e il tuo paese viene mostrato alla cassa.",
  orderIntro: "Ordine {number}:",
  orderStatusLine: "Stato: {status}.",
  paymentLine: "Pagamento: {status}.",
  paymentNone: "Pagamento: non ancora registrato.",
  refundLine: "Rimborso di {amount}: {status}.",
  notShipped: "Non è stato ancora spedito nulla. Ti avviseremo via e-mail appena il pacco sarà partito.",
  shipmentLine: "Spedito il {date} con {carrier}.",
  shipmentDelivered: "Consegnato il {date}.",
  shipmentCarrierUnknown: "corriere non indicato",
  trackingNumber: "Numero di tracciamento: {tracking}.",
  trackingNone: "Il numero di tracciamento non è ancora disponibile.",
  returnRecorded: "Ho registrato la tua richiesta di reso per l'ordine {order} (richiesta {ticket}). La conferma è stata inviata all'indirizzo e-mail dell'ordine; il servizio clienti ti risponderà lì.",
  returnExisting: "Per l'ordine {order} esiste già una richiesta di reso aperta ({ticket}). Il servizio clienti ti risponderà lì.",
  returnDeadline: "Il termine di recesso scade il {date}.",
  returnDeadlineStarts: "Il termine di recesso di {days} giorni inizia alla consegna.",
  returnDeadlineExpired: "Il termine di recesso è scaduto il {date}; verifichiamo comunque eventuali diritti di garanzia.",
  returnNotPossible: "Per l'ordine {order} al momento non è possibile un reso (stato: {status}). Se hai bisogno di aiuto, inoltro la richiesta al servizio clienti.",
  returnAccountHint: "Puoi anche scegliere direttamente articoli e quantità nel tuo account.",
  returnSubject: "Richiesta di reso tramite chat – ordine {order}",
  escalated: "Grazie! Ho inoltrato la tua richiesta come {ticket}. Riceverai una conferma via e-mail.",
  linkTrack: "Traccia la spedizione",
  linkReturnForm: "Richiedi il reso nell'account",
  linkOrder: "Apri l'ordine",
  orderStatus: {
    pending_payment: "in attesa di pagamento",
    paid: "pagato",
    processing: "in lavorazione",
    shipped: "spedito",
    delivered: "consegnato",
    cancelled: "annullato",
    refunded: "rimborsato",
    partially_refunded: "parzialmente rimborsato",
  },
  paymentStatus: { pending: "in sospeso", succeeded: "riuscito", failed: "non riuscito", refunded: "rimborsato", partially_refunded: "parzialmente rimborsato" },
  refundStatus: { pending: "in corso", succeeded: "completato", failed: "non riuscito" },
};

const de: Replies = {
  empty: "Schreiben Sie Ihre Frage, ich versuche zu helfen.",
  unknown: "Das weiß ich nicht, ich leite Ihre Anfrage an unseren Kundenservice weiter.",
  unsure: "Ich bin nicht sicher, ob ich Sie richtig verstanden habe. Suchen Sie vielleicht eine dieser Antworten? Sonst leite ich die Anfrage an den Kundenservice weiter.",
  greeting: "Hallo! Ich helfe bei häufigen Fragen, beim Bestellstatus, beim Versand oder bei einer Retoure.",
  thanks: "Gern geschehen! Wenn Sie noch etwas brauchen, schreiben Sie mir.",
  human: "Gern, ich leite Ihre Anfrage an eine Person aus unserem Kundenservice weiter.",
  needVerification: "Aus Sicherheitsgründen nenne ich Details zu einer Bestellung im Chat nur, wenn Sie in Ihrem Konto angemeldet sind. Ohne Konto sehen Sie den Status über den Link in Ihrer Bestellbestätigung per E-Mail. Haben Sie den Link nicht mehr, leite ich Ihre Anfrage an den Kundenservice weiter; er antwortet Ihnen per E-Mail.",
  needVerificationReturn: "Eine Retoure beantragen Sie in Ihrem Konto oder über den Link in Ihrer Bestellbestätigung per E-Mail. Haben Sie den Link nicht mehr, leite ich Ihre Anfrage an den Kundenservice weiter.",
  orderNotFound: "Ich habe keine Bestellung mit diesen Angaben gefunden. Bitte prüfen Sie Bestellnummer und E-Mail-Adresse.",
  shippingRatesIntro: "Unsere aktuellen Versandtarife:",
  shippingRateLine: "• {name}: {price}, {days} Werktage ({countries})",
  shippingFreeAbove: "Kostenlos ab {amount}.",
  shippingRatesCheckout: "Die genauen Kosten für Ihren Warenkorb und Ihr Land sehen Sie an der Kasse.",
  orderIntro: "Bestellung {number}:",
  orderStatusLine: "Status: {status}.",
  paymentLine: "Zahlung: {status}.",
  paymentNone: "Zahlung: noch nicht erfasst.",
  refundLine: "Erstattung über {amount}: {status}.",
  notShipped: "Es wurde noch nichts versendet. Sobald das Paket unterwegs ist, erhalten Sie eine E-Mail.",
  shipmentLine: "Versendet am {date} mit {carrier}.",
  shipmentDelivered: "Zugestellt am {date}.",
  shipmentCarrierUnknown: "Versanddienst nicht angegeben",
  trackingNumber: "Sendungsnummer: {tracking}.",
  trackingNone: "Eine Sendungsnummer liegt noch nicht vor.",
  returnRecorded: "Ich habe Ihre Retourenanfrage zur Bestellung {order} aufgenommen (Anfrage {ticket}). Die Bestätigung ging an die E-Mail-Adresse der Bestellung; der Kundenservice antwortet Ihnen dort.",
  returnExisting: "Zur Bestellung {order} gibt es bereits eine offene Retourenanfrage ({ticket}). Der Kundenservice antwortet Ihnen dort.",
  returnDeadline: "Die Widerrufsfrist endet am {date}.",
  returnDeadlineStarts: "Die Widerrufsfrist von {days} Tagen beginnt mit der Zustellung.",
  returnDeadlineExpired: "Die Widerrufsfrist ist am {date} abgelaufen; mögliche Gewährleistungsansprüche prüfen wir trotzdem.",
  returnNotPossible: "Zur Bestellung {order} ist derzeit keine Retoure möglich (Status: {status}). Wenn Sie Hilfe brauchen, leite ich die Anfrage an den Kundenservice weiter.",
  returnAccountHint: "Sie können Artikel und Mengen auch direkt in Ihrem Konto auswählen.",
  returnSubject: "Retourenanfrage über den Chat – Bestellung {order}",
  escalated: "Danke! Ich habe Ihre Anfrage als {ticket} weitergeleitet. Sie erhalten eine Bestätigung per E-Mail.",
  linkTrack: "Sendung verfolgen",
  linkReturnForm: "Retoure im Konto beantragen",
  linkOrder: "Bestellung öffnen",
  orderStatus: {
    pending_payment: "wartet auf Zahlung",
    paid: "bezahlt",
    processing: "in Bearbeitung",
    shipped: "versendet",
    delivered: "zugestellt",
    cancelled: "storniert",
    refunded: "erstattet",
    partially_refunded: "teilweise erstattet",
  },
  paymentStatus: { pending: "ausstehend", succeeded: "erfolgreich", failed: "fehlgeschlagen", refunded: "erstattet", partially_refunded: "teilweise erstattet" },
  refundStatus: { pending: "in Bearbeitung", succeeded: "abgeschlossen", failed: "fehlgeschlagen" },
};

const en: Replies = {
  empty: "Type your question and I will try to help.",
  unknown: "I don't know that, I'm forwarding your request to our customer service.",
  unsure: "I'm not sure I understood you correctly. Are you perhaps looking for one of these answers? Otherwise I'll forward your request to customer service.",
  greeting: "Hello! I can help with frequently asked questions, order status, shipping or a return.",
  thanks: "You're welcome! If you need anything else, just write to me.",
  human: "Of course, I'm forwarding your request to a person from our customer service.",
  needVerification: "For security reasons I only share order details in the chat when you are signed in to your account. Without an account you can see the status via the link in your order confirmation email. If you no longer have the link, I'll forward your request to customer service, who will reply by email.",
  needVerificationReturn: "You can request a return in your account or via the link in your order confirmation email. If you no longer have the link, I'll forward your request to customer service.",
  orderNotFound: "I couldn't find an order with these details. Please check the order number and email address.",
  shippingRatesIntro: "Our current shipping rates:",
  shippingRateLine: "• {name}: {price}, {days} business days ({countries})",
  shippingFreeAbove: "Free from {amount}.",
  shippingRatesCheckout: "The exact cost for your cart and country is shown at checkout.",
  orderIntro: "Order {number}:",
  orderStatusLine: "Status: {status}.",
  paymentLine: "Payment: {status}.",
  paymentNone: "Payment: not recorded yet.",
  refundLine: "Refund of {amount}: {status}.",
  notShipped: "Nothing has been shipped yet. You will receive an email as soon as the parcel is on its way.",
  shipmentLine: "Shipped on {date} with {carrier}.",
  shipmentDelivered: "Delivered on {date}.",
  shipmentCarrierUnknown: "carrier not specified",
  trackingNumber: "Tracking number: {tracking}.",
  trackingNone: "A tracking number is not available yet.",
  returnRecorded: "I have recorded your return request for order {order} (request {ticket}). The confirmation was sent to the order's email address; customer service will reply to you there.",
  returnExisting: "There is already an open return request for order {order} ({ticket}). Customer service will reply to you there.",
  returnDeadline: "The withdrawal period ends on {date}.",
  returnDeadlineStarts: "The {days}-day withdrawal period starts on delivery.",
  returnDeadlineExpired: "The withdrawal period ended on {date}; we will still check any warranty claims.",
  returnNotPossible: "A return is currently not possible for order {order} (status: {status}). If you need help, I'll forward your request to customer service.",
  returnAccountHint: "You can also select items and quantities directly in your account.",
  returnSubject: "Return request via chat – order {order}",
  escalated: "Thank you! I have forwarded your request as {ticket}. You will receive a confirmation by email.",
  linkTrack: "Track shipment",
  linkReturnForm: "Request a return in your account",
  linkOrder: "Open order",
  orderStatus: {
    pending_payment: "awaiting payment",
    paid: "paid",
    processing: "processing",
    shipped: "shipped",
    delivered: "delivered",
    cancelled: "cancelled",
    refunded: "refunded",
    partially_refunded: "partially refunded",
  },
  paymentStatus: { pending: "pending", succeeded: "successful", failed: "failed", refunded: "refunded", partially_refunded: "partially refunded" },
  refundStatus: { pending: "in progress", succeeded: "completed", failed: "failed" },
};

export const REPLIES: Record<AssistantLanguage, Replies> = { it, de, en };

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{([a-zA-Z]+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}
