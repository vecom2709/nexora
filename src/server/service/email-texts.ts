import type { Locale } from "@/lib/countries";

/**
 * Texte der Kundenservice-Mails in allen fuenf Shopsprachen. Platzhalter in geschweiften Klammern
 * ({number}, {order}, {amount}) ersetzt fill(). Keine erfundenen Angaben: was fehlt, wird ausgelassen
 * oder ehrlich als "teilen wir gesondert mit" benannt.
 */
export type ServiceEmailTexts = {
  ticketReceivedSubject: string;
  ticketReceivedHeading: string;
  ticketReceivedIntro: string;
  ticketReplySubject: string;
  ticketReplyHeading: string;
  ticketReplyIntro: string;
  ticketResolvedSubject: string;
  ticketResolvedHeading: string;
  ticketResolvedIntro: string;
  ticketGuestLinkHint: string;
  ticketGuestReplyHint: string;
  openTicket: string;
  subjectLabel: string;
  orderLabel: string;
  returnReceivedSubject: string;
  returnReceivedHeading: string;
  returnReceivedIntro: string;
  returnApprovedSubject: string;
  returnApprovedHeading: string;
  returnApprovedIntro: string;
  returnAddressTitle: string;
  returnAddressMissing: string;
  returnLabel: string;
  returnInstructions: string;
  returnRejectedSubject: string;
  returnRejectedHeading: string;
  returnRejectedIntro: string;
  returnRefundedSubject: string;
  returnRefundedHeading: string;
  returnRefundedIntro: string;
  staffNoteTitle: string;
  itemsTitle: string;
  quantity: string;
  item: string;
  viewAccount: string;
};

const it: ServiceEmailTexts = {
  ticketReceivedSubject: "Richiesta {number} ricevuta",
  ticketReceivedHeading: "Abbiamo ricevuto la tua richiesta",
  ticketReceivedIntro: "Grazie per averci scritto. La tua richiesta ha il numero {number}: ti risponderemo il prima possibile.",
  ticketReplySubject: "Nuova risposta alla richiesta {number}",
  ticketReplyHeading: "Hai ricevuto una risposta",
  ticketReplyIntro: "Il nostro servizio clienti ha risposto alla tua richiesta {number}.",
  ticketResolvedSubject: "Richiesta {number} risolta",
  ticketResolvedHeading: "La tua richiesta è stata risolta",
  ticketResolvedIntro: "Abbiamo segnato la richiesta {number} come risolta. Se serve altro, rispondi semplicemente nella conversazione.",
  ticketGuestLinkHint: "Conserva questa e-mail: il pulsante qui sotto è il tuo accesso personale alla conversazione.",
  ticketGuestReplyHint: "Apri la conversazione con il link contenuto nell'e-mail di conferma della richiesta.",
  openTicket: "Apri la conversazione",
  subjectLabel: "Oggetto",
  orderLabel: "Ordine",
  returnReceivedSubject: "Richiesta di reso {number} ricevuta",
  returnReceivedHeading: "Abbiamo ricevuto la tua richiesta di reso",
  returnReceivedIntro: "La richiesta {number} per l'ordine {order} è in verifica. Ti scriveremo appena sarà approvata.",
  returnApprovedSubject: "Reso {number} approvato",
  returnApprovedHeading: "Il tuo reso è stato approvato",
  returnApprovedIntro: "Puoi spedirci gli articoli del reso {number} (ordine {order}).",
  returnAddressTitle: "Indirizzo per la spedizione di ritorno",
  returnAddressMissing: "Ti comunicheremo separatamente l'indirizzo di ritorno. Non spedire nulla prima di averlo ricevuto.",
  returnLabel: "Scarica l'etichetta di reso",
  returnInstructions: "Imballa gli articoli in modo sicuro e indica il numero {number} nel pacco. Il rimborso avviene dopo l'arrivo e il controllo della merce, con lo stesso metodo di pagamento.",
  returnRejectedSubject: "Richiesta di reso {number}",
  returnRejectedHeading: "Non possiamo accettare la richiesta di reso",
  returnRejectedIntro: "Purtroppo non possiamo accettare la richiesta {number} per l'ordine {order}.",
  returnRefundedSubject: "Rimborso per il reso {number}",
  returnRefundedHeading: "Rimborso avviato",
  returnRefundedIntro: "Abbiamo avviato il rimborso di {amount} per il reso {number}. L'accredito sul metodo di pagamento originale può richiedere alcuni giorni lavorativi.",
  staffNoteTitle: "Nota del servizio clienti",
  itemsTitle: "Articoli",
  quantity: "Quantità",
  item: "Articolo",
  viewAccount: "Vai al tuo account",
};

const de: ServiceEmailTexts = {
  ticketReceivedSubject: "Anfrage {number} eingegangen",
  ticketReceivedHeading: "Wir haben Ihre Anfrage erhalten",
  ticketReceivedIntro: "Danke für Ihre Nachricht. Ihre Anfrage hat die Nummer {number}; wir antworten so schnell wie möglich.",
  ticketReplySubject: "Neue Antwort zu Anfrage {number}",
  ticketReplyHeading: "Sie haben eine Antwort erhalten",
  ticketReplyIntro: "Unser Kundenservice hat auf Ihre Anfrage {number} geantwortet.",
  ticketResolvedSubject: "Anfrage {number} gelöst",
  ticketResolvedHeading: "Ihre Anfrage wurde gelöst",
  ticketResolvedIntro: "Wir haben die Anfrage {number} als gelöst markiert. Brauchen Sie noch etwas, antworten Sie einfach im Verlauf.",
  ticketGuestLinkHint: "Bitte bewahren Sie diese E-Mail auf: Die Schaltfläche unten ist Ihr persönlicher Zugang zum Verlauf.",
  ticketGuestReplyHint: "Öffnen Sie den Verlauf über den Link aus der Eingangsbestätigung Ihrer Anfrage.",
  openTicket: "Verlauf öffnen",
  subjectLabel: "Betreff",
  orderLabel: "Bestellung",
  returnReceivedSubject: "Retourenanfrage {number} eingegangen",
  returnReceivedHeading: "Wir haben Ihre Retourenanfrage erhalten",
  returnReceivedIntro: "Die Anfrage {number} zur Bestellung {order} wird geprüft. Sobald sie genehmigt ist, melden wir uns.",
  returnApprovedSubject: "Retoure {number} genehmigt",
  returnApprovedHeading: "Ihre Retoure ist genehmigt",
  returnApprovedIntro: "Sie können uns die Artikel der Retoure {number} (Bestellung {order}) zurücksenden.",
  returnAddressTitle: "Rücksendeadresse",
  returnAddressMissing: "Die Rücksendeadresse teilen wir Ihnen gesondert mit. Bitte senden Sie vorher nichts zurück.",
  returnLabel: "Rücksendeetikett herunterladen",
  returnInstructions: "Bitte verpacken Sie die Artikel sicher und legen Sie die Nummer {number} bei. Die Erstattung erfolgt nach Eingang und Prüfung der Ware über die ursprüngliche Zahlungsart.",
  returnRejectedSubject: "Retourenanfrage {number}",
  returnRejectedHeading: "Wir können die Retourenanfrage nicht annehmen",
  returnRejectedIntro: "Leider können wir die Anfrage {number} zur Bestellung {order} nicht annehmen.",
  returnRefundedSubject: "Erstattung zur Retoure {number}",
  returnRefundedHeading: "Erstattung veranlasst",
  returnRefundedIntro: "Wir haben die Erstattung von {amount} für die Retoure {number} veranlasst. Die Gutschrift auf der ursprünglichen Zahlungsart kann einige Werktage dauern.",
  staffNoteTitle: "Hinweis des Kundenservice",
  itemsTitle: "Artikel",
  quantity: "Menge",
  item: "Artikel",
  viewAccount: "Zum Kundenkonto",
};

const en: ServiceEmailTexts = {
  ticketReceivedSubject: "Request {number} received",
  ticketReceivedHeading: "We have received your request",
  ticketReceivedIntro: "Thank you for writing to us. Your request number is {number}; we will reply as soon as possible.",
  ticketReplySubject: "New reply to request {number}",
  ticketReplyHeading: "You have a reply",
  ticketReplyIntro: "Our customer service has replied to your request {number}.",
  ticketResolvedSubject: "Request {number} resolved",
  ticketResolvedHeading: "Your request has been resolved",
  ticketResolvedIntro: "We have marked request {number} as resolved. If you need anything else, simply reply in the conversation.",
  ticketGuestLinkHint: "Please keep this email: the button below is your personal access to the conversation.",
  ticketGuestReplyHint: "Open the conversation with the link from the confirmation email of your request.",
  openTicket: "Open conversation",
  subjectLabel: "Subject",
  orderLabel: "Order",
  returnReceivedSubject: "Return request {number} received",
  returnReceivedHeading: "We have received your return request",
  returnReceivedIntro: "Request {number} for order {order} is being reviewed. We will get back to you once it is approved.",
  returnApprovedSubject: "Return {number} approved",
  returnApprovedHeading: "Your return has been approved",
  returnApprovedIntro: "You can now send back the items of return {number} (order {order}).",
  returnAddressTitle: "Return address",
  returnAddressMissing: "We will send you the return address separately. Please do not ship anything before you receive it.",
  returnLabel: "Download the return label",
  returnInstructions: "Please pack the items securely and include the number {number}. The refund is issued to the original payment method after the goods have arrived and been checked.",
  returnRejectedSubject: "Return request {number}",
  returnRejectedHeading: "We cannot accept the return request",
  returnRejectedIntro: "Unfortunately we cannot accept request {number} for order {order}.",
  returnRefundedSubject: "Refund for return {number}",
  returnRefundedHeading: "Refund initiated",
  returnRefundedIntro: "We have initiated a refund of {amount} for return {number}. It may take a few business days to appear on your original payment method.",
  staffNoteTitle: "Note from customer service",
  itemsTitle: "Items",
  quantity: "Quantity",
  item: "Item",
  viewAccount: "Go to your account",
};

const fr: ServiceEmailTexts = {
  ticketReceivedSubject: "Demande {number} reçue",
  ticketReceivedHeading: "Nous avons bien reçu votre demande",
  ticketReceivedIntro: "Merci pour votre message. Votre demande porte le numéro {number} ; nous vous répondrons dès que possible.",
  ticketReplySubject: "Nouvelle réponse à la demande {number}",
  ticketReplyHeading: "Vous avez reçu une réponse",
  ticketReplyIntro: "Notre service client a répondu à votre demande {number}.",
  ticketResolvedSubject: "Demande {number} résolue",
  ticketResolvedHeading: "Votre demande a été résolue",
  ticketResolvedIntro: "Nous avons marqué la demande {number} comme résolue. Si vous avez besoin d'autre chose, répondez simplement dans la conversation.",
  ticketGuestLinkHint: "Conservez cet e-mail : le bouton ci-dessous est votre accès personnel à la conversation.",
  ticketGuestReplyHint: "Ouvrez la conversation avec le lien de l'e-mail de confirmation de votre demande.",
  openTicket: "Ouvrir la conversation",
  subjectLabel: "Objet",
  orderLabel: "Commande",
  returnReceivedSubject: "Demande de retour {number} reçue",
  returnReceivedHeading: "Nous avons bien reçu votre demande de retour",
  returnReceivedIntro: "La demande {number} pour la commande {order} est en cours d'examen. Nous vous écrirons dès qu'elle sera approuvée.",
  returnApprovedSubject: "Retour {number} approuvé",
  returnApprovedHeading: "Votre retour a été approuvé",
  returnApprovedIntro: "Vous pouvez nous renvoyer les articles du retour {number} (commande {order}).",
  returnAddressTitle: "Adresse de retour",
  returnAddressMissing: "Nous vous communiquerons l'adresse de retour séparément. N'envoyez rien avant de l'avoir reçue.",
  returnLabel: "Télécharger l'étiquette de retour",
  returnInstructions: "Emballez soigneusement les articles et joignez le numéro {number}. Le remboursement est effectué sur le moyen de paiement d'origine après réception et contrôle de la marchandise.",
  returnRejectedSubject: "Demande de retour {number}",
  returnRejectedHeading: "Nous ne pouvons pas accepter la demande de retour",
  returnRejectedIntro: "Malheureusement, nous ne pouvons pas accepter la demande {number} pour la commande {order}.",
  returnRefundedSubject: "Remboursement du retour {number}",
  returnRefundedHeading: "Remboursement lancé",
  returnRefundedIntro: "Nous avons lancé le remboursement de {amount} pour le retour {number}. Le crédit sur le moyen de paiement d'origine peut prendre quelques jours ouvrés.",
  staffNoteTitle: "Remarque du service client",
  itemsTitle: "Articles",
  quantity: "Quantité",
  item: "Article",
  viewAccount: "Accéder à votre compte",
};

const es: ServiceEmailTexts = {
  ticketReceivedSubject: "Solicitud {number} recibida",
  ticketReceivedHeading: "Hemos recibido tu solicitud",
  ticketReceivedIntro: "Gracias por escribirnos. Tu solicitud tiene el número {number}; te responderemos lo antes posible.",
  ticketReplySubject: "Nueva respuesta a la solicitud {number}",
  ticketReplyHeading: "Has recibido una respuesta",
  ticketReplyIntro: "Nuestro servicio de atención al cliente ha respondido a tu solicitud {number}.",
  ticketResolvedSubject: "Solicitud {number} resuelta",
  ticketResolvedHeading: "Tu solicitud se ha resuelto",
  ticketResolvedIntro: "Hemos marcado la solicitud {number} como resuelta. Si necesitas algo más, responde en la conversación.",
  ticketGuestLinkHint: "Guarda este correo: el botón de abajo es tu acceso personal a la conversación.",
  ticketGuestReplyHint: "Abre la conversación con el enlace del correo de confirmación de tu solicitud.",
  openTicket: "Abrir la conversación",
  subjectLabel: "Asunto",
  orderLabel: "Pedido",
  returnReceivedSubject: "Solicitud de devolución {number} recibida",
  returnReceivedHeading: "Hemos recibido tu solicitud de devolución",
  returnReceivedIntro: "La solicitud {number} del pedido {order} está en revisión. Te escribiremos en cuanto se apruebe.",
  returnApprovedSubject: "Devolución {number} aprobada",
  returnApprovedHeading: "Tu devolución ha sido aprobada",
  returnApprovedIntro: "Ya puedes enviarnos los artículos de la devolución {number} (pedido {order}).",
  returnAddressTitle: "Dirección de devolución",
  returnAddressMissing: "Te comunicaremos la dirección de devolución por separado. No envíes nada antes de recibirla.",
  returnLabel: "Descargar la etiqueta de devolución",
  returnInstructions: "Embala bien los artículos e incluye el número {number}. El reembolso se realiza en el método de pago original una vez recibida y revisada la mercancía.",
  returnRejectedSubject: "Solicitud de devolución {number}",
  returnRejectedHeading: "No podemos aceptar la solicitud de devolución",
  returnRejectedIntro: "Lamentablemente no podemos aceptar la solicitud {number} del pedido {order}.",
  returnRefundedSubject: "Reembolso de la devolución {number}",
  returnRefundedHeading: "Reembolso iniciado",
  returnRefundedIntro: "Hemos iniciado el reembolso de {amount} de la devolución {number}. El abono en el método de pago original puede tardar unos días hábiles.",
  staffNoteTitle: "Nota del servicio de atención al cliente",
  itemsTitle: "Artículos",
  quantity: "Cantidad",
  item: "Artículo",
  viewAccount: "Ir a tu cuenta",
};

export const SERVICE_EMAIL_TEXTS: Record<Locale, ServiceEmailTexts> = { it, de, en, fr, es };

/** Ersetzt {name}-Platzhalter; unbekannte Platzhalter bleiben sichtbar (faellt in Tests auf). */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{([a-zA-Z]+)\}/g, (match, name: string) => values[name] ?? match);
}
